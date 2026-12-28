# Longhand server

An Express server that runs inside the app, on the person's own device. There is nothing to host. It keeps the data in a small database file through Prisma, works offline, and syncs through Supabase once someone signs in.

| Command | What it does |
| --- | --- |
| `pnpm install` | Installs everything (once) |
| `npm run build` | Makes `dist/`, which the Mac app carries |
| `npm run dev` | Runs the server on its own and prints a `curl` command to try |
| `npm test` | Builds, then runs every test. No internet or Supabase needed |
| `npm run cloud:deploy` | Creates or updates the tables and settings in your Supabase project. It shows the changes and asks first |

`npm run mac` in `client/` builds this for you.

## Turning on sync

Without these steps the app works, and keeps everything on the device.

1. Create a free project at supabase.com.
2. Copy `.env.example` to `.env` and fill in the two values. The file says where each one is.
3. Install the Supabase command line tool (`brew install supabase/tap/supabase`), run `supabase login`, then `supabase link --project-ref <your project ref>` in this folder.
4. Set up email. In the dashboard, under Authentication > Emails > SMTP Settings, enter a mail server, such as Gmail with an app password. Supabase refuses the email text in step 5 without one.
5. Run `npm run cloud:deploy`. It sends the tables, the settings and the email text in `supabase/templates/`.
6. Turn on Google. In the Google Cloud console, create an OAuth client of the type "Web application" with the redirect address `https://<your project ref>.supabase.co/auth/v1/callback`. Put its client ID and secret in the Supabase dashboard, under Authentication > Sign In / Providers > Google.
7. Rebuild the apps.

`SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` go into the app and are meant to be public. No database password is needed. The build stops if a secret key or a database URL ends up in the app.

## How it works

- The page keeps its own copy of the data, as before. After each change it sends that copy to the server, which works out what changed.
- Everything is stored as records: a task, a project, a routine, one month of a routine, and so on.
- If two devices change different parts of a task, both changes stay. If they change the same part, the later one wins.
- In Supabase, each person can reach only their own rows. Those rules are in `supabase/migrations`, and `test/cloud` checks them.
- A running timer, snoozes, sounds and the sample data stay on the device.

## Where things are

- `src/core/`: records, merging and sync. Plain JavaScript, so phones and the website can use it too.
- `src/store/`: the database file on the device.
- `src/cloud/`: sign-in, and talking to Supabase.
- `src/core/accounts.js`, `src/core/schedule.js`: signing in and out, and when to sync.
- `src/http/app.js`: the routes.
- `src/phone.js`: the same calls on a phone, with no server. `src/store/browser-store.js` keeps the data there.
- `src/main.js`: starts it all.
- `prisma/device/`: the database on the device.
- `supabase/`: the cloud database and its settings. Add a change with `supabase migration new <name>`.
- Never edit a migration that has shipped, in either place; add a new one.

## Good to know

- Keep Prisma on 7.10.1. Version 8 works differently, and its SQLite support isn't finished.
- A free Supabase project pauses after a week without use. The app keeps working, but sync waits until you resume the project.
- People can sign in with Google, or with an email and password. "Confirm email" must stay on: with it off, someone could claim another person's address. So email sign-up needs a mail server of our own, because Supabase's free one only reaches your own team. Until then the app says "Email sign-up is not turned on yet."
- After a code from an email is accepted, the app always sets the password again. Supabase keeps the password from the first sign-up with an address, and that may have been someone else's.
