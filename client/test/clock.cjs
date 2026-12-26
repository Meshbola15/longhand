// Clock settings and daylight saving, in a time zone that changes its clocks. Run by npm test.
const { app, BrowserWindow, protocol, net } = require('electron');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os'), assert = require('node:assert/strict'), { pathToFileURL } = require('node:url');
const WWW = path.join(__dirname, '..', 'www'); app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'longhand-clock-')));
protocol.registerSchemesAsPrivileged([{ scheme: 'longhand', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const wait = ms => new Promise(r => setTimeout(r, ms)); let fails = 0, win; const errors = [];
const js = c => win.webContents.executeJavaScript(`(async()=>{const A=window.LH&&window.LH.app,W=ms=>new Promise(r=>setTimeout(r,ms)),cfg=async o=>{A.setState(s=>({cfg:Object.assign({},s.cfg,o)}),()=>A.retime());await W(150)},text=()=>document.body.innerText.replace(/\\u00a0/g,' ');${c}})()`);
const ready = async () => { for (let i = 0; i < 80; i++) { if (await js('return !!(A&&A.el&&A.w)').catch(() => false)) return; await wait(100); } throw new Error('app did not start'); };
const reload = async () => { win.webContents.reload(); await wait(600); await ready(); };
const at = (y, m, d, h, mi = 0) => js(`setSkew(0); setSkew(new Date(${y},${m - 1},${d},${h},${mi})-new Date());`);
const test = async (name, f) => { try { await f(); console.log('ok   ' + name); } catch (e) { fails++; console.log('FAIL ' + name + '\n     ' + (e.stack || e).toString().split('\n').slice(0, 6).join('\n     ')); } };
app.whenReady().then(async () => {
  protocol.handle('longhand', q => net.fetch(pathToFileURL(path.join(WWW, new URL(q.url).pathname)).toString()));
  win = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: false, sandbox: false, backgroundThrottling: false, offscreen: true } });
  win.webContents.on('console-message', e => { if (e.level === 'error') errors.push(e.message); }); win.webContents.setAudioMuted(true); win.loadURL('longhand://app/index.html'); await wait(800); await ready(); win.webContents.debugger.attach('1.3'); await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  assert.equal(await js('return Intl.DateTimeFormat().resolvedOptions().timeZone'), 'Europe/Berlin');
  await test('12 and 24-hour time everywhere', async () => {
    await at(2027, 6, 14, 10); await reload(); await js(`A.addText('Report today at 14:00 for 90m')`); await wait(300);
    const T = {}; for (const c of ['24', '12']) T[c] = await js(`await cfg({clock:'${c}'}); const o={}; for (const p of ['today','plan','tasks','ins']) { A.go(p,{z:0}); await W(250); o[p]=text(); } A.go('plan',{z:1}); await W(250); o.week=text(); A.go('today'); return o`);
    assert.match(T[24].today, /14:00 to 15:30/); assert.match(T[12].today, /2:00 to 3:30 PM/); assert.match(T[24].plan, /\b13:00\b/); assert.match(T[12].plan, /\b1 PM\b/); assert.match(T[12].week, /\b1 PM\b/); assert.match(T[12].tasks, /2:00 PM/);
    for (const p in T[12]) assert.doesNotMatch(T[12][p], /\b(1[3-9]|2[0-3]):\d\d\b/, p);
  });
  await test('typed times: am, pm and 24-hour', async () => {
    const r = await js(`return ['Call at 8:30 pm','Call 8:30pm','Call 8 p.m.','Call 20:30','Call at 9am','Call at 12 am'].map(t=>{const p=A.parse(t+' tomorrow');return [p.name,p.start]})`);
    assert.deepEqual(r.slice(0, 5), [['Call', 1230], ['Call', 1230], ['Call', 1200], ['Call', 1230], ['Call', 540]]); assert.equal(r[5][0], 'Call');
  });
  await test('the start time can be typed on the clock, in either form', async () => {
    const r = await js(`await cfg({clock:'12'}); const key=k=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true})), open=async q=>{document.querySelector(q+' .vbt[aria-label^="Time"]').click(); await W(400);}, put=async(q,v)=>{await open(q); [...v].forEach(key); key('Enter'); await W(200);}; const x=A.state.items[0], out=[]; A.look(x.id); await W(300); out.push(document.querySelector('.isp .vbt[aria-label^="Time"]').textContent.replace(/\\u00a0/g,' '));
      for (const v of ['415p','1730','300p','z']) { await put('.isp',v); out.push(A.state.items[0].start); }
      A.setState({ins:null}); A.form('task',null,{d:A.state.rday+1,name:'Typed'}); await W(300); await put('.frm','545p'); A.saveForm(); await W(200); out.push(A.state.items.find(q=>q.name==='Typed').start); return out`);
    assert.match(r[0], /^2:00 to 3:30 PM/); assert.deepEqual(r.slice(1), [975, 1050, 900, 900, 1065]);
  });
  await test('12:30 typed into a morning time is lunch, and Esc changes nothing', async () => {
    const r = await js(`const key=k=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true})), open=async q=>{document.querySelector(q+' .vbt[aria-label^="Time"]').click(); await W(400);}, put=async(q,v)=>{await open(q); [...v].forEach(key); key('Enter'); await W(200);}; A.setState({items:[A.fresh({id:5,name:'Lunch',d:A.state.rday,start:540}),A.fresh({id:6,name:'Other',d:A.state.rday,start:700})]}); await W(100); A.look(5); await W(300); await put('.isp','1230'); const a=A.state.items[0].start; await open('.isp'); [...'400p'].forEach(key); key('Escape'); await W(300); const o=[a,A.state.items.map(x=>x.start),A.state.ck,A.state.ins]; A.look(6); await W(300); o.push(document.querySelector('.isp .vbt[aria-label^="Time"]').textContent.replace(/\\u00a0/g,' ').startsWith('11:40')); A.setState({ins:null}); await W(100); return o`);
    assert.deepEqual(r, [750, [750, 700], null, 5, true]);
  });
  await test('a day the clock steps back into keeps its notes', async () => { await js(`A.setState({items:[],run:null})`); await at(2027, 6, 14, 0, 30); await reload(); const r = await js(`A.setState({jr:'line',mood:2}); await W(100); const d=A.state.rday; await cfg({dst:false}); setSkew(+localStorage.skew+45*60000); A.tick2(); await W(150); const o=[A.state.jr,A.state.mood,A.state.rday-d]; await cfg({dst:true}); return o`); assert.deepEqual(r, ['line', 2, 0]); });
  for (const [name, y, m, d] of [['forward', 2027, 3, 28], ['back', 2027, 10, 31]]) await test('a session keeps its length when the clocks go ' + name, async () => {
    await js(`A.setState({run:null,items:[]})`); await at(y, m, d, 1, 30); await reload(); await js(`A.addText('Night work today at 9:00 for 120m')`); await wait(200); await js(`A.start(A.state.items[0].id)`); await wait(1700);
    const a = await js(`return {run:!!A.state.run, end:A.alarms()[0].at, now:Date.now()}`); assert.ok(a.run); assert.ok(Math.abs(a.end - a.now - 7200e3) < 5000, 'alarm in ' + (a.end - a.now) / 60000);
    await js(`setSkew(+localStorage.skew+60*60000); A.tick2()`); await wait(200); const b = await js(`return {el:A.elap(A.state), end:A.alarms()[0].at, h:new Date().getHours()}`);
    assert.equal(b.h, name === 'forward' ? 3 : 2); assert.ok(Math.abs(b.el - 3600) < 8, 'elapsed ' + b.el); assert.ok(Math.abs(b.end - a.end) < 1500);
    await js(`setSkew(+localStorage.skew+30*60000)`); await reload(); const c = await js(`return {run:!!A.state.run, el:A.elap(A.state)}`); assert.ok(c.run); assert.ok(Math.abs(c.el - 5400) < 10, 'after restart ' + c.el);
  });
  await test('reminders ring at the planned time after a change', async () => {
    await js(`A.setState({run:null,items:[]})`); await at(2027, 3, 27, 12); await reload(); const r = await js(`A.addText('Sunday run tomorrow at 9:00 for 30m'); await W(200); const d=new Date(A.alarms()[0].at); return [d.getDate(),d.getHours(),d.getMinutes()]`); assert.deepEqual(r, [28, 8, 55]);
  });
  await test('daylight saving can be turned off', async () => {
    await js(`A.setState({items:[]})`); await at(2027, 6, 14, 10); await reload(); const r = await js(`await cfg({dst:true}); const a=A.state.now; await cfg({dst:false}); const b=A.state.now; A.addText('Later tomorrow at 9:00 for 30m'); await W(200); const d=new Date(A.alarms()[0].at), o=[Math.round((a-b)/60), d.getHours(), d.getMinutes()]; A.open('set'); await W(200); o.push(/Berlin\\. Staying on standard time/.test(text())); await cfg({dst:true}); await W(100); o.push(/Berlin\\. Clocks go back on 31 October/.test(text())); A.setState({dlg:null}); return o`);
    assert.deepEqual(r, [60, 9, 55, true, true]);
  });
  await test('no page errors', async () => { assert.deepEqual(errors, []); });
  console.log(fails ? fails + ' failed' : 'All clock tests passed'); app.exit(fails ? 1 : 0);
});
