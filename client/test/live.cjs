// The live timer on a phone: what the page sends to the Lock Screen, and what it does with the buttons pressed there. The phone's side is imitated by phone-preload.cjs.
const { app, BrowserWindow, protocol, net } = require('electron');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os'), assert = require('node:assert/strict'), { pathToFileURL } = require('node:url');
const WWW = path.join(__dirname, '..', 'www'), wait = ms => new Promise(r => setTimeout(r, ms));
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'longhand-live-')));
protocol.registerSchemesAsPrivileged([{ scheme: 'longhand', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
let fails = 0, win; const errors = [];
const js = c => win.webContents.executeJavaScript(`(async()=>{const A=window.LH&&window.LH.app,W=(ms=300)=>new Promise(r=>setTimeout(r,ms)),calls=m=>nativeCalls.filter(c=>c[1]===m),snap=()=>JSON.parse(calls('update').pop()[2].json),press=async(a,ago=0)=>{(window.nativeQueue=window.nativeQueue||[]).push({a,at:Date.now()-ago});nativeFire('LonghandWidgets.command',{});await W(900)},sw=()=>document.querySelector('[aria-label="Live timer"]');${c}})()`);
const test = async (name, f) => { try { await f(); console.log('ok   ' + name); } catch (e) { fails++; console.log('FAIL ' + name + '\n     ' + (e.stack || e).toString().split('\n').slice(0, 24).join('\n     ')); } };
app.whenReady().then(async () => {
  protocol.handle('longhand', q => net.fetch(pathToFileURL(path.join(WWW, new URL(q.url).pathname)).toString()));
  win = new BrowserWindow({ show: false, width: 402, height: 874, useContentSize: true, webPreferences: { preload: path.join(__dirname, 'phone-preload.cjs'), contextIsolation: false, sandbox: false, backgroundThrottling: false, offscreen: true } });
  win.webContents.on('console-message', e => { if (e.level === 'error') errors.push(e.message); }); win.webContents.setAudioMuted(true);
  win.loadURL('longhand://app/index.html'); for (let i = 0; i < 100 && !(await js('return !!(A&&A.el&&A.w)').catch(() => false)); i++) await wait(100); await wait(1200);
  await test('a session goes to the Lock Screen with what to say at its end', async () => {
    const r = await js(`A.setState({clr:true,rms:[],rts:[],dlg:null,run:null,items:[A.fresh({id:7,name:'Report',d:A.state.rday,start:600,dur:45})]}); await W(); A.start(7); await W(2600); const s=snap(); return [s.live,s.run.name,s.run.ph,A.alarms().filter(a=>a.run).length,calls('schedule').flatMap(c=>c[2].notifications.map(n=>n.title)).includes('Report')]`);
    assert.deepEqual(r, [true, 'Report', [{ m: 2700, brk: false, n: '', t: 'Report', b: 'That’s your 45m. Save it when you’re ready.' }], 1, false], 'the phone sets that alert itself, or it would ring twice');
  });
  await test('Pause, Resume, 5 more and Finish work from there, from the moment they were pressed', async () => {
    const r = await js(`await press('pause',60000); const a=snap().run; await press('pause'); await press('more'); const b=snap().run; await press('finish'); await W(1200); return [a.paused,a.el<=1,b.paused,b.total,b.ph[0].m,snap().run,A.state.run,A.state.items.filter(x=>x.act!=null).length]`);
    assert.deepEqual(r, [true, true, false, 3000, 3000, null, null, 1]);
  });
  await test('a pomodoro and a routine carry what comes next, so the phone can go on alone', async () => {
    const r = await js(`A.setState({mode:'pomodoro',page:'focus',pfor:null}); await W(); A.start(); await W(1500); const p=snap().run.ph.map(q=>[q.m,q.brk,q.t]); A.setState({run:null,fin:null,rts:[{id:'a',n:'Morning',at:420,days:[1,1,1,1,1,1,1],rem:0,h:[],on:false,steps:[{t:'Stretch',m:5},{t:'Shower',m:10}]}]}); await W(); A.runR('a'); await W(2000); return [p.length,p.slice(0,3),snap().run.ph.map(q=>[q.m,q.n,q.t])]`);
    assert.deepEqual(r, [8, [[1500, false, 'Time for a break'], [300, true, 'Break is over'], [1500, false, 'Time for a break']], [[300, 'Stretch', 'Shower'], [600, 'Shower', 'Morning']]]);
  });
  await test('a press that arrives after the page slept lands in the right round', async () => {
    const r = await js(`A.setState({run:null,fin:null,rts:[],mode:'pomodoro',page:'focus'}); await W(); A.start(); await W(1500); A.setState(q=>({run:Object.assign({},q.run,{start:q.run.start-1620})})); await press('pause'); const s=snap().run; return [s.brk,s.paused,Math.abs(s.el-121)<4,s.total,A.state.run.acc]`);
    assert.deepEqual(r, [true, true, true, 300, 1500]);
  });
  await test('with alerts off nothing is said, but the timer still shows', async () => {
    const r = await js(`const n=v=>A.setState(q=>({cfg:Object.assign({},q.cfg,{notify:v})})); n(false); await W(600); const s=snap(); n(true); await W(); return [s.live,s.run.ph[0].t===undefined]`); assert.deepEqual(r, [true, true]);
  });
  await test('clearing old alerts leaves the live timer', async () => {
    const r = await js(`nativeShown=[{id:900001},{id:3}]; nativeCalls.length=0; LH.hush(); await W(1800); return [calls('removeAllDeliveredNotifications').length,calls('removeDeliveredNotifications').map(c=>c[2].notifications.map(n=>n.id))]`); assert.deepEqual(r, [0, [[3], [3], [3]]]);
  });
  await test('Settings turns it off, and says when the phone is blocking it', async () => {
    const r = await js(`A.setState({run:null,fin:null}); A.open('set'); await W(700); const o=[sw().getAttribute('aria-checked')]; sw().click(); await W(500); o.push(sw().getAttribute('aria-checked'),snap().live); window.nativeBlocked=true; sw().click(); await W(600); o.push(sw().getAttribute('aria-checked'),/blocking/.test(sw().parentElement.innerText),calls('liveSettings').length); window.nativeBlocked=false; nativeFire('App.appStateChange',{isActive:true}); await W(500); o.push(sw().getAttribute('aria-checked'),snap().live); return o`);
    assert.deepEqual(r, ['true', 'false', false, 'false', true, 1, 'true', true]);
  });
  await test('no page errors', async () => { assert.deepEqual(errors, []); });
  console.log(fails ? fails + ' failed' : 'All live timer tests passed'); app.exit(fails ? 1 : 0);
});
