-- Longhand cloud sync. Apply as the Supabase "postgres" role (npm run cloud:deploy).
-- The app talks to this with the public key and the user's own token, so every rule
-- that protects data has to live here.

create schema if not exists private;
revoke all on schema private from public;

-- One row per user: the revision counter and the quota totals.
create table public.sync_heads (
  user_id   uuid    primary key references auth.users(id) on delete cascade,
  rev       bigint  not null default 0,
  row_count integer not null default 0,
  bytes     bigint  not null default 0
);

create table public.records (
  user_id    uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  collection text        not null constraint records_collection_name check (collection ~ '^[a-z_]{1,32}$'),
  id         text        not null constraint records_id_length check (length(id) between 1 and 200),
  data       jsonb       not null default '{}'
                         constraint records_data_object check (jsonb_typeof(data) = 'object')
                         constraint records_data_size check (octet_length(data::text) <= 32768),
  deleted    boolean     not null default false,
  edited_at  timestamptz not null default now(),  -- device clock, only used to break ties
  rev        bigint      not null,                -- set by the server only
  updated_at timestamptz not null,                -- set by the server only
  primary key (user_id, collection, id)
);
create index records_pull on public.records (user_id, rev);

-- Lock the user's counter BEFORE any record row is locked. Two devices of one user then
-- take turns, so revisions become visible in the order they were numbered.
create function private.lock_head() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    insert into public.sync_heads as h (user_id) values (auth.uid())
    on conflict (user_id) do update set rev = h.rev;
  end if;
  return null;
end $$;

create function private.stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.user_id, new.collection, new.id) is distinct from (old.user_id, old.collection, old.id) then
    raise exception 'record identity is immutable' using errcode = '42501';
  end if;
  insert into public.sync_heads as h (user_id, rev) values (new.user_id, 1)
  on conflict (user_id) do update set rev = h.rev + 1
  returning h.rev into new.rev;
  new.updated_at := clock_timestamp();
  -- A device with a wrong clock must not win every conflict forever.
  new.edited_at := least(new.edited_at, now());
  return new;
end $$;

-- 20,000 records and 8 MB per user, so one account cannot fill the free database.
create function private.quota() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  added integer := 0;
  grown bigint := octet_length(new.data::text);
  total public.sync_heads;
begin
  if tg_op = 'INSERT' then added := 1; else grown := grown - octet_length(old.data::text); end if;
  update public.sync_heads set row_count = row_count + added, bytes = bytes + grown
   where user_id = new.user_id returning * into total;
  if added > 0 and total.row_count > 20000 then
    raise exception 'Your cloud storage is full (20,000 records).' using errcode = '54000';
  end if;
  -- Shrinking and deleting stay possible when the storage is full.
  if grown > 0 and total.bytes > 8388608 then
    raise exception 'Your cloud storage is full (8 MB).' using errcode = '54000';
  end if;
  return null;
end $$;
revoke all on all functions in schema private from public;

create trigger records_lock  before insert or update on public.records for each statement execute function private.lock_head();
create trigger records_stamp before insert or update on public.records for each row execute function private.stamp();
create trigger records_quota after  insert or update on public.records for each row execute function private.quota();

alter table public.records    enable row level security;
alter table public.records    force  row level security;
alter table public.sync_heads enable row level security;
alter table public.sync_heads force  row level security;

create policy records_select on public.records for select to authenticated using ((select auth.uid()) = user_id);
create policy records_insert on public.records for insert to authenticated with check ((select auth.uid()) = user_id);
create policy records_update on public.records for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy heads_select on public.sync_heads for select to authenticated using ((select auth.uid()) = user_id);

-- Start from nothing (older projects grant everything by default), then add only what is needed.
-- There is no DELETE grant: the app deletes by setting deleted = true, so other devices hear of it.
revoke all on public.records, public.sync_heads from public, anon, authenticated, service_role;
grant select on public.records, public.sync_heads to authenticated;
grant insert (collection, id, data, deleted, edited_at) on public.records to authenticated;
grant update (data, deleted, edited_at) on public.records to authenticated;
grant select, insert, update, delete on public.records, public.sync_heads to service_role;

