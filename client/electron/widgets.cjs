// The desktop widgets, the menu bar panel and the floating timer. Each is a see-through window showing www/widgets.html.
// Where macOS has Longhand's own widgets in its gallery (see gallery.cjs), the desktop ones here stay off.
// They hold no data: the app's page sends a snapshot, and presses go back to it as small commands.
const { BrowserWindow, Menu, Tray, app, ipcMain, nativeImage, screen } = require('electron');
const fs = require('node:fs'), path = require('node:path');
const NAMES = { next: 'Timer', ring: 'Focused today', streak: 'Streak', day: 'Your day', year: 'Last 16 weeks', add: 'Start fast', date: 'Date', rout: 'Routines' };
let file, set = { on: true, float: false, hide: [], pos: {}, at: null }, data = null, bar = '', tray = null, act = () => {}, open = () => {}, quit = false, saving, hidden = 0, grab = null, editing = false, gallery = null, more = () => [];
const wins = { desk: null, pop: null, float: null };

const save = () => { clearTimeout(saving); saving = setTimeout(() => fs.writeFile(file, JSON.stringify(set), () => {}), 300); };
const tell = (m, only) => { for (const k of only ? [only] : Object.keys(wins)) { const w = wins[k]; if (w && !w.isDestroyed()) w.webContents.send('w', m); } };
const who = e => Object.keys(wins).find(k => wins[k] && !wins[k].isDestroyed() && wins[k].webContents === e.sender);

