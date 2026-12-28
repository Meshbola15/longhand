// The real Mac app with the server inside it, on a throwaway data folder. Needs `npm run server` first.
const { app, BrowserWindow, Menu, dialog } = require('electron');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), { DatabaseSync } = require('node:sqlite');
const dir = fs.mkdtempSync('/tmp/lh-mac-'); app.setPath('userData', dir); // short, a socket path has a limit
BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive = BrowserWindow.prototype.focus = () => {};
const wait = ms => new Promise(r => setTimeout(r, ms)); let fails = 0;
const page = () => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/index.html')).webContents, /* not the widgets */ js = c => page().executeJavaScript(`(async()=>{const A=window.LH&&window.LH.app;${c}})()`);
const until = async (f, what) => { for (let i = 0; i < 150; i++) { if (await Promise.resolve(f()).catch(() => false)) return; await wait(200); } throw new Error('Timed out: ' + what); };
const ready = () => until(() => js('return !!(A&&A.el&&A.w)'), 'the page');
const reload = async () => { page().reload(); await wait(800); await ready(); };
const test = async (name, f) => { try { await f(); console.log('ok   ' + name); } catch (e) { fails++; console.log('FAIL ' + name + '\n     ' + (e.stack || e).toString().split('\n').slice(0, 12).join('\n     ')); } };
const saved = () => { const db = new DatabaseSync(path.join(dir, 'longhand.db'), { readOnly: true }); try { return db.prepare("select data, deleted from Record where collection = 'item'").all().filter(r => !r.deleted).map(r => JSON.parse(r.data).name).sort(); } finally { db.close(); } };
const names = () => js('return A.state.items.map(x=>x.name).sort()');
app.whenReady().then(async () => {
  await until(async () => page(), 'the window'); page().setAudioMuted(true); await ready();
  await test('the first open offers an account, and it can be skipped', async () => {
    await until(() => js(`return !!document.querySelector('.jns')`), 'the welcome'); const r = await js(`const b=[...document.querySelectorAll('.jns button')], t=b.map(x=>x.textContent.trim()); b.find(x=>x.textContent.trim()==='Skip for now').click(); await new Promise(r=>setTimeout(r,400)); return [t,!document.querySelector('.jns'),localStorage.getItem('longhand-met')]`); assert.deepEqual(r, [['', 'Continue with Google', 'Sign up with email', 'I have an account', 'Skip for now'], true, '1']);
  });
  await test('the server answers inside the app', () => until(() => js(`return (await fetch('/api/health')).ok`), 'the server'));
  await test('what you add is kept in the database too', async () => { await js(`A.addText('Write report tomorrow at 14:00 for 1h')`); await until(() => saved().includes('Write report'), 'the first save'); });
  await test('sample data stays out of it', async () => { await js('A.ownData()'); await wait(2500); assert.deepEqual(saved(), ['Write report']); await js('A.ownData()'); await wait(300); assert.deepEqual(await names(), ['Write report']); });
  await test('a task added just before a reload is not lost', async () => { await js(`A.addText('Last second')`); await wait(100); await reload(); await until(() => saved().includes('Last second'), 'the save after the reload'); });
  await test('if the page loses its copy, the server gives it back', async () => { await js(`localStorage.removeItem('longhand-data')`); await reload(); await until(async () => (await names()).length === 2, 'the data'); assert.deepEqual(await names(), ['Last second', 'Write report']); assert.deepEqual(saved(), ['Last second', 'Write report']); });
  await test('projects keep their uid', async () => { const a = await js('return A.state.prj.map(p=>p.uid)'); assert.ok(a.every(Boolean)); await reload(); assert.deepEqual(await js('return A.state.prj.map(p=>p.uid)'), a); });
  await test('an Undo from before synced data came in is not offered', async () => {
    const r = await js(`const old=A.snap(), S=A.state, d={items:S.items.concat(A.fresh({id:9,name:'From the phone',d:S.rday,start:900})),prj:S.prj,rts:S.rts,rms:S.rms,inv:S.inv,parked:S.parked,days:S.days,who:S.who,cfg:{}}; const took=A.adopt(d); const w=n=>new Promise(r=>setTimeout(r,n)); await w(200); A.toast('late',old); await w(200); const back=A.state.toast.back; A.form('task'); await w(200); const busy=A.adopt(d); A.setState({dlg:null}); return {took,back,busy,n:A.state.items.length}`);
    assert.deepEqual(r, { took: true, back: null, busy: false, n: 3 });
  });
  await test('a hidden window draws nothing, and its clock still ticks', async () => {
    await wait(1200); const r = await js(`const W=A.w,f=W.frame,k=A.k;let n=0;W.frame=function(t){n++;return f.call(this,t)};W.wake();await new Promise(r=>setTimeout(r,3500));delete W.frame;return {n,ticks:A.k-k}`);
    assert.equal(r.n, 0); assert.ok(r.ticks >= 3 && r.ticks <= 4, 'ticks: ' + r.ticks);
  });
  await test('settings sit in the menus at the top, in step with the page', async () => {
    const item = (...p) => p.reduce((m, l) => { const i = (m.submenu || m).items.find(x => x.label === l); assert.ok(i, 'no menu item ' + l); return i; }, Menu.getApplicationMenu()), cfg = k => js(`return A.state.cfg.${k}`);
    await until(async () => item('Sounds', 'Alarm Song', 'Daybreak').checked, 'the menus');
    item('Sounds', 'Alarm Song', 'Rise').click(); await until(async () => item('Sounds', 'Alarm Song', 'Rise').checked && !item('Sounds', 'Alarm Song', 'Daybreak').checked, 'the song'); assert.equal(await cfg('song'), 'rise'); assert.equal(await js('return A.state.tr'), 'rise'); await js('A.trial(null)');
    item('View', 'Appearance', 'Light').click(); await until(() => js(`return A.state.theme==='light'`), 'light'); await until(async () => item('View', 'Appearance', 'Light').checked, 'the tick'); item('View', 'Appearance', 'Automatic').click();
    item('View', 'Clock', '24-Hour').click(); await until(async () => await cfg('clock') === '24' && item('View', 'Clock', '24-Hour').checked, 'the clock');
    const was = await cfg('notify'); item('Sounds', 'Tell Me When a Session Ends').click(); await until(async () => await cfg('notify') === !was && item('Sounds', 'Tell Me When a Session Ends').checked === !was, 'notify');
    await js(`A.pick('calm',true)`); await until(async () => item('View', 'Reduce Animation').checked, 'calm from the page'); await js(`A.pick('calm',false)`);
    item(Menu.getApplicationMenu().items[0].label, 'Settings…').click(); await until(() => js(`return A.state.dlg==='set'`), 'Settings'); const t = await js(`await new Promise(r=>setTimeout(r,300)); return document.querySelector('.stgs').innerText`);
    for (const gone of ['Appearance\n', 'Reduce animation', 'Open at login', 'Desktop widgets', 'Chime']) assert.ok(!t.includes(gone), gone + ' is still in Settings'); for (const kept of ['Alarm song', 'Currency', 'Daylight saving', 'at the top of your screen']) assert.ok(t.includes(kept), kept + ' is missing'); await js('A.shut()');
  });
  await test('the gallery widgets get a snapshot, and their presses reach the page once', async () => {
    const res = fs.mkdtempSync('/tmp/lh-res-'), old = process.resourcesPath, got = [], gal = require('../electron/gallery.cjs'), dirW = path.join(dir, 'widgets'), f = n => path.join(dirW, n), read = n => JSON.parse(fs.readFileSync(f(n), 'utf8'));
    fs.mkdirSync(path.join(res, 'Contents/PlugIns/LonghandWidgets.appex'), { recursive: true }); fs.mkdirSync(path.join(res, 'Contents/Resources')); assert.equal(gal.start(() => {}), false, 'no widgets inside, so none are offered');
    fs.writeFileSync(path.join(res, 'Contents/Resources/fake.js'), 'module.exports={n:0,reload(){this.n++}}');
    const Mod = require('node:module'), load = Mod._load; Mod._load = function (n, ...a) { return n.endsWith('widgets.node') ? load.call(this, path.join(res, 'Contents/Resources/fake.js'), ...a) : load.call(this, n, ...a); }; Object.defineProperty(process, 'resourcesPath', { value: path.join(res, 'Contents/Resources'), configurable: true });
    try {
      assert.equal(gal.start(c => got.push(c)), true); const mod = require(path.join(res, 'Contents/Resources/fake.js')), snap = o => Object.assign({ v: 1, at: Date.now(), focused: 0, run: null }, o);
      fs.writeFileSync(f('commands.json'), JSON.stringify([{ a: 'start', m: 25, at: Date.now() - 1000 }])); assert.equal(got.length, 0); gal.update(snap()); assert.deepEqual(got.map(c => c.a), ['start'], 'a press from before the app opened'); await wait(1900); assert.ok(!fs.existsSync(f('commands.json')), 'the press leaves the file'); assert.equal(read('snapshot.json').v, 1);
      const n = mod.n, r = { start: Date.now() - 60000, end: Date.now() + 60000, el: 60, paused: false, total: 120 }; gal.update(snap({ run: r })); assert.equal(mod.n, n + 1); gal.update(snap({ run: Object.assign({}, r, { el: 61, end: r.end + 40 }) })); assert.equal(mod.n, n + 1, 'a ticking timer does not redraw them');
      fs.writeFileSync(f('commands.json'), JSON.stringify([{ a: 'pause', at: Date.now() }])); await until(async () => got.length === 2, 'the press'); gal.update(snap({ at: Date.now() + 5, run: Object.assign({}, r, { paused: true }) })); await wait(1900); assert.equal(got.length, 2); assert.equal(read('snapshot.json').run.paused, true); assert.ok(!fs.existsSync(f('commands.json')));
    } finally { Mod._load = load; Object.defineProperty(process, 'resourcesPath', { value: old, configurable: true }); fs.rmSync(res, { recursive: true, force: true }); }
  });
  await test('a click on a widget opens the right page', async () => { await js(`A.go('today')`); app.emit('open-url', { preventDefault() {} }, 'longhand://open/insights'); await until(() => js(`return A.state.page==='ins'`), 'Insights'); app.emit('open-url', { preventDefault() {} }, 'https://example.com/open/plan'); await wait(200); assert.equal(await js('return A.state.page'), 'ins'); await js(`A.go('today')`); });
  await test('coming back from Google reaches the page, and only a sign-in started here counts', async () => {
    await until(() => js(`return !!(A.state.acc&&A.state.acc.at)`), 'the account'); const link = 'longhand://auth?code=forged'; app.emit('open-url', { preventDefault() {} }, link); await wait(500); assert.equal(await js('return A.state.acc.error'), '');
    await js(`localStorage.setItem('longhand-join','{}')`); app.emit('open-url', { preventDefault() {} }, link); await until(() => js('return A.state.acc.error'), 'the answer'); assert.match(await js('return A.state.acc.error'), /expired|not set up/); assert.equal(await js('return A.state.acc.at.user'), null);
  });
  await test('widgets can be added and removed', async () => {
    const wins = require('../electron/widgets.cjs').wins, desk = c => wins.desk.webContents.executeJavaScript(c), press = l => desk(`document.querySelector('[aria-label="${l}"]').click()`), cards = () => desk(`document.querySelectorAll('[data-w]').length+' cards, '+(document.querySelector('[data-skc]').style.clipPath.match(/M/g)||[]).length+' pieces of sky'`);
    const names = ['Timer', 'Focused today', 'Streak', 'Your day', 'Last 16 weeks', 'Start fast', 'Date', 'Routines'], open = async () => { await js('window.LH.wdSet({edit:true})'); await until(() => desk(`!!document.querySelector('.tray')`), 'the panel'); };
    await open(); for (const n of names) { await press('Remove ' + n); await wait(60); } await desk('window.lhWidgets.edit(false)');
    await until(async () => !wins.desk, 'widgets to turn off with none left'); assert.equal(await js('return window.LH.wd.on'), false);
    await open(); await press('Add Streak'); await wait(200); await desk('window.lhWidgets.edit(false)'); await wait(700);
    assert.match(await cards(), /^1 cards/); assert.equal(await js('return window.LH.wd.on'), true); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'widgets.json'), 'utf8')).hide, ['next', 'ring', 'day', 'year', 'add', 'date', 'rout']);
  });
  await test('it stops cleanly', async () => { const server = require('../electron/server.cjs'); await server.stop(); assert.equal(server.running(), false); assert.ok(!fs.existsSync(path.join(dir, 'api.sock'))); assert.ok(await js(`return (await fetch('/api/health')).status===503`)); });
  fs.rmSync(dir, { recursive: true, force: true }); console.log(fails ? fails + ' failed' : 'all passed'); app.exit(fails ? 1 : 0);
}).catch(e => { console.log(e); app.exit(1); });
require('../electron/main.cjs');