-- Push: each change is stored only if the cloud copy is still the one the device started
-- from (base_rev). Every record gets its own answer, so one bad record cannot block the rest.
create function public.push_changes(changes jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  c jsonb;
  cur public.records;
  status text;
  reason text;
  broken text;
  results jsonb := '[]';
begin
  if auth.uid() is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if jsonb_array_length(changes) > 500 then raise exception 'batch too large' using errcode = '54000'; end if;
  for c in select value from jsonb_array_elements(changes) loop
    cur := null; status := 'ok'; reason := null;
    -- A block with an exception handler is a savepoint: a failure undoes only this record.
    begin
      update public.records r
         set data = c->'data', deleted = (c->>'deleted')::boolean, edited_at = (c->>'edited_at')::timestamptz
       where r.user_id = auth.uid() and r.collection = c->>'collection' and r.id = c->>'id'
         and r.rev = (c->>'base_rev')::bigint
       returning r.* into cur;
      if not found then
        -- Also when base_rev is not 0: if the cloud has no such record, keeping ours loses nothing.
        insert into public.records (collection, id, data, deleted, edited_at)
        values (c->>'collection', c->>'id', c->'data', (c->>'deleted')::boolean, (c->>'edited_at')::timestamptz)
        on conflict (user_id, collection, id) do nothing
        returning * into cur;
        if cur.rev is null then
          select * into cur from public.records r
           where r.user_id = auth.uid() and r.collection = c->>'collection' and r.id = c->>'id';
          -- Sending the same thing again (the first reply got lost) is not a conflict.
          if cur.data is distinct from c->'data' or cur.deleted is distinct from (c->>'deleted')::boolean then
            status := 'conflict';
          end if;
        end if;
      end if;
    -- Only faults of this one record. Anything else (such as a deleted account) fails the whole push.
    exception when check_violation or not_null_violation or data_exception or program_limit_exceeded then
      get stacked diagnostics broken = constraint_name;
      cur := null; status := 'rejected';
      reason := case
        when sqlstate = '54000' then sqlerrm
        when broken = 'records_data_size' then 'This record is larger than 32 KB.'
        else 'The cloud could not accept this record.'
      end;
    end;
    results := results || jsonb_build_object(
      'collection', c->>'collection', 'id', c->>'id', 'status', status, 'reason', reason,
      'row', case when cur.rev is null then null else to_jsonb(cur) - 'user_id' - 'updated_at' end);
  end loop;
  return results;
end $$;

-- Pull: everything after a revision, oldest first. One statement, so the head revision
-- and the rows come from the same moment.
create function public.pull_changes(after bigint, max int) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with size as (
    select least(greatest(pull_changes.max, 1), 500) as n
  ), found as (
    select r.collection, r.id, r.data, r.deleted, r.edited_at, r.rev
      from public.records r
     where r.user_id = (select auth.uid()) and r.rev > pull_changes.after
     order by r.rev
     limit (select n + 1 from size)
  ), page as (
    select * from found order by rev limit (select n from size)
  )
  select jsonb_build_object(
    'rev', coalesce((select h.rev from public.sync_heads h where h.user_id = (select auth.uid())), 0),
    'rows', coalesce((select jsonb_agg(to_jsonb(p) order by p.rev) from page p), '[]'::jsonb),
    'more', (select count(*) from found) > (select n from size));
$$;

-- Account deletion with no secret key in the app. It has to run as its owner to reach
-- auth.users, and it can only ever delete the caller.
create function public.delete_my_account() returns void
language sql security definer set search_path = '' as $$
  delete from auth.users where id = auth.uid();
$$;

revoke all on function public.push_changes(jsonb), public.pull_changes(bigint, int), public.delete_my_account()
  from public, anon;
grant execute on function public.push_changes(jsonb), public.pull_changes(bigint, int), public.delete_my_account()
  to authenticated;