function make(k, o) {
  const w = wins[k] = new BrowserWindow(Object.assign({ frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, show: false, type: 'panel', title: 'Longhand', acceptFirstMouse: true,
    webPreferences: { preload: path.join(__dirname, 'widgets-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } }, o));
  w.setVisibleOnAllWorkspaces(true, { skipTransformProcessType: true, visibleOnFullScreen: k !== 'desk' });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); w.webContents.on('will-navigate', e => e.preventDefault());
  w.on('close', e => { if (!quit && w.keep !== false) e.preventDefault(); }); w.on('closed', () => { if (wins[k] === w) wins[k] = null; });
  w.loadURL('longhand://app/widgets.html?v=' + k); return w;
}
const drop = k => { const w = wins[k]; wins[k] = null; if (w && !w.isDestroyed()) { w.keep = false; w.destroy(); } };

// One window over the desktop, just under normal windows. Only the cards take clicks; the rest goes through to the desktop.
function desk() {
  if (!set.on) return drop('desk'); if (wins.desk) return;
  const w = make('desk', { ...screen.getPrimaryDisplay().workArea, focusable: false });
  w.setHiddenInMissionControl(true); level(); w.once('ready-to-show', () => { w.showInactive(); level(); });
}
// Just under normal windows, and only the cards take clicks. While choosing, the widgets are on top and take every click.
function level() {
  const w = wins.desk; if (!w || w.isDestroyed()) return;
  w.setAlwaysOnTop(true, editing ? 'floating' : 'normal', editing ? 0 : -1); w.setFocusable(editing); w.setIgnoreMouseEvents(!editing, { forward: true });
  if (editing && w.isVisible()) w.focus();
}
// Choosing widgets, on the desktop itself. Taking the last one off turns widgets off, so Settings never says "on" with nothing there.
function edit(on) {
  if (gallery) { if (on) gallery(); return; }
  if (on === editing) { if (on) level(); return; }
  editing = on; if (on) { set.on = true; save(); desk(); } tell({ edit: on }, 'desk');
  if (on) level(); else setTimeout(() => { if (editing) return; if (set.hide.length >= Object.keys(NAMES).length) { set.on = false; save(); desk(); changed({ on: false, float: set.float }); } else level(); }, 260);
  changed({ on: set.on, float: set.float });
}
function float() {
  const want = set.float && data && data.run; if (!want) { if (wins.float && wins.float.isVisible()) wins.float.hide(); return; }
  if (!wins.float) {
    const a = screen.getPrimaryDisplay().workArea, W = 250, H = 270, at = set.at && screen.getAllDisplays().some(d => set.at[0] > d.workArea.x - W / 2 && set.at[0] < d.workArea.x + d.workArea.width - W / 2 && set.at[1] >= d.workArea.y - 20 && set.at[1] < d.workArea.y + d.workArea.height - 80) ? set.at : [a.x + a.width - W - 24, a.y + a.height - H - 24];
    const w = make('float', { x: Math.round(at[0]), y: Math.round(at[1]), width: W, height: H }); w.setAlwaysOnTop(true, 'floating'); w.setIgnoreMouseEvents(true, { forward: true }); w.once('ready-to-show', () => { if (set.float && data && data.run) w.showInactive(); });
  } else if (!wins.float.isVisible()) wins.float.showInactive();
}
function pop() {
  if (wins.pop && wins.pop.isVisible()) return shut(); if (Date.now() - hidden < 250) return; // the click that closed it
  const w = wins.pop || make('pop', { width: 370, height: 520, show: false }), b = tray.getBounds(), a = screen.getDisplayNearestPoint({ x: b.x, y: b.y }).workArea;
  const go = () => { w.setPosition(Math.round(Math.max(a.x + 4, Math.min(a.x + a.width - 374, b.x + b.width / 2 - 240))), Math.round(a.y)); w.show(); w.focus(); tell({ show: true }, 'pop'); tray.setHighlightMode && tray.setHighlightMode('always'); };
  if (!w.ready) { w.setAlwaysOnTop(true, 'pop-up-menu'); w.on('blur', () => shut()); w.once('ready-to-show', () => { w.ready = true; go(); }); } else go();
}
function shut() { const w = wins.pop; if (!w || !w.isVisible() || w.going) return; hidden = Date.now(); w.going = true; tell({ bye: true }, 'pop'); setTimeout(() => { w.going = false; if (!w.isDestroyed()) w.hide(); }, 120); }

// The menu bar icon is a small ring that fills as the session runs
function ring(p) {
  const n = 36, buf = Buffer.alloc(n * n * 4); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const dx = x - 17.5, dy = y - 17.5, r = Math.hypot(dx, dy), edge = Math.max(0, Math.min(1, 2.9 - Math.abs(r - 11.5))), a = (Math.atan2(dx, -dy) / (2 * Math.PI) + 1) % 1; buf[(y * n + x) * 4 + 3] = Math.round(255 * edge * (p == null || a <= p ? 1 : 0.34)); }
  const i = nativeImage.createFromBitmap(buf, { width: n, height: n, scaleFactor: 2 }); i.setTemplateImage(true); return i;
}
function menubar() {
  if (data && data.bar === false) { if (tray) tray.destroy(); tray = null; return; } if (!data && !bar) return;
  if (!tray) { tray = new Tray(ring(null)); tray.setToolTip('Longhand'); tray.setIgnoreDoubleClickEvents(true); tray.on('click', pop); tray.on('right-click', () => tray.popUpContextMenu(menu())); tray.was = null; }
  const r = data && data.run, el = r ? (r.paused ? r.el : (Date.now() - r.start) / 1000) : 0, p = r && r.total ? Math.round(Math.min(1, el / r.total) * 40) / 40 : null; if (tray.was !== p) { tray.was = p; tray.setImage(ring(p)); }
  if (tray.text !== bar) { tray.text = bar; tray.setTitle(bar ? ' ' + bar : '', { fontType: 'monospacedDigit' }); }
}
// These are in the menus at the top of the screen as well
const lines = () => [...(gallery ? [] : [{ label: 'Desktop Widgets', type: 'checkbox', checked: set.on, click: () => turn({ on: !set.on }) }]), { label: 'Floating Timer', type: 'checkbox', checked: set.float, click: () => turn({ float: !set.float }) }, { label: gallery ? 'Add Widgets…' : 'Add or Remove Widgets…', click: () => edit(true) }];
function menu(key) {
  const hide = set.hide; return Menu.buildFromTemplate([
    ...(key && NAMES[key] ? [{ label: 'Hide ' + NAMES[key], click: () => { set.hide = hide.concat(key); put(); } }, { type: 'separator' }] : key === 'float' ? [{ label: 'Hide Floating Timer', click: () => turn({ float: false }) }, { type: 'separator' }] : []),
    ...lines(), { type: 'separator' }, ...(key ? [] : [...more(), { type: 'separator' }]), { label: 'Open Longhand', click: () => open() }, ...(key ? [] : [{ label: 'Quit Longhand', click: () => app.quit() }])]);
}
const put = () => { save(); tell({ hide: set.hide, pos: set.pos }, 'desk'); };
let changed = () => {};
function turn(o) { if (o.edit) { edit(true); return { on: set.on, float: set.float }; } if (o.on === false) editing = false; if (gallery) o = { float: o.float }; for (const k of ['on', 'float']) if (typeof o[k] === 'boolean') set[k] = o[k]; if (o.on && set.hide.length >= Object.keys(NAMES).length) set.hide = []; save(); desk(); float(); tell({ float: set.float }); changed({ on: set.on, float: set.float }); return { on: set.on, float: set.float }; }

module.exports = {
  // `command` hands a press to the app's page, `show` brings its window forward, `onChange` keeps Settings and the menus right,
  // `gallery` explains macOS's own widgets when this copy has them, `more` adds lines to the icon's menu
  start({ command, show, onChange, gallery: g, more: m }) {
    gallery = g || null; more = m; act = command; open = show; changed = onChange; file = path.join(app.getPath('userData'), 'widgets.json');
    try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); set = { on: v.on !== false, float: !!v.float, hide: Array.isArray(v.hide) ? v.hide.filter(k => NAMES[k]) : [], pos: v.pos && typeof v.pos === 'object' ? v.pos : {}, at: Array.isArray(v.at) ? v.at : null }; } catch (e) {} if (gallery) set.on = false;
    const on = (n, f) => ipcMain.on('w-' + n, (e, _, v) => { const k = who(e); if (k) f(k, v, wins[k]); });
    ipcMain.on('w-state', e => { e.returnValue = who(e) ? { data, hide: set.hide, pos: set.pos, float: set.float, edit: who(e) === 'desk' && editing } : null; });
    on('cmd', (k, c) => { if (!c || typeof c !== 'object') return; if (c.a === 'open') open(); act(c); });
    on('over', (k, v, w) => { if (k === 'desk' && editing) return; if (v === 'close') { if (k === 'pop') shut(); } else if (k !== 'pop') w.setIgnoreMouseEvents(!v, { forward: true }); });
    on('place', (k, v) => { if (k !== 'desk' || !v || typeof v !== 'object') return; set.pos = {}; for (const n of Object.keys(NAMES)) if (Array.isArray(v[n]) && v[n].every(Number.isFinite)) set.pos[n] = v[n].slice(0, 2); save(); });
    on('hide', (k, v) => { if (k === 'desk' && Array.isArray(v)) { set.hide = Object.keys(NAMES).filter(n => v.includes(n)); save(); } });
    on('edit', (k, v) => { if (k === 'desk') edit(!!v); });
    on('menu', (k, v, w) => menu(v).popup({ window: w }));
    on('float', (k, v) => turn({ float: !!v }));
    on('size', (k, h, w) => { if (k === 'pop' && h > 100 && h < 900) w.setSize(370, Math.round(h)); });
    on('move', (k, v, w) => { if (k !== 'float') return; if (v === 'start') grab = w.getPosition(); else if (v === 'end') { grab = null; set.at = w.getPosition(); save(); } else if (grab && Array.isArray(v)) w.setPosition(Math.round(grab[0] + v[0]), Math.round(grab[1] + v[1])); });
    const fitted = () => { const w = wins.desk; if (w && !w.isDestroyed()) w.setBounds(screen.getPrimaryDisplay().workArea); }; for (const n of ['display-metrics-changed', 'display-added', 'display-removed']) screen.on(n, fitted);
    app.on('before-quit', () => { quit = true; });
  },
  update(d) { if (!d || d.v !== 1) return; data = d; tell({ data }); desk(); float(); menubar(); },
  bar(text) { bar = String(text || ''); menubar(); },
  seen(v) { tell({ seen: v }); },
  calm(v) { tell({ calm: !!v }); },
  turn, get lines() { return lines(); }, get state() { return { on: set.on, float: set.float }; }, wins
};
