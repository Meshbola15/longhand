// The widgets in macOS's own gallery. They are a small separate program inside the app (see mac/), so the two talk through files:
// snapshot.json is what the widgets show, commands.json is what was pressed on them.
const { app } = require('electron');
const fs = require('node:fs'), path = require('node:path');
let mac = null, dir, data = null, shown = '', seen = 0, send = () => {}, timer;
const at = n => path.join(dir, n);
const presses = () => { try { const l = JSON.parse(fs.readFileSync(at('commands.json'), 'utf8')); return Array.isArray(l) ? l.filter(c => c && c.at > 0) : []; } catch (e) { return []; } };

function write(when) {
  try { fs.writeFileSync(at('snapshot.new'), JSON.stringify(Object.assign({}, data, { at: when }))); fs.renameSync(at('snapshot.new'), at('snapshot.json')); if (!presses().some(c => c.at > seen)) fs.rmSync(at('commands.json'), { force: true }); mac.reload(); } catch (e) { console.warn('[longhand] widgets:', e.message); }
}
// Presses made while the app was closed wait in the file until the page is up
function pull() {
  if (!data) return; const fresh = presses().filter(c => c.at > seen); if (!fresh.length) return;
  seen = Math.max(...fresh.map(c => c.at)); fresh.forEach(send);
  clearTimeout(timer); timer = setTimeout(() => write(Math.max(seen, data.at)), 1500); // a press that changed nothing still has to leave the file
}

module.exports = {
  // False when this copy of the app has no widgets inside it, for example while developing
  start(command) {
    send = command; dir = path.join(app.getPath('userData'), 'widgets');
    try { if (!fs.existsSync(path.join(process.resourcesPath, '..', 'PlugIns', 'LonghandWidgets.appex'))) return false; mac = require(path.join(process.resourcesPath, 'widgets.node')); fs.mkdirSync(dir, { recursive: true }); fs.watch(dir, (_, n) => { if (!n || n === 'commands.json') pull(); }); } catch (e) { console.warn('[longhand] widgets:', e.message); mac = null; }
    return !!mac;
  },
  // Leaves out what moves by itself, so a running timer doesn't redraw the widgets each second
  update(d) {
    if (!mac || !d || d.v !== 1) return; const first = !data, r = d.run, k = JSON.stringify(Object.assign({}, d, { at: 0, run: r && Object.assign({}, r, r.paused ? { start: 0, end: 0 } : { start: Math.round(r.start / 2000), end: 0, el: 0 }) }));
    data = d; if (k !== shown) { shown = k; clearTimeout(timer); write(d.at); } if (first) pull();
  }
};
