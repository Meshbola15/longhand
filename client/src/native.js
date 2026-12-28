// The bridge between the Longhand page and the device it runs on.
import { Capacitor, SystemBars, SystemBarsStyle, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';

const mac = window.lhMac, native = Capacitor.isNativePlatform(), KEYS = ['longhand-data', 'longhand-own', 'longhand-theme', 'longhand-calm', 'longhand-live', 'longhand-met'];
document.documentElement.classList.add(mac ? 'mac' : Capacitor.getPlatform());
if (native) document.documentElement.classList.add('touch');
// Before WebView 140 Capacitor keeps the page clear of the system bars, which then stay dark in both themes.
const oldView = +((/Android.*Chrome\/(\d+)/.exec(navigator.userAgent) || [])[1] || 999) < 140;
const quiet = p => Promise.resolve(p).catch(e => console.warn('[longhand]', e && e.message || e));

// The system may clear web storage when a phone runs low on space, so a second copy lives in native storage.
async function restore() {
  if (!native || localStorage.getItem('longhand-data')) return;
  let found = false;
  for (const key of KEYS) { const { value } = await Preferences.get({ key }); if (value != null) { localStorage.setItem(key, value); found = found || key === 'longhand-data'; } }
  if (found) location.reload();
}
const pending = {};
const flush = () => { for (const key of Object.keys(pending)) { clearTimeout(pending[key]); delete pending[key]; const value = localStorage.getItem(key); if (value != null) quiet(Preferences.set({ key, value })); } };

// In a browser this is only the sample on the website. The app itself is a download.
const web = !mac && !native, demo = new URLSearchParams(location.search).has('demo');
if (demo) document.documentElement.classList.add('demo');
if (web && !demo && /\/app\/(index\.html)?$/.test(location.pathname)) location.replace('../');
if (web && matchMedia('(pointer: coarse)').matches) document.documentElement.classList.add('touch');

const ios = Capacitor.getPlatform() === 'ios'; // an iPhone makes no sound unless one is named
let last = '', song = 'daybreak', chain = Promise.resolve(), timer, allowed = false;
// Asks once, however many things need it at the same time
let asking = null;
const permit = () => asking = asking || (async () => { let p = await LocalNotifications.checkPermissions(); if (p.display.startsWith('prompt')) p = await LocalNotifications.requestPermissions(); return allowed = p.display === 'granted'; })().finally(() => { asking = null; });
async function ring(alarms) {
  if (mac) { mac.alarms(alarms); return; }
  if (!native) return;
  alarms = alarms.filter(a => !a.run); // the phone sets the ends of a session itself, from the snapshot, so that Pause outside the app moves them too
  if (!ios && plug) await plug.alarm({ song }); // Android ties a sound to a channel, so the song gets its own
  const old = await LocalNotifications.getPending();
  if (old.notifications.length) await LocalNotifications.cancel({ notifications: old.notifications.map(n => ({ id: n.id })) });
  if (!alarms.length) return;
  if (!allowed && !(await permit())) return;
  // An alarm sounds three times, a minute apart, in case the first is missed. Answering it in the app cancels the rest.
  // Android mutes an alert while an earlier one in the same group is still showing, so each gets its own group.
  const list = alarms.flatMap(a => a.ring && !a.once ? [0, 1, 2].map(n => ({ ...a, at: a.at + n * 60000 })) : [a]).sort((a, b) => a.at - b.at).slice(0, 56); // an iPhone holds 64, and a session's own ends take up to eight
  await LocalNotifications.schedule({ notifications: list.map((a, i) => ({ id: i + 1, title: a.title, body: a.body, extra: { soft: !!a.soft }, channelId: a.ring ? 'alarm-' + song : 'sessions', smallIcon: 'ic_bell', ...(ios ? {} : { group: 'at-' + a.at }), ...(ios ? { sound: a.ring ? 'alarm-' + song + '.caf' : 'default', silent: !!a.ring } : {}), schedule: { at: new Date(a.at), allowWhileIdle: true } })) });
}

// The Mac app has a server inside it, which keeps a second copy of the data and syncs it once you sign in.
// Phones can't run one, so phone.js does the same work inside the page, and only once you sign in.
// The page keeps its own copy either way. BASE names the copy the server knows this page has.
const DATA = 'longhand-data', BASE = 'longhand-base', JOIN = 'longhand-join';
const stored = () => { try { const d = JSON.parse(localStorage.getItem(DATA)); return d && d.v === 1 ? d : null; } catch (e) { return null; } };
let unsent = true, taking = false, turn = null, soon;
let started = null;
const phone = () => started = started || new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'phone.js'; s.onload = ok; s.onerror = () => no(new Error('phone.js is missing')); document.head.append(s); })
  .then(() => window.LHPhone.startPhone({ storage: { getItem: async key => (await Preferences.get({ key })).value, setItem: (key, value) => Preferences.set({ key, value }), removeItem: key => Preferences.remove({ key }) } }))
  .catch(e => { started = null; throw e; });
