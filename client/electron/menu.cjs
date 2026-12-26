// The menus at the top of the screen. The settings you may want at any moment live here; the page keeps their values.
const { Menu } = require('electron');
let p = null, o = {}, was = '', later;

const set = (k, v) => { o.send({ a: 'set', k, v }); clearTimeout(later); later = setTimeout(build, 500); }; // macOS ticks an item by itself, so put back what the page really has
const tick = (label, k) => ({ label, type: 'checkbox', checked: !!p[k], click: () => set(k, !p[k]) });
const pick = (label, k, list) => ({ label, submenu: list.map(([v, t]) => ({ label: t, type: 'radio', checked: p[k] === v, click: () => set(k, v) })) });
const look = () => [pick('Appearance', 'theme', [['light', 'Light'], ['dark', 'Dark'], ['system', 'Automatic']]), pick('Clock', 'clock', [['12', '12-Hour'], ['24', '24-Hour'], ['auto', 'Automatic']]), tick('Reduce Animation', 'calm')];
const sound = () => [pick('Alarm Song', 'song', p.songs), tick('Chime at Start and Finish', 'chime'), tick('Reminder Sound', 'rsn'), { type: 'separator' }, tick('Tell Me When a Session Ends', 'notify')];
const open = { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => { o.show(); o.send({ a: 'settings' }); } }, line = { type: 'separator' };

function build() {
  const w = o.widgets();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu', submenu: [{ role: 'about' }, line, open, ...(p ? [tick('Open at Login', 'login')] : []), line, { role: 'services' }, line, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, line, { role: 'quit' }] },
    { role: 'editMenu' },
    { label: 'View', submenu: [...(p ? [...look(), line, tick('Show Longhand in the Menu Bar', 'bar'), ...w, line] : []), { role: 'reload' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] },
    ...(p ? [{ label: 'Sounds', submenu: sound() }] : []),
    { role: 'windowMenu' }]));
}

module.exports = {
  // `send` hands a choice to the page, `show` brings its window forward, `widgets` gives the lines about widgets
  start(x) { o = x; build(); },
  update(v) { if (!v || !Array.isArray(v.songs)) return; const k = JSON.stringify(v); if (k === was) return; was = k; p = v; build(); },
  build,
  // The same choices for the menu bar icon's own menu
  get short() { return p ? [{ label: 'Alarm Song', submenu: sound()[0].submenu }, ...look(), line, open] : [open]; }
};
