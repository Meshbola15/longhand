const { app, BrowserWindow, Notification, dialog, ipcMain, net, powerMonitor, protocol, session, shell, systemPreferences } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const server = require('./server.cjs'), widgets = require('./widgets.cjs'), gallery = require('./gallery.cjs'), menu = require('./menu.cjs');

const WWW = path.join(__dirname, '..', 'www'), HOME = 'longhand://app/index.html';
let win = null, quitting = false, timers = [], locked = false, wanted = null, signIn = null, awake = false;

// A window nobody can see draws nothing, and Chromium slows the timers in it. The page's clock therefore ticks from here, so
// sessions and alarms stay on time. The switch keeps the page's other timers from dropping to one a minute.
app.commandLine.appendSwitch('disable-features', 'IntensiveWakeUpThrottling');
// A real origin, so saved data and page loading work the same as on the phones.
protocol.registerSchemesAsPrivileged([{ scheme: 'longhand', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();

function show() {
  if (!win) return open();
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}
// Once a second. It also says whether the window can be seen, because macOS doesn't tell the page that while the screen is locked.
function beat() {
  const was = locked; locked = powerMonitor.getSystemIdleState(3600) === 'locked'; if (locked !== was) widgets.seen(!locked);
  if (win) win.webContents.send('tick', !locked && win.isVisible() && !win.isMinimized());
}
// The Mac's own 12 or 24-hour choice, which web pages can't see.
function h12() {
  if (systemPreferences.getUserDefault('AppleICUForce24HourTime', 'boolean')) return false;
  if (systemPreferences.getUserDefault('AppleICUForce12HourTime', 'boolean')) return true;
  // A Mac set to another region says "en-US@rg=dezzzz", which Intl refuses. That region decides the clock.
  const [tag, extra = ''] = app.getSystemLocale().split('@'), region = /\brg=([a-z]{2})zzzz/i.exec(extra);
  return !!new Intl.DateTimeFormat(new Intl.Locale(tag, region ? { region: region[1] } : {}), { hour: 'numeric' }).resolvedOptions().hour12;
}
function open() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 760, minHeight: 620, title: 'Longhand', backgroundColor: '#070B1C', show: false,
    titleBarStyle: 'hidden', trafficLightPosition: { x: 20, y: 29 },
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), additionalArguments: h12() ? ['--lh-h12'] : [], contextIsolation: true, sandbox: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required' } // an alarm must sound even if nothing was clicked yet
  });
  win.once('ready-to-show', () => win.show());
  // The red button hides the window, so a running session keeps going. Cmd+Q quits.
  win.on('close', e => { if (!quitting) { e.preventDefault(); win.hide(); } });
  win.on('closed', () => { win = null; });
  for (const e of ['show', 'restore', 'focus']) win.on(e, beat);
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('longhand://app/')) e.preventDefault(); });
  win.loadURL(HOME);
}

ipcMain.on('alarms', (_, list) => {
  timers.forEach(clearTimeout); timers = [];
  for (const a of list) {
    const wait = a.at - Date.now(); if (!(wait > 0 && wait < 2 ** 31)) continue;
    timers.push(setTimeout(() => { if (a.soft && win && win.isFocused()) return; /* the app shows its own banner */ const n = new Notification({ title: String(a.title), body: String(a.body), silent: !!a.ring }); n.on('click', show); n.show(); if (a.ring && app.dock) app.dock.bounce('critical'); }, wait));
  }
});
const command = c => { if (win) win.webContents.send('widget', c); };
const page = f => (e, v) => { if (win && e.sender === win.webContents) f(e, v); };
ipcMain.on('bar', page((_, text) => widgets.bar(text)));
ipcMain.on('widgets', page((_, data) => { awake = true; widgets.update(data); gallery.update(data); if (wanted) { command(wanted); wanted = null; } if (signIn) { win.webContents.send('auth', signIn); signIn = null; } }));
ipcMain.on('menu', page((_, v) => menu.update(v)));
ipcMain.on('widgets-set', page((e, v) => { e.returnValue = v ? widgets.turn(v) : widgets.state; }));
ipcMain.on('login', (_, on) => { if (app.isPackaged && app.getLoginItemSettings().openAtLogin !== !!on) app.setLoginItemSettings({ openAtLogin: !!on }); });

// A click on one of the gallery's widgets arrives as longhand://open/<page>, and the browser comes back from Google to
// longhand://auth. Either can arrive before there is a window.
app.on('open-url', (e, url) => {
  e.preventDefault(); const u = URL.canParse(url) ? new URL(url) : null; if (!u || u.protocol !== 'longhand:') return;
  if (u.host === 'auth') { if (app.isReady()) show(); if (awake && win) win.webContents.send('auth', url); else signIn = url; return; }
  if (u.host !== 'open') return;
  const c = { a: 'open', p: u.pathname.slice(1) }; if (app.isReady()) show(); if (awake && win) command(c); else wanted = c;
});
app.on('second-instance', show);
app.on('activate', show);
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', e => { if (server.running()) { e.preventDefault(); server.stop().then(() => app.quit()); } });
app.on('window-all-closed', () => {});
app.whenReady().then(() => {
  server.start();
  const howTo = () => dialog.showMessageBox({ message: 'Add a Longhand widget', detail: 'Right-click an empty part of your desktop and choose Edit Widgets. Pick Longhand in the list, then drag a widget to where you want it.' });
  widgets.start({ show, command, gallery: gallery.start(command) && howTo, more: () => menu.short, onChange: v => { menu.build(); if (win) win.webContents.send('widgets-changed', v); } });
  menu.start({ show, send: command, widgets: () => widgets.lines });
  protocol.handle('longhand', req => {
    if (new URL(req.url).pathname.startsWith('/api/')) return server.forward(req);
    const file = path.normalize(path.join(WWW, decodeURIComponent(new URL(req.url).pathname)));
    if (!file.startsWith(WWW + path.sep)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  session.defaultSession.setPermissionRequestHandler((_, permission, done) => done(permission === 'clipboard-sanitized-write'));
  open();
  setInterval(beat, 1000);
});