async function api(method, path, body) {
  if (native) return (await phone())(method, path, body);
  const r = await fetch('/api' + path, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) }), j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error.message), { code: j.error.code }); return j;
}
async function send() {
  const blob = stored(); unsent = false; if (!blob || blob.clr === false) return; // the sample data stays here
  try { localStorage.setItem(BASE, (await api('PUT', '/state', { base: localStorage.getItem(BASE), blob })).base); } catch (e) { if (e.code !== 'adopt-first') { unsent = true; throw e; } }
}
// Shows what came from your other devices. If you change something meanwhile, or are busy, it waits for the next turn.
async function load() {
  const app = window.LH.app; if (!app || !app.adopt) return;
  const { base, blob } = await api('GET', '/state?day=' + app.state.rday); await new Promise(r => setTimeout(r)); if (!blob || unsent) return;
  taking = true; let took; try { took = app.adopt(blob); } finally { taking = false; }
  if (took) { localStorage.setItem(BASE, base); await api('POST', '/state/held', { base }); }
}
async function exchange() {
  if (!stored()) { localStorage.removeItem(BASE); unsent = false; await load(); return; } // nothing here, so nothing was deleted here
  if (unsent) await send(); const now = await api('GET', '/status'); tell({ at: now }); if (now.stale) await load();
}
// The account, as Settings shows it. `at` is what the server last said; `step` is how far a sign-in has come.
let acc = { at: null, step: '', error: '' };
function tell(change) {
  const next = Object.assign({}, acc, change), app = window.LH.app, key = a => JSON.stringify([a.step, a.error, a.at && [a.at.user, a.at.owner, a.at.pending, a.at.lastSync, a.at.error, a.at.configured]]), same = key(next) === key(acc);
  acc = next; if (app && (!same || !app.state.acc)) app.setState({ acc });
}
let again = null, picked;
const account = {
  // By email. `way` is sign-up, sign-in or code/finish. Gives the code of what went wrong: `confirm-email` means a code is in the mail.
  email(way, v, choice) {
    picked = choice || (way === 'code/finish' ? picked : null); // chosen when signing up, still true once the code is in
    again = c => this.email(way === 'code/finish' ? 'sign-in' : way, v, c); // a code works only once
    return enter(way, Object.assign({}, v, picked));
  },
  async code(kind, email) { tell({ step: 'wait', error: '' }); try { await api('POST', '/account/code', { kind, email }); tell({ step: '' }); return ''; } catch (e) { tell({ step: '', error: e.message }); return e.code || 'unknown'; } },
  // The same sign-in once more, now that they said what to do with the plans on this device
  retry(choice) { return again ? again(choice) : this.google(choice); },
  // Google opens in the browser, which comes back to the app at longhand://auth. The app may be closed in between, so the choice is stored.
  async google(choice) {
    again = null; tell({ step: 'open', error: '' });
    try { const { url } = await api('POST', '/account/google'); if (acc.step !== 'open') return; localStorage.setItem(JOIN, JSON.stringify(choice || {})); tell({ step: 'browser' }); if (native) await Browser.open({ url }); else window.open(url); } catch (e) { tell({ step: '', error: e.message }); }
  },
  cancel() { localStorage.removeItem(JOIN); tell({ step: '', error: '' }); },
  ask(step) { tell({ step, error: '' }); },
  async leave(method, path) { tell({ step: 'wait', error: '' }); try { tell({ at: await api(method, path), step: '' }); } catch (e) { tell({ step: '', error: e.message }); } },
  signOut() { return this.leave('POST', '/account/sign-out'); },
  remove() { return this.leave('DELETE', '/account'); }
};
// The end of every sign-in: the account gets what is on this device, and the page hears how it went.
async function enter(way, body) {
  tell({ step: 'wait', error: '' });
  try {
    await turn; if (stored()) await send();
    tell({ at: await api('POST', '/account/' + way, body), step: '' }); again = picked = null;
    const app = window.LH.app; if (app) { if (app.state.dlg === 'set' || app.state.dlg === 'acc') app.shut(); app.setState({ jn: null }); app.toast('Signed in as ' + acc.at.user.email, null); } setTimeout(meet, 300); return '';
  } catch (e) {
    const ask = e.code === 'other-account', app = window.LH.app; tell({ step: ask ? 'other' : '', error: ask || e.code === 'confirm-email' ? '' : e.message, at: await api('GET', '/status').catch(() => acc.at) });
    if (ask && app && !app.state.dlg) app.setState({ dlg: 'acc', jn: { m: 'start', e: '', p: '', c: '' } }); return e.code || 'unknown';
  }
}
async function back(address) {
  const url = URL.canParse(address) ? new URL(address) : null, join = localStorage.getItem(JOIN); if (!url || url.host !== 'auth' || !join) return; // only a sign-in that was started here
  localStorage.removeItem(JOIN); if (native) quiet(Browser.close()); const code = url.searchParams.get('code');
  if (!code) { tell({ step: '', error: url.searchParams.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : 'Google sign-in didn’t work. Please try again.' }); return; }
  await enter('google/finish', Object.assign({ code }, JSON.parse(join)));
}
const meet = () => { if (mac || acc.at && acc.at.user) turn = turn || exchange().catch(e => { if (e.code !== 'no-server') console.warn('[longhand]', e.message); }).finally(() => { turn = null; if (unsent) { clearTimeout(soon); soon = setTimeout(meet, 3000); } }); };

// Widgets: the page sends a snapshot after each change, and the buttons on them come back as commands.
// Everything goes through the page, so a press on a widget is saved and synced like any other change.
const plug = native ? registerPlugin('LonghandWidgets') : null, press = c => { const app = window.LH.app; if (app && app.widget) app.widget(c); };
let shown = '', sent = '', taking2 = null;
// The live timer: a Live Activity on an iPhone, an ongoing notification on Android. Both are drawn from the snapshot.
const LIVE_ID = 900001, send2 = () => quiet(plug.update({ json: sent }));
const live = native ? {
  on: localStorage.getItem('longhand-live') !== '0', ok: true,
  tell() { const app = window.LH.app; if (app) app.setState({ lv: {} }); },
  async look() { const { ok } = await plug.live(); if (ok !== this.ok) { this.ok = ok; this.tell(); } return ok; },
  async set(v) {
    this.on = v; localStorage.setItem('longhand-live', v ? '1' : '0'); window.LH.saved('longhand-live'); this.tell();
    if (v && !(await this.look())) { if (!ios) await permit(); if (!(await this.look())) await plug.liveSettings(); }
  }
} : null;
const drain = () => { if (plug && window.LH.app) taking2 = taking2 || plug.take().then(r => { for (const c of JSON.parse(r && r.json || '[]')) press(c); }).catch(e => console.warn('[longhand]', e && e.message || e)).finally(() => { taking2 = null; }); };

let theme, login, bar, menu;
window.LH = {
  wd: mac && mac.widgetsSet ? mac.widgetsSet(null) : null,
  wdSet(v) { return this.wd = mac.widgetsSet(v); },
  widgets(data) { if (mac && mac.widgets) mac.widgets(data); else if (plug) { const k = JSON.stringify(Object.assign({}, data, { at: 0, run: data.run && Object.assign({}, data.run, data.run.paused ? { start: 0, end: 0 } : { start: Math.round(data.run.start / 2000), end: 0, el: 0 }) })); if (k === shown) return; shown = k; sent = JSON.stringify(data); send2(); if (data.run && !allowed) quiet(permit().then(ok => { if (ok) send2(); return live.look(); })); } },
  live,
  mac: !!mac,
  menu: mac && mac.menu ? v => { const k = JSON.stringify(v); if (k !== menu) { menu = k; mac.menu(v); } } : null, // the menus at the top of the screen show these settings
  phone: native,
  ios: !!ios,
  web,
  account: mac || native ? account : null,
  h12: mac ? mac.h12 : null,
  tick: mac && mac.onTick ? f => mac.onTick(f) : null, // a clock that keeps time while the window is hidden
  app: null,
  saved(key) { if ((mac || native) && key === DATA && !taking) { unsent = true; clearTimeout(soon); soon = setTimeout(meet, 800); } if (native) { clearTimeout(pending[key]); pending[key] = setTimeout(flush, 800); } },
  sync(s) {
    if (s.theme !== theme) { theme = s.theme; document.documentElement.style.background = theme === 'light' ? '#EFF2F8' : '#070B1C'; const tint = document.querySelector('meta[name=theme-color]'); if (tint) tint.content = theme === 'light' ? '#EFF2F8' : '#070B1C'; if (native) quiet(SystemBars.setStyle({ style: theme === 'light' && !oldView ? SystemBarsStyle.Light : SystemBarsStyle.Dark })); this.saved('longhand-theme'); }
    if (mac && s.login !== login) { login = s.login; mac.login(login); }
    clearTimeout(timer);
    timer = setTimeout(() => { const k = JSON.stringify([s.alarms, mac ? 0 : s.song]); if (k === last) return; last = k; song = s.song || song; chain = chain.then(() => quiet(ring(s.alarms))); }, 500);
  },
  // The app is ringing or has been answered, so the system's own alert can go, and its sound with it
  hush() {
    const clear = async () => { if (ios) return LocalNotifications.removeAllDeliveredNotifications(); const n = (await LocalNotifications.getDeliveredNotifications()).notifications.filter(q => q.id !== LIVE_ID); if (n.length) await LocalNotifications.removeDeliveredNotifications({ notifications: n }); }; // on Android the live timer is one of them, and stays
    if (native) for (const t of [0, 400, 1500]) setTimeout(() => quiet(clear()), t);
  },
  bar(text) { if (mac && text !== bar) { bar = text; mac.bar(text); } }
};

if (mac) { window.addEventListener('load', () => setTimeout(meet, 1500)); window.addEventListener('focus', meet); setInterval(meet, 30000); if (mac.onAuth) mac.onAuth(back); }
if (mac && mac.onWidget) { mac.onWidget(press); mac.onWidgets(v => { window.LH.wd = v; if (window.LH.app) window.LH.app.setState({ wd: v }); }); }
if (native) {
  quiet(restore());
  const greet = () => api('GET', '/status').then(at => { tell({ at }); meet(); }); window.addEventListener('load', () => setTimeout(() => quiet(greet().then(() => App.getLaunchUrl()).then(u => u && back(u.url))), 1500)); setInterval(() => { if (!document.hidden) meet(); }, 30000);
  App.addListener('appUrlOpen', u => back(u.url));
  // Also sent when a round or step ends, so a page in the background moves on to the next
  plug.addListener('command', () => { const app = window.LH.app; if (app && document.hidden) app.tick2(); drain(); }); window.addEventListener('load', () => setTimeout(() => { drain(); quiet(live.look()); }, 900));
  if (Capacitor.getPlatform() === 'android') quiet(LocalNotifications.createChannel({ id: 'sessions', name: 'Sessions and reminders', importance: 4 }));
  // A reminder that arrives while the app is open already shows its own banner
  LocalNotifications.addListener('localNotificationReceived', n => { if (n.extra && n.extra.soft && !document.hidden) quiet(LocalNotifications.removeDeliveredNotifications({ notifications: [n] })); });
  App.addListener('backButton', () => { if (!window.LH.app || !window.LH.app.back()) App.minimizeApp(); });
  App.addListener('appStateChange', s => { if (s.isActive) { if (window.LH.app) window.LH.app.onVis(); drain(); quiet(live.look()); if (acc.at && acc.at.user) quiet(api('POST', '/sync').then(at => { tell({ at }); meet(); })); } else flush(); });
  // Put the page back in place after the keyboard closes
  document.addEventListener('focusout', () => setTimeout(() => window.scrollTo(0, 0), 60));
}
