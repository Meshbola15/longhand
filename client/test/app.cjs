// Drives the real page in a hidden window: npm test
const { app, BrowserWindow, protocol, net } = require('electron');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os'), assert = require('node:assert/strict'), { pathToFileURL } = require('node:url');
const WWW = path.join(__dirname, '..', 'www'), SHOTS = process.env.SHOTS;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'longhand-test-')));
protocol.registerSchemesAsPrivileged([{ scheme: 'longhand', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const wait = ms => new Promise(r => setTimeout(r, ms));
let fails = 0, win; const errors = [];
const js = c => win.webContents.executeJavaScript(`(async()=>{const A=window.LH&&window.LH.app;${c}})()`);
const until = async (c, what) => { for (let i = 0; i < 80; i++) { if (await js('return !!(' + c + ')').catch(() => false)) return; await wait(100); } throw new Error('Timed out: ' + (what || c)); };
const ready = () => until('A && A.el && A.w', 'app start');
const reload = async () => { win.webContents.reload(); await wait(600); await ready(); };
const shot = async (n, w, h) => { if (!SHOTS) return; if (w) { win.setContentSize(w, h); } await wait(1700); fs.writeFileSync(path.join(SHOTS, n + '.png'), (await win.webContents.capturePage()).toPNG()); };
const at = async (h, m = 0, day = 0) => { await js(`setSkew(0); const n=new Date(), t=new Date(n.getFullYear(),n.getMonth(),n.getDate()+${day},${h},${m}); setSkew(t-n);`); };
const test = async (name, f) => { try { await f(); console.log('ok   ' + name); } catch (e) { fails++; console.log('FAIL ' + name + '\n     ' + (e.stack || e).toString().split('\n').slice(0, 24).join('\n     ')); } };
app.whenReady().then(async () => {
  protocol.handle('longhand', q => net.fetch(pathToFileURL(path.join(WWW, new URL(q.url).pathname)).toString()));
  win = new BrowserWindow({ show: false, width: 1440, height: 900, useContentSize: true, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: false, sandbox: false, backgroundThrottling: false, offscreen: true } });
  win.webContents.on('console-message', e => { if (e.level === 'error') errors.push(e.message); });
  win.webContents.setAudioMuted(true); win.loadURL('longhand://app/index.html'); await wait(800); await ready(); await at(10); await reload();
  await test('first launch is empty and shows the real date', async () => {
    const r = await js(`return {n:A.state.items.length, t:A.el.querySelector('.dt').textContent, want:new Date().toLocaleDateString('en-GB',{weekday:'long'})+', '+new Date().getDate()+' '+new Date().toLocaleDateString('en-GB',{month:'long'}), now:A.state.now}`);
    assert.equal(r.n, 0); assert.equal(r.t, r.want); assert.ok(Math.abs(r.now - 36000) < 30, 'clock ' + r.now); await shot('mac-empty');
  });
  await test('typing a task plans it on the right day', async () => {
    const r = await js(`A.addText('Write report tomorrow at 14:00 for 1h'); A.addText('Call Ana friday 11:00'); await new Promise(r=>setTimeout(r,300)); const d=x=>new Date((x.d-4)*864e5); const L=A.state.items, t=new Date(); return {a:[L[0].name,L[0].start,L[0].dur,d(L[0]).getUTCDate()], tm:new Date(t.getFullYear(),t.getMonth(),t.getDate()+1).getDate(), f:[L[1].name,d(L[1]).getUTCDay(),L[1].start]}`);
    assert.deepEqual(r.a, ['Write report', 840, 60, r.tm]); assert.deepEqual(r.f, ['Call Ana', 5, 660]);
  });
  await test('words like "money" or "month" are not weekdays', async () => { assert.equal(await js(`return A.parse('Sort month money').name`), 'Sort month money'); });
  await test('a session keeps running through a restart', async () => {
    await js(`A.addText('Deep work today at 10:30 for 50m')`); await wait(300);
    await js(`A.start(A.state.items.find(x=>x.name==='Deep work').id)`); await until('A.state.run', 'run'); await at(10, 20); await reload();
    const r = await js(`return {run:!!A.state.run, el:A.elap(A.state), al:A.alarms()}`);
    assert.ok(r.run); assert.ok(Math.abs(r.el - 1200) < 60, 'elapsed ' + r.el); assert.equal(r.al[0].title, 'Deep work');
  });
  await test('finishing saves the real time', async () => {
    await js(`A.go('focus')`); await wait(500); await shot('mac-focus'); await js(`A.finish()`); await wait(900); await js(`A.finDone()`); await until('!A.state.run');
    const m = await js(`return A.state.items.find(x=>x.name==='Deep work').act`); assert.ok(m >= 19 && m <= 21, 'saved ' + m);
  });
  await test('insights come from your own sessions', async () => { const r = await js(`const s=A.share(7); return {ten:s[10], sum:s.reduce((a,b)=>a+b,0), st:A.streak()}`); assert.ok(r.ten > 90); assert.ok(Math.abs(r.sum - 100) < .01); assert.equal(r.st, 1); });
  await test('pomodoro counts every round, even after sleep', async () => {
    await js(`A.setState({mode:'pomodoro',page:'focus'})`); await wait(200); await js(`A.start()`); await until('A.state.run'); await at(11, 0);
    await wait(4500); const r = await js(`return {acc:A.state.run.acc, brk:!!A.state.run.brk, el:A.elap(A.state)}`);
    assert.equal(r.acc, 1500); assert.equal(r.brk, false); assert.ok(r.el > 500 && r.el < 700, 'elapsed ' + r.el);
    await js(`A.finish()`); await wait(900); await js(`A.finDone()`); await until('!A.state.run'); const m = await js(`return A.state.items.find(x=>x.name==='Pomodoro').act`); assert.ok(m >= 34 && m <= 36, 'saved ' + m);
  });
  await test('repeating sessions come back, once', async () => {
    const r = await js(`const T=A.state.rday; A.setState(s=>({items:s.items.concat(A.fresh({id:77,name:'Stretch',d:T,start:900,dur:15,rep:1}))})); await new Promise(r=>setTimeout(r,200)); A.toggle(77); await new Promise(r=>setTimeout(r,200)); const a=A.state.items.filter(x=>x.name==='Stretch').map(x=>[x.d-T,x.act]); A.toggle(77); await new Promise(r=>setTimeout(r,200)); return {a, b:A.state.items.filter(x=>x.name==='Stretch').length}`);
    assert.deepEqual(r.a, [[0, 15], [1, null]]); assert.equal(r.b, 1);
  });
  await test('a new day rolls over while open', async () => {
    const d0 = await js(`A.setState({rts:[{id:'a',n:'Read',at:540,days:[1,1,1,1,1,1,1],rem:3,steps:[{t:'Read',m:5}],h:Array(800).fill(null),on:true}]}); return A.state.rday`); await at(9, 0, 1); await js(`A.tick2()`); await wait(300);
    const r = await js(`return {d:A.state.rday, pd:A.state.pd, r:A.state.rts[0], t:A.el.querySelector('.dt').textContent, w:new Date().getDate()}`);
    assert.equal(r.d, d0 + 1); assert.equal(r.pd, d0 + 1); assert.deepEqual(r.r.h.slice(-2), [null, 1]); assert.equal(r.r.h.length, 800); assert.equal(r.r.on, false); await js(`A.setState({rts:[]})`); assert.ok(r.t.includes(' ' + r.w + ' '));
  });
  await test('reminders respect their lead time and Off', async () => {
    const r = await js(`const T=A.state.rday; A.setState({items:[A.fresh({id:1,name:'A',d:T,start:660,rem:1}),A.fresh({id:2,name:'B',d:T,start:720,rem:3})]}); await new Promise(r=>setTimeout(r,200)); return A.alarms().map(a=>[a.title,new Date(a.at).getHours()*60+new Date(a.at).getMinutes()])`); assert.deepEqual(r, [['A', 655]]);
  });
  await test('stopping a coasting dial, then starting, clears the drag', async () => {
    const r = await js(`const w=n=>new Promise(r=>setTimeout(r,n)); A.setState({run:null,items:[A.fresh({id:3,name:'S',d:A.state.rday,start:900})]}); A.go('today'); await w(300); A.w.grab=true; A.spinTo(300); A.skDown({button:0,clientX:300,clientY:400,target:A.el,currentTarget:A.$('.hero')}); A.skUp({}); await w(200); const o=[A.scv,A.w.grab,A.state.scrub]; A.spinTo(200); A.start(3); await w(1500); o.push(A.scv,!!A.state.run,A.state.scrub); A.setState({run:null}); A.go('today'); await w(200); return o`); assert.deepEqual(r, [null, false, 300, null, true, null]);
  });
  await test('a task needs no project, and projects can all go', async () => {
    const r = await js(`const w=()=>new Promise(r=>setTimeout(r,250)), prj=A.state.prj, items=A.state.items; A.setState({items:[],page:'tasks',tt:'today'}); await w(); A.form('task',null,{d:A.state.rday+1,start:'15:00'}); await w(); const F=A.state.fm; A.setState(s=>({fm:Object.assign({},s.fm,{v:Object.assign({},s.fm.v,{name:'Loose'})})})); await w(); A.saveForm(); await w(); A.addText('Quick one'); await w(); const out=[F.v.proj, A.state.items.map(x=>x.proj)]; A.upd(A.state.items[0].id,{proj:0}); await w(); A.form('project',0); await w(); A.delForm(); await w(); out.push(A.state.prj.length, A.state.items.map(x=>x.proj)); for (const p of ['today','plan','focus','tasks','ins']) { A.go(p); await w(); A.look(A.state.items[0].id); await w(); } A.go('tasks',{tv:1}); await w(); A.go('today',{tv:0}); A.setState({prj,items,ins:null}); await w(); return out`);
    assert.deepEqual(r, [-1, [-1, -1], 0, [-1, -1]]);
  });
  await test('alarms ring, snooze and stop', async () => {
    const now = await js(`return A.state.now`), m = Math.floor(now / 60) + 20; const base = await js(`A.setState({run:null,items:[A.fresh({id:9,name:'Wake',d:A.state.rday,start:${m},al:10,rem:3})]}); await new Promise(r=>setTimeout(r,200)); return {ring:A.state.ring, a:A.alarms()}`);
    assert.equal(base.ring, null); assert.equal(base.a.length, 1); assert.equal(base.a[0].ring, true);
    const at2 = t => js(`setSkew(0); setSkew(${t}-Date.now())`); await at2(base.a[0].at + 500); await until('A.state.ring', 'the alarm'); assert.ok(await js(`return !!document.querySelector('.rng') && !!A.snd.ai`));
    await js(`A.answer('snooze')`); await wait(300); const z = await js(`return {ring:A.state.ring, d:A.alarms()[0].at-Date.now()}`); assert.equal(z.ring, null); assert.ok(Math.abs(z.d - 3e5) < 3000, 'snooze ' + z.d);
    await at2(base.a[0].at + 302000); await until('A.state.ring', 'the snoozed alarm'); await js(`document.querySelector('.rgb .pr:last-child').click()`); await wait(1500); assert.equal(await js(`return A.state.ring || A.alarms().length || 0`), 0); await reload(); await wait(1500); assert.equal(await js(`return A.state.ring`), null);
  });
  await test('every alarm song loads and plays, and beeps stand in for a missing one', async () => {
    const r = await js(`const W=n=>new Promise(r=>setTimeout(r,n)), S=A.snd, out={}; for (const k of ['daybreak','marimba','waltz','window','still','rise']) { const d=await S.play(k,0.01,1); out[k]=[d>20&&d<30, !!S.pl.s]; } S.hush(); await W(100); const quiet=S.pl; S.alarm(true,'marimba'); await W(900); const loop=[!!S.ai,!!(S.pl&&S.pl.s&&S.pl.s.loop)]; S.alarm(false); const off=[S.ai,S.pl]; let n=0; const b=S.beeps; S.beeps=()=>{n++}; S.alarm(true,'nope'); await W(1900); const beeps=n; S.alarm(false); await W(1700); S.beeps=b; return {out,quiet,loop,off,beeps,after:n}`);
    assert.deepEqual(r.out, Object.fromEntries(['daybreak', 'marimba', 'waltz', 'window', 'still', 'rise'].map(k => [k, [true, true]]))); assert.equal(r.quiet, null); assert.deepEqual(r.loop, [true, true]); assert.deepEqual(r.off, [0, null]); assert.equal(r.beeps, 2); assert.equal(r.after, 2);
    for (const k of Object.keys(r.out)) for (const f of ['src/alarm-' + k + '.caf', 'android/app/src/main/res/raw/alarm_' + k + '.m4a']) assert.ok(fs.existsSync(path.join(__dirname, '..', f)), f + ' is missing');
  });
  await test('an alarm song is chosen and tried in Settings', async () => {
    const r = await js(`const W=n=>new Promise(r=>setTimeout(r,n)), b=()=>document.querySelector('.stgs .sgb .ic'); A.setState({ring:null}); A.open('set'); await W(400); const x=document.querySelector('.stgs .sgb select'); x.value='waltz'; x.dispatchEvent(new Event('change',{bubbles:true})); await W(700); const a=[A.state.cfg.song,A.state.tr,b().getAttribute('aria-label')]; b().click(); await W(200); const c=[A.state.tr,A.snd.pl]; b().click(); await W(600); const d=A.state.tr; A.shut(); await W(200); const e=[A.state.tr,A.snd.pl]; A.setState(q=>({cfg:Object.assign({},q.cfg,{song:'gone'})})); await W(100); const f=A.song(); A.setState(q=>({cfg:Object.assign({},q.cfg,{song:'daybreak'})})); return {a,c,d,e,f}`);
    assert.deepEqual(r, { a: ['waltz', 'waltz', 'Stop the song'], c: [null, null], d: 'waltz', e: [null, null], f: 'daybreak' });
  });
  await test('the alarm dial follows a drag, and redraws itself when the theme changes', async () => {
    const r = await js(`const W=n=>new Promise(r=>setTimeout(r,n)), was=A.state.theme; A.setState({ring:null}); A.form('alarm'); await W(900); const d=A.ckf, e=d.el, b=e.getBoundingClientRect(), k=b.width/336, at=m=>{const a=m/720*2*Math.PI; return {bubbles:true,pointerId:1,button:0,clientX:b.left+b.width/2+Math.sin(a)*146*k,clientY:b.top+b.height/2-Math.cos(a)*146*k}}, cap=e.setPointerCapture; e.setPointerCapture=()=>{}; const a0=d.a%720; e.dispatchEvent(new PointerEvent('pointerdown',at(a0))); for(let i=1;i<=12;i++){ e.dispatchEvent(new PointerEvent('pointermove',at(a0+i*10))); await W(16); } await W(150); const held=e.classList.contains('hold'); e.dispatchEvent(new PointerEvent('pointerup',at(a0+120))); await W(700); const out=[d.a%720-a0, held, e.classList.contains('hold'), Math.abs(d.p.a-d.a)<1]; e.setPointerCapture=cap; const t2=was==='light'?'dark':'light'; A.setTheme(t2); await W(900); out.push(d.th===t2); A.setTheme(was); await W(500); A.setState({dlg:null}); return out`);
    assert.deepEqual(r, [120, true, false, true, true]);
  });
  await test('a missed alarm shows, one set in the past stays quiet', async () => {
    const t = await js(`const m=Math.floor(A.state.now/60); A.setState({items:[A.fresh({id:10,name:'Past',d:A.state.rday,start:m+3,al:15,rem:3}),A.fresh({id:11,name:'Soon',d:A.state.rday,start:m+30,al:0,rem:3})]}); await new Promise(r=>setTimeout(r,1800)); return {ring:A.state.ring, at:A.alarms()[0].at}`); assert.equal(t.ring, null);
    await js(`setSkew(0); setSkew(${t.at}+20*60000-Date.now())`); await reload(); await until('A.state.ring', 'missed alarm'); const r = await js(`return [A.state.ring.id, A.state.ring.late, !!A.snd.ai]`); assert.deepEqual(r, [11, true, false]); await js(`A.answer('start')`); await until('A.state.run', 'session'); await js(`A.setState({run:null})`); await wait(200);
    await js(`setSkew(0); const n=new Date(); setSkew(new Date(n.getFullYear(),n.getMonth(),n.getDate()+1,9)-n); A.setState({page:'today',sel:null,items:[A.fresh({id:1,name:'A',d:A.state.rday,start:660,rem:1}),A.fresh({id:2,name:'B',d:A.state.rday,start:720,rem:3})]})`); await wait(300);
  });
  await test('a new alarm is heard over an unanswered one', async () => {
    const m = await js(`const m=Math.floor(A.state.now/60)+5; A.setState({page:'today',dlg:null,items:[A.fresh({id:21,name:'First',d:A.state.rday,start:m,al:0,rem:3}),A.fresh({id:22,name:'Second',d:A.state.rday,start:m+30,al:0,rem:3})]}); await new Promise(r=>setTimeout(r,200)); return A.alarms().map(a=>a.at)`); const at2 = t => js(`setSkew(0); setSkew(${t}-Date.now())`);
    await at2(m[0] + 500); await until('A.state.ring', 'first'); await js(`A.snd.alarm(false)`); await at2(m[1] + 500); await until('A.state.ring&&A.state.ring.id===22', 'second'); assert.ok(await js(`return !!A.snd.ai`)); await js(`A.answer('stop')`); await until('A.state.ring&&A.state.ring.id===21', 'first again'); assert.equal(await js(`return !!A.snd.ai`), false); await js(`A.answer('stop')`); await wait(1500); assert.equal(await js(`return A.state.ring`), null);
  });
  await test('an alarm picks a time that can still ring, and Undo after a new project is safe', async () => {
    const r = await js(`const w=()=>new Promise(r=>setTimeout(r,300)); A.onVis(); A.setState({items:[]}); A.go('tasks'); await w(); A.form('task'); await w(); const l=[...document.querySelectorAll('.frm .fl2')].find(x=>x.textContent.startsWith('Alarm')).querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(l,'60'); l.dispatchEvent(new Event('change',{bubbles:true})); await w(); A.setState(s=>({fm:Object.assign({},s.fm,{v:Object.assign({},s.fm.v,{name:'Later'})})})); await w(); A.saveForm(); await w(); const n=A.alarms().filter(a=>a.ring).length; A.form('project'); await w(); A.setState(s=>({fm:Object.assign({},s.fm,{v:Object.assign({},s.fm.v,{name:'New one'})})})); await w(); A.saveForm(); await w(); const c=A.state.prj.length; [...document.querySelectorAll('.toast button')].pop().click(); await w(); const o=[n, c-A.state.prj.length, !!document.querySelector('.pg')]; A.setState({page:'today',pf:null,items:[A.fresh({id:1,name:'A',d:A.state.rday,start:660,rem:1}),A.fresh({id:2,name:'B',d:A.state.rday,start:720,rem:3})]}); await w(); return o`); assert.deepEqual(r, [1, 1, true]);
  });
  const RT = (o = '') => `Object.assign({id:'a',n:'Walk',at:540,days:[1,1,1,1,1,1,1],rem:3,steps:[{t:'Shoes',m:1},{t:'Out',m:2}],h:Array(800).fill(null),on:false},{${o}})`;
  await test('routines saved by the old version keep their name and ticks', async () => {
    const old = await js(`const d=JSON.parse(localStorage.getItem('longhand-data')); d.rts=[{n:'Stretch',w:[0,1,1,0,1,1],on:true}]; delete d.rms; delete d.rsz; A.live=false; localStorage.setItem('longhand-data',JSON.stringify(d)); return d.items.length`); await reload();
    const r = await js(`const q=A.state.rts[0]; A.go('rout'); await new Promise(r=>setTimeout(r,300)); return {n:q.n,on:q.on,h:q.h.slice(-6),len:q.h.length,items:A.state.items.length,rms:A.state.rms,txt:document.querySelector('.rtl').textContent}`);
    assert.equal(r.n, 'Stretch'); assert.equal(r.on, true); assert.deepEqual(r.h, [null, 1, 1, null, 1, 1]); assert.equal(r.len, 800); assert.equal(r.items, old); assert.deepEqual(r.rms, []); assert.ok(r.txt.includes('Stretch'));
  });
  await test('days away count as missed, but only planned ones', async () => {
    const r = await js(`const T=A.state.rday; A.setState({rts:[${RT("on:true")},${RT("id:'b',days:[0,0,0,0,0,0,0].map((v,i)=>i===(T+1)%7?1:0)")}],rms:[{id:'x',n:'Once',at:600,d:T,rep:0,on:true},{id:'y',n:'Daily',at:600,d:T,rep:1,on:true,dn:true}]}); await new Promise(r=>setTimeout(r,200)); const o=A.rolled(Object.assign({},A.state,{rday:T-3})); return [o.rts[0].h.slice(-3),o.rts[1].h.slice(-3),o.rts[0].on,o.rms.map(q=>[q.n,q.dn])]`);
    assert.deepEqual(r[0], [1, 0, 0]); assert.equal(r[1].filter(v => v === 0).length <= 1, true); assert.equal(r[2], false); assert.deepEqual(r[3].map(q => [q[0], !!q[1]]), [['Once', false], ['Daily', false]]);
  });
  await test('a routine runs step by step, through sleep, and is ticked once', async () => {
    await js(`A.setState({run:null,fin:null,rts:[${RT()}],rms:[],rq:[],items:[]}); await new Promise(r=>setTimeout(r,200)); A.runR('a')`); await until('A.state.run', 'routine'); const al = await js(`return A.alarms().map(a=>a.title)`); assert.deepEqual(al.slice(0, 2), ['Out', 'Walk']);
    await js(`A.stepR()`); await wait(200); assert.equal(await js(`return A.state.run.i`), 1); await js(`A.setState(q=>({run:Object.assign({},q.run,{i:0,acc:0,start:q.now-3600,total:60})}))`); await wait(100); await js(`A.beat()`); await wait(200); await js(`A.beat()`); await until('A.state.fin', 'finish');
    assert.equal(await js(`return A.state.fin.m`), 3); await reload(); await until('A.state.run', 'still there'); await js(`A.finish()`); await until('A.state.fin'); await wait(600); await js(`A.finDone()`); await until("A.state.page==='rout' && A.state.rts[0].on", 'the tick'); assert.equal(await js(`return !!A.state.run`), false); assert.equal(await js(`return A.state.items.length`), 0);
  });
  await test('a reminder arrives, snoozes, and is done', async () => {
    await js(`const m=Math.floor(A.state.now/60); A.setState({page:'today',rts:[],items:[],rq:[],rsz:{},rms:[{id:'m',n:'Post',at:m+2,d:A.state.rday,rep:0,on:true}]}); await new Promise(r=>setTimeout(r,200)); A.rl=A.state.now/60`); const a = await js(`return A.alarms().map(a=>[a.title,a.soft,a.at])`); assert.equal(a.length, 1); assert.deepEqual(a[0].slice(0, 2), ['Post', true]);
    await js(`setSkew(0); setSkew(${a[0][2]}+1000-Date.now()); A.tick2()`); await until("document.querySelector('.rmb')", 'the banner'); await js(`[...document.querySelectorAll('.rmb .bts button')][1].click()`); await until("!document.querySelector('.rmb')", 'the banner to leave'); const z = await js(`return A.alarms().map(a=>Math.round((a.at-Date.now())/60000))`); assert.equal(z.length, 1); assert.ok(z[0] === 10 || z[0] === 9);
    await js(`setSkew(0); setSkew(${a[0][2]}+11*60000-Date.now())`); await reload(); await js(`A.tick2()`); await until("document.querySelector('.rmb')", 'the banner again'); await js(`document.querySelector('.rmb .bts .pr').click()`); await until('!A.state.rq.length', 'done'); assert.equal(await js(`return A.alarms().length`), 0);
  });
  await test('reminders wait while you focus, and drop out once dealt with', async () => {
    const r = await js(`const w=n=>new Promise(r=>setTimeout(r,n||250)), m=Math.floor(A.state.now/60); A.setState({rms:[],rq:[],rts:[${RT("n:'Next',rem:0")}].map(q=>Object.assign(q,{at:m+1})),items:[A.fresh({id:31,name:'Focus',d:A.state.rday,start:m,rem:3})]}); await w(); A.start(31); await w(1500); A.rl=m; A.setState(q=>({now:q.now+90}),()=>A.remind()); await w(); const o=[A.state.rq.map(x=>x.n),!!document.querySelector('.rmb')]; A.setState(q=>({rts:q.rts.map(x=>Object.assign({},x,{on:true}))})); await w(); A.remind(); await w(); o.push(A.state.rq.length); A.setState({run:null,items:[],rts:[],rq:[]}); await w(); return o`); assert.deepEqual(r, [['Next'], false, 0]);
  });
  await test('the routine form saves days, steps and time, and the map fixes a past day', async () => {
    const r = await js(`const w=n=>new Promise(r=>setTimeout(r,n||250)); A.setState({rts:[]}); A.go('rout',{rmv:false,rs:null}); await w(); A.form('routine'); await w(); const set=(k,v)=>A.setState(s=>({fm:Object.assign({},s.fm,{v:Object.assign({},s.fm.v,{[k]:v})})})); set('name','Water'); set('start','18:30'); set('steps',[{t:'Fill it',m:'3'},{t:'',m:5}]); await w(); A.saveForm(); await w(); const q=A.state.rts[0], o=[q.n,q.at,q.steps,q.days.length]; A.setMap(true); await w(900); document.querySelectorAll('.mpd').forEach(b=>b.offsetWidth); o.push(document.querySelectorAll('.mpd').length); A.setH(q.id,1); await w(); o.push(A.state.rts[0].h[799]); A.mapGo(-1); await w(); o.push(document.querySelector('.mph .h2').textContent); A.setMap(false); A.setState({rts:[]}); await w(); return [o,new Date(new Date().getFullYear(),new Date().getMonth()+1,0).getDate(),new Date(new Date().getFullYear(),new Date().getMonth()-1,1).toLocaleDateString('en-GB',{month:'long',year:'numeric'})]`);
    assert.deepEqual(r[0], ['Water', 1110, [{ t: 'Fill it', m: 3 }], 7, r[1], 1, r[2]]);
  });
  await test('reduced animation is a setting, and is remembered', async () => {
    await js(`A.setCalm(true)`); await wait(200); assert.ok(await js(`return document.querySelector('.lh').classList.contains('calm')&&A.w.fast&&A.sp.still`)); await reload(); assert.ok(await js(`return A.still()&&A.w.fast`)); await js(`A.go('ins')`); await wait(900); await js(`A.go('today')`); await wait(900); assert.equal(await js(`return A.w.fda`), 1); await js(`A.setCalm(false)`); await wait(200); assert.equal(await js(`return A.still()`), false);
    await js(`A.setState({page:'today',items:[A.fresh({id:1,name:'A',d:A.state.rday,start:660,rem:1}),A.fresh({id:2,name:'B',d:A.state.rday,start:720,rem:3})]})`); await wait(200);
  });
  // The controls people press every day
  // A hidden window has no focus, so leaving a field would go unnoticed
  win.webContents.debugger.attach('1.3'); await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  const W = `const w=n=>new Promise(r=>setTimeout(r,n||250)), q=s=>document.querySelector(s), btn=l=>[...document.querySelectorAll('button')].find(b=>b.offsetParent&&(b.getAttribute('aria-label')===l||b.textContent.trim()===l)), type=async(e,v)=>{e.focus(); await w(60); const p=e.tagName==='SELECT'?HTMLSelectElement:HTMLInputElement; Object.getOwnPropertyDescriptor(p.prototype,'value').set.call(e,v); e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true})); await w(60);}, cfg=()=>A.state.cfg, T=()=>A.state.rday, key=(k,o)=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',Object.assign({key:k,bubbles:true,cancelable:true},o))), opt=async(l,v)=>{const e=[...document.querySelectorAll('.fmm .fl2,.isp .fl2')].find(x=>x.offsetParent&&x.textContent.startsWith(l)).querySelector('select'); await type(e,v); await w();};`;
  await test('the pomodoro is set on the Focus page, on the clock, by typing and with the ruler', async () => {
    const r = await js(`${W} A.setState({run:null,fin:null,dlg:null,ins:null,items:[],rts:[],rms:[]}); A.go('focus'); await w(); btn('Pomodoro').click(); await w(); const o=[], open=async()=>{q('.mdt').click(); await w();}; await open(); o.push(q('.ckm .h2').textContent); key('ArrowRight'); key('ArrowRight'); key('Enter'); await w(); o.push(cfg().pomo,A.state.ck); await open(); key('7'); key('0'); key('Enter'); await w(); o.push(cfg().pomo); await open(); key('9'); key('9'); key('9'); key('Enter'); await w(); o.push(cfg().pomo); await open(); key('ArrowLeft'); key('Escape'); await w(); o.push(cfg().pomo,A.state.page); document.querySelectorAll('.pmt button')[1].click(); await w(); q('.tpe').focus(); key('ArrowRight'); await w(); o.push(cfg().brk); A.setState({cfg:Object.assign({},cfg(),{pomo:50,brk:10,lbrk:30})}); await w(); btn('Start').click(); await w(700); o.push(A.state.run.total); A.more(5); await w(); o.push(A.state.run.total); q('.fen').click(); await w(); key('ArrowLeft'); key('Enter'); await w(); o.push(A.state.run.total); return o`);
    assert.deepEqual(r, ['Focus length', 27, null, 70, 180, 180, 'focus', 10, 3000, 3300, 3000]);
  });
  await test('the fourth break is the long one, in the timer and in the notifications', async () => {
    const r = await js(`${W} const g=k=>A.alarms().slice(0,k).map(a=>a.at), d=a=>a.slice(1).map((x,i)=>Math.round((x-a[i])/60000)); A.setState({round:4}); await w(); const a=d(g(4)); A.phase(); await w(); const o=[a,A.state.run.brk,A.state.run.total/60]; A.phase(); await w(); o.push(A.state.round,A.state.run.total/60); return o`);
    assert.deepEqual(r, [[30, 50, 10], true, 30, 1, 50]);
  });
  await test('a timer can be dropped without a trace, and brought back', async () => {
    const r = await js(`${W} A.setState({run:null,fin:null,mode:'session',sel:null,items:[A.fresh({id:41,name:'One',d:T(),start:900,dur:60,rem:3}),A.fresh({id:42,name:'Two',d:T(),start:Math.ceil(A.state.now/900)*15,dur:30,rem:3})]}); await w(); const see=()=>A.state.items.map(x=>[x.id,x.start,x.dur,x.act]), before=JSON.stringify(see()); A.go('focus'); await w(); A.start(41); await w(700); const moved=A.state.toast&&A.state.toast.t; A.more(5); await w(); const during=JSON.stringify(see())!==before; A.finish(); await w(900); btn('Don’t save').click(); await w(); const o=[/^Two moved to /.test(moved),during,JSON.stringify(see())===before,A.state.run,A.state.page]; A.undo(); await w(); o.push(!!A.state.run,A.state.run&&A.state.run.id); A.setState({run:null}); await w(); return o`);
    assert.deepEqual(r, [true, true, true, null, 'focus', true, 41]);
  });
  await test('letting go of Finish never presses the button that appears under it', async () => {
    const r = await js(`${W} A.setState({items:[],sel:null,mode:'session'}); await w(); A.start(); await w(700); A.pdT=performance.now(); A.finish(); await w(900); const b=btn('Save to my day'); const hit=n=>b.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:n})); hit(1); await w(); const held=!!A.state.fin; b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); hit(1); await w(1500); return [held, A.state.fin, A.state.items.map(x=>x.name)]`);
    assert.deepEqual(r, [true, null, ['Focus']]);
  });
  await test('focus works with no task, and its time can go to one', async () => {
    const r = await js(`${W} A.setState({items:[A.fresh({id:51,name:'Essay',proj:0,kind:'Writing',dur:60,rem:3})],sel:null,mode:'session'}); A.go('focus'); await w(); const o=[q('.fpk .h1').textContent]; q('.mdt').click(); await w(); key('ArrowRight'); key('Enter'); await w(); o.push(cfg().free); btn('Start').click(); await w(700); o.push(A.state.run.total,A.state.run.id); A.finish(); await w(900); await type(q('.fna select'),'51'); A.finDone(); await w(1500); o.push(A.state.items.map(x=>[x.name,x.proj,x.act])); A.setState({cfg:Object.assign({},cfg(),{free:25})}); await w(); return o`);
    assert.deepEqual(r, ['Just focus', 30, 1800, null, [['Essay', 0, null], ['Essay', 0, 1]]]);
  });
  await test('a task that isn’t finished keeps its place on the list', async () => {
    const r = await js(`${W} A.setState({items:[A.fresh({id:61,name:'Long one',d:T(),start:Math.ceil(A.state.now/900)*15,dur:60,rem:3})]}); await w(); A.start(61); await w(1600); A.done(1200); await w(); A.finish(); await w(900); await type(q('.fna select'),'part'); A.finDone(); await w(1500); return A.state.items.map(x=>[x.name,x.dur,x.act,x.d===T()])`);
    assert.deepEqual(r, [['Long one', 40, null, true], ['Long one', 20, 20, true]]);
  });
  await test('Undo is not offered once something else has changed', async () => {
    const r = await js(`${W} A.setState({items:[A.fresh({id:71,name:'A',d:T(),start:1000}),A.fresh({id:72,name:'B',d:T(),start:1100})]}); await w(); A.toggle(71); await w(); const o=[!!A.state.toast.back]; A.upd(72,{name:'B2'}); await w(); o.push(!!A.state.toast.back); A.undo(); await w(); o.push(A.state.items.find(x=>x.id===72).name); A.toggle(72); await w(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',metaKey:true,bubbles:true})); document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'z',metaKey:true,bubbles:true})); await w(); o.push(A.state.items.find(x=>x.id===72).act); return o`);
    assert.deepEqual(r, [true, false, 'B2', null]);
  });
  await test('a new task never starts in the past, and one can start before 6', async () => {
    const n0 = await js(`return Date.now()`); await js(`setSkew(0); const n=new Date(${n0}); setSkew(new Date(n.getFullYear(),n.getMonth(),n.getDate(),23,40)-Date.now()); A.onVis(); A.setState({items:[],page:'today'})`); await wait(400);
    const r = await js(`${W} A.nToday(); await w(); const f=A.state.fm, o=[+f.v.d-T(), /full/.test(q('.fmh').textContent)]; A.shut(); await w(); A.form('task',null,{d:T()+1,start:'05:30'}); await w(); A.setState(s=>({fm:Object.assign({},s.fm,{v:Object.assign({},s.fm.v,{name:'Early'})})})); await w(); A.saveForm(); await w(); o.push(A.state.dlg,A.state.items.length,A.state.items[0].start); A.go('plan',{z:0,pd:T()+1}); await w(900); o.push(q('.whr span').textContent.replace(/\\s/g,' ')); A.setState({items:[]}); A.go('today'); await w(700); return o`);
    await js(`setSkew(0); setSkew(${n0}-Date.now()); A.onVis()`); await wait(300); assert.deepEqual(r.slice(0, 5), [1, true, null, 1, 330]); assert.match(r[5], /^(5 AM|05:00)$/);
  });
  await test('a task can move to any date, and the time spent on a finished one can be put right', async () => {
    const r = await js(`${W} A.setState({ins:null,items:[A.fresh({id:81,name:'Far',d:T(),start:1200,dur:30}),A.fresh({id:82,name:'Done',d:T(),start:700,dur:30,act:30})]}); await w(); A.look(81); await w(); const D=()=>q('.isp .vbt[aria-label^="Date"]'); D().click(); await w(); key('PageDown'); key('PageDown'); await w(60); const f=A.state.cl.f; key('Enter'); await w(); const o=[A.state.items[0].d===f&&f-T()>55&&f-T()<63,A.state.cl]; A.look(82); await w(); o.push(D()); q('.isp .vbt[aria-label^="Time"]').click(); await w(); q('[data-pb]').click(); key('ArrowRight'); key('Enter'); await w(); o.push(A.state.items[1].act,A.state.items[1].dur); A.setState({ins:null}); await w(); return o`);
    assert.deepEqual(r, [true, null, null, 35, 30]);
  });
  await test('routine days carry the right names', async () => {
    const r = await js(`${W} A.setState({rts:[${RT("id:'m',n:'Mon',days:[0,1,0,0,0,0,0]")},${RT("id:'s',n:'Not Sunday',days:[0,1,1,1,1,1,1]")},${RT("id:'w',n:'Two',days:[1,0,0,1,0,0,0]")}]}); A.go('rout'); await w(); const o=[...document.querySelectorAll('.rrn .n')].map(e=>e.textContent.split(' at ')[0]); A.form('routine',0); await w(); o.push([...document.querySelectorAll('.dyb.y')].map(e=>e.getAttribute('aria-label')).join()); A.shut(); A.setState({rts:[]}); await w(); return o`);
    assert.deepEqual(r, ['Mon', 'Every day but Sunday', 'Wed, Sun', 'Monday']);
  });
  await test('Escape and Tab stay with whatever is open, and shortcuts work straight away', async () => {
    const r = await js(`${W} const k=(key,o)=>(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',Object.assign({key,bubbles:true,cancelable:true},o))); document.activeElement.blur(); k('3'); await w(); const o=[A.state.page]; A.open('set'); await w(); const B=[...document.querySelectorAll('.scrim button')].filter(b=>b.offsetParent); B[B.length-1].focus(); k('Tab'); o.push(!!document.activeElement.closest('.scrim')); k('Escape'); await w(); o.push(A.state.dlg); A.setState({sd:0}); await w(); k('Escape'); await w(); o.push(A.state.sd); return o`);
    assert.deepEqual(r, ['focus', true, null, null]);
  });
  await test('search opens settings, and Enter opens a task you already have', async () => {
    const r = await js(`${W} A.setState({items:[A.fresh({id:91,name:'Design review',d:T(),start:1200})]}); await w(); const L=async t=>{A.open('cmd',t); await w(); return [...document.querySelectorAll('.cr>span')].map(e=>e.textContent)}; const o=[(await L('pomodoro'))[0],(await L('design review'))[0],(await L('design review')).pop().slice(0,3)]; A.shut(); await w(); return o`);
    assert.deepEqual(r, ['Pomodoro and break length', 'Open Design review', 'Add']);
  });
  await test('a repeating task keeps its time and length when a session on it is cut short', async () => {
    const n0 = await js(`return Date.now()`); 
    const run = (h, mi, it, min) => js(`${W} setSkew(0); const n=new Date(${n0}); setSkew(new Date(n.getFullYear(),n.getMonth(),n.getDate(),${h},${mi})-Date.now()); A.onVis(); await w(); A.setState({run:null,fin:null,dlg:null,ins:null,rts:[],rms:[],sel:null,mode:'session',page:'today',items:[A.fresh(Object.assign({id:301,d:T(),rem:3},${JSON.stringify(it)}))]}); await w(); A.start(301); await w(1600); A.done(${min}*60); await w(); A.finish(); await w(900); await type(q('.fna select'),'part'); A.finDone(); await w(1500); return [A.state.items.map(x=>[x.d-T(),x.start,x.dur,x.act,x.rep]).sort((a,b)=>a[0]-b[0]||(b[3]||0)-(a[3]||0)), A.state.toast.t]`);
    const a = await run(10, 0, { name: 'Writing', start: 540, dur: 60, rep: 1 }, 40), b = await run(23, 30, { name: 'Review', start: 1380, dur: 60, rep: 1 }, 5), c = await run(10, 0, { name: 'Email', start: 600, dur: 10 }, 6);
    await js(`setSkew(0); setSkew(${n0}-Date.now()); A.onVis()`); await wait(300);
    assert.deepEqual(a[0].map(x => x.slice(2)), [[40, 40, 0], [20, null, 0], [60, null, 1]]); assert.equal(a[0][2][1], 540); assert.match(a[1], /^40m saved to today\. 20m left, at /);
    assert.deepEqual(b[0].map(x => [x[0], ...x.slice(2)]).sort((x, y) => x[1] - y[1]), [[0, 5, 5, 0], [1, 55, null, 0], [1, 60, null, 1]]); assert.match(b[1], /55m left, tomorrow at /);
    assert.deepEqual(c[0].map(x => x[2]), [6, 5]);
  });
  await test('Don’t save puts back what the timer moved, not what you moved', async () => {
    const r = await js(`${W} const t0=Math.ceil(A.state.now/900)*15; A.setState({run:null,fin:null,sel:null,items:[A.fresh({id:311,name:'A',d:T(),start:1200,dur:60,rem:3}),A.fresh({id:312,name:'B',d:T(),start:t0,dur:45,rem:3}),A.fresh({id:313,name:'C',d:T(),start:t0+45,dur:30,rem:3})]}); await w(); const see=id=>{const x=A.state.items.find(q=>q.id===id); return [x.d-T(),x.start,x.dur]}; A.start(311); await w(1600); const moved=see(312)[1]>t0; A.upd(312,{d:T()+1,start:840}); await w(); A.finish(); await w(900); btn('Don’t save').click(); await w(); return [moved,see(311),see(312),see(313)[1]===t0+45]`);
    assert.deepEqual(r, [true, [0, 1200, 60], [1, 840, 45], true]);
  });
  await test('Undo stays on the message after Start', async () => {
    const r = await js(`${W} const t0=Math.ceil(A.state.now/900)*15; A.setState({run:null,fin:null,items:[A.fresh({id:321,name:'A',d:T(),start:1200,dur:60,rem:3}),A.fresh({id:322,name:'B',d:T(),start:t0,dur:45,rem:3})]}); await w(); A.start(321); await w(2600); const o=[!!(A.state.toast&&A.state.toast.back),!!btn('Undo')]; btn('Undo').click(); await w(); o.push(A.state.items.find(x=>x.id===322).start===t0,!!A.state.run); A.setState({run:null}); await w(); return o`);
    assert.deepEqual(r, [true, true, true, true]);
  });
  await test('a new task made from the Focus picker is the one that starts', async () => {
    const r = await js(`${W} A.setState({run:null,fin:null,mode:'session',sel:null,items:[A.fresh({id:331,name:'Old',d:T(),start:Math.ceil(A.state.now/900)*15,rem:3})]}); A.go('focus'); await w(); await type(q('.fpk select'),'new'); await w(); await type(q('.fmm input'),'Brand new'); A.saveForm(); await w(400); const o=[q('.fpk .h1').textContent]; btn('Start').click(); await w(700); o.push(A.state.items.find(x=>x.id===A.state.run.id).name); A.setState({run:null}); await w(); return o`);
    assert.deepEqual(r, ['Brand new', 'Brand new']);
  });
  await test('a pomodoro can be for a task, chosen before it starts', async () => {
    const r = await js(`${W} A.setState({run:null,fin:null,pfor:null,mode:'pomodoro',round:1,items:[A.fresh({id:341,name:'Essay',d:T(),start:1200,dur:90,rem:3}),A.fresh({id:342,name:'Slides',dur:30})]}); A.go('focus'); await w(); const o=[q('.ffr b').textContent]; const go=async(id,ans)=>{await type(q('.ffr select'),String(id)); await w(); btn('Start').click(); await w(700); const sub=q('.fsb').firstChild.textContent; A.done(1200); await w(); A.finish(); await w(900); const Q=[...document.querySelectorAll('.fna')]; o.push(sub,Q.length); if(ans) await type(Q[1].querySelector('select'),ans); A.finDone(); await w(1500);}; await go(341); o.push(A.state.items.map(x=>[x.name,x.dur,x.act])); A.setState({items:A.state.items.filter(x=>x.act==null)}); await w(); A.go('focus'); await w(); o.push(q('.ffr b').textContent); await go(342,'done'); o.push(A.state.items.map(x=>[x.name,x.d==null?null:x.d-T(),x.act]),A.state.pfor); return o`);
    assert.deepEqual(r, ['No task', 'Round 1 of 4, Essay', 2, [['Essay', 70, null], ['Slides', 30, null], ['Essay', 20, 20]], 'Essay', 'Round 1 of 4, Slides', 2, [['Essay', 0, null], ['Slides', 0, 20]], null]);
  });
  await test('today’s tasks are always in the Focus picker', async () => {
    const r = await js(`${W} A.setState({run:null,fin:null,mode:'session',sel:null,items:Array.from({length:80},(_,i)=>A.fresh({id:1000+i,name:'Old '+i,d:T()-1-i,start:600})).concat(A.fresh({id:351,name:'Now one',d:T(),start:1200}),A.fresh({id:352,name:'Now two',d:T(),start:1260}))}); A.go('focus'); await w(); const e=q('.fpk select'); return [e.options[1].label,e.options[2].label,e.selectedOptions[0].label].map(x=>x.split(',')[0])`);
    assert.deepEqual(r, ['Now one', 'Now two', 'Now one']);
  });
  await test('focus with no task that was left paused overnight is kept', async () => {
    const r = await js(`${W} const S={run:{mode:'session',day:T()-1,id:null,start:36000,first:36000,off:0,at:37500,total:1500},items:[],rts:[],rms:[],rday:T(),days:{},cfg:A.state.cfg,now:A.state.now}; A.wake0(S); return [S.run,S.items.map(x=>[x.name,x.d-T(),x.start,x.act])]`);
    assert.deepEqual(r, [null, [['Focus', -1, 600, 25]]]);
  });
  await test('a longer session makes room, and what no longer fits today goes to tomorrow', async () => {
    const r = await js(`${W} A.setState({run:null,fin:null,mode:'session',sel:361,items:[A.fresh({id:361,name:'A',d:T(),start:1200,dur:45}),A.fresh({id:362,name:'B',d:T(),start:1260,dur:60})]}); A.go('focus'); await w(); q('.mdt').click(); await w(); q('[data-pb]').click(); for(let i=0;i<9;i++) key('ArrowRight'); const says=q('.ckm .ckn').textContent; key('Enter'); await w(); const see=()=>A.state.items.map(x=>[x.name,x.d-T(),x.start,x.dur]), o=[see(),A.state.toast.t.replace(/\\s/g,' ')]; A.setState({items:[A.fresh({id:363,name:'Late',d:T(),start:1410,dur:30})]}); await w(); A.form('task',null,{d:T(),start:'23:00',len:60}); await w(); A.setState(s=>({fm:Object.assign({},s.fm,{v:Object.assign({},s.fm.v,{name:'Third',d:T(),start:'23:00',len:60})})})); await w(); A.saveForm(); await w(); o.push(see(),/Late moved to tomorrow at/.test(A.state.toast.t),says); return o`);
    assert.deepEqual(r[0], [['A', 0, 1200, 90], ['B', 0, 1290, 60]]); assert.match(r[1], /^B moved to 21:30|^B moved to 9:30 PM/); assert.deepEqual(r[2], [['Late', 1, 540, 30], ['Third', 0, 1380, 60]]); assert.equal(r[3], true); assert.equal(r[4], 'Moves B later');
  });
  await test('search and quick add keep the time you typed', async () => {
    const r = await js(`${W} A.setState({items:[A.fresh({id:371,name:'Busy',d:T()+1,start:780,dur:60})]}); await w(); A.addText('Write brief tomorrow 1pm'); await w(); const o=[A.state.items.map(x=>[x.name,x.d-T(),x.start]),/Busy moved to/.test(A.state.toast.t)]; A.addText('Run tomorrow 5am'); await w(); o.push(A.state.items.find(x=>x.name==='Run').start); return o`);
    assert.deepEqual(r, [[['Busy', 1, 825], ['Write brief', 1, 780]], true, 300]);
  });
  await test('an invoice gets its due date back when it turns out not to be paid', async () => {
    const r = await js(`${W} A.setState({inv:[{id:1,n:'No. 1',c:'Ana',a:10,st:'Sent',dt:'2027-02-01'}]}); await w(); const set=async st=>{A.form('invoice',1); await w(); await type([...document.querySelectorAll('.fmm select')].find(e=>[...e.options].some(o=>o.value==='Sent')),st); A.saveForm(); await w();}; await set('Paid'); const p=A.state.inv[0].dt; await set('Sent'); const v=A.state.inv[0].dt; A.setState({inv:[]}); return [p!==v,v]`);
    assert.deepEqual(r, [true, '2027-02-01']);
  });
  await test('the details panel names its fields, says what overlaps, and gives a time to a task without one', async () => {
    const r = await js(`${W} A.setState({items:[A.fresh({id:381,name:'Loose',dur:30}),A.fresh({id:382,name:'X',d:T(),start:1200,dur:60}),A.fresh({id:383,name:'Y',d:T(),start:1230,dur:60})]}); await w(); A.look(382); await w(); const o=[[...document.querySelectorAll('.isp .vbt')].map(e=>e.getAttribute('aria-label').split(',')[0]),q('.isp .fl2 small').textContent.replace(/\\s/g,' '),[...document.querySelectorAll('.isp .fl2>span:first-child')].map(e=>e.firstChild.textContent)]; A.look(381); await w(); q('.isp .vbt[aria-label^="Time"]').click(); await w(); key('Enter'); await w(); o.push(A.state.items[0].d!=null,A.state.items[0].start>0); A.setState({ins:null}); await w(); return o`);
    assert.deepEqual(r, [['Date', 'Time'], '1h. Same time as Y', ['Date', 'Time', 'Project', 'Reminder', 'Alarm, rings', 'Repeats', 'Kind'], true, true]);
  });
  await test('the clock: drag either end, the stretch between them, or tap', async () => {
    const r = await js(`${W} A.setState({run:null,dlg:null,ins:null,page:'today',items:[A.fresh({id:401,name:'Drag me',d:T()+1,start:600,dur:60})]}); await w(); A.look(401); await w(); q('.isp .vbt[aria-label^="Time"]').click(); await w(800); const e=q('.ckm .ckd'), spot=m=>{const b=e.getBoundingClientRect(),k=b.width/336,a=m/720*2*Math.PI; return {clientX:b.left+b.width/2+Math.sin(a)*146*k,clientY:b.top+b.height/2-Math.cos(a)*146*k}}, ev=(t,m)=>e.dispatchEvent(new PointerEvent(t,Object.assign({pointerId:1,button:0,bubbles:true},spot(m)))), cap=e.setPointerCapture; e.setPointerCapture=()=>{}; const drag=async(a,b)=>{ev('pointerdown',a); for(let i=1;i<=12;i++) ev('pointermove',a+(b-a)*i/12); ev('pointerup',b); await w(500);}, see=()=>[A.ckw.a,A.ckw.b], o=[]; await drag(660,720); o.push(see()); await drag(600,570); o.push(see()); await drag(640,700); o.push(see()); q('[data-pb]').click(); ev('pointerdown',840); ev('pointerup',840); await w(500); o.push(see()); btn('Set time').click(); await w(); const x=A.state.items[0]; o.push([x.start,x.start+x.dur]); A.setState({ins:null}); await w(); return o`);
    assert.deepEqual(r, [[600, 720], [570, 720], [630, 780], [630, 840], [630, 840]]);
  });
  await test('every date opens the calendar: tasks, details, reminders and invoices', async () => {
    const r = await js(`${W} const row=l=>q('.fmm .vbt[aria-label^="'+l+'"]'), cal=async l=>{row(l).click(); await w(400);}, pick=async n=>{q('.clg:not([aria-hidden=true]) [data-d="'+(T()+n)+'"]').click(); await w(400);}, o=[]; A.setState({items:[],rms:[],inv:[],dlg:null,ins:null}); A.form('task',null,{name:'Plan it'}); await w(); await cal('Day'); await pick(3); o.push(+A.state.fm.v.d-T()); await cal('Day'); btn('No time yet').click(); await w(); o.push(A.state.fm.v.d); await cal('Day'); key('Escape'); await w(); o.push(A.state.cl,A.state.dlg); await cal('Day'); btn('In a week').click(); await w(); A.saveForm(); await w(400); o.push(A.state.items[0].d-T()); A.form('reminder',null,{name:'Rent'}); await w(); await cal('Day'); o.push(q('[data-d="'+(T()-1)+'"]').disabled); await pick(2); A.saveForm(); await w(400); o.push(A.state.rms[0].d-T()); A.form('invoice'); await w(); await cal('Due on'); const m=A.state.cl.cm; btn('Next month').click(); await w(500); o.push(A.state.cl.cm-m); btn('In 30 days').click(); await w(); o.push(Date.parse(A.state.fm.v.dt)/864e5+4-T(),document.querySelectorAll('input[type=date]').length); A.setState({items:[],rms:[],dlg:null}); await w(); return o`);
    assert.deepEqual(r, [3, '', null, 'form', 7, true, 2, 1, 30, 0]);
  });
  await test('every dropdown opens our own menu, by mouse and by keyboard, and leaves nothing behind', async () => {
    const r = await js(`${W} A.setState({items:[],dlg:null,ins:null,prj:[{n:'Garden',c:'',r:0,b:0,h:0}]}); A.form('task',null,{name:'Errands'}); await w(400); const row=l=>[...document.querySelectorAll('.fmm .fl2')].find(e=>e.textContent.startsWith(l)), M=()=>[...document.querySelectorAll('.mnz:not(.gho) .mni')], o=[], fits=()=>{const m=q('.mnu').getBoundingClientRect(),z=q('.lh').getBoundingClientRect(); return m.left>=z.left&&m.right<=z.right&&m.top>=z.top&&m.bottom<=z.bottom}; row('Kind').firstElementChild.click(); await w(); o.push(M().map(b=>b.textContent),document.activeElement.textContent,fits()); M()[2].click(); await w(400); o.push(A.state.fm.v.kind,A.state.mn,document.querySelectorAll('.gho').length); const s=row('Repeats').querySelector('select'); s.focus(); key('ArrowDown'); await w(); key('ArrowDown'); key('w'); o.push(document.activeElement.textContent); key('Escape'); await w(400); o.push(A.state.mn,A.state.dlg,document.activeElement===s,+A.state.fm.v.rep); key('Enter'); await w(); key('End'); document.activeElement.click(); await w(400); o.push(+A.state.fm.v.rep); row('Alarm').querySelector('.slw').click(); await w(); q('.mnz').click(); await w(400); o.push(A.state.mn,A.state.dlg); row('Alarm').querySelector('.slw').click(); await w(); M().pop().click(); await w(400); o.push(!!A.state.ck,A.state.mn); key('Escape'); await w(400); o.push(A.state.ck,A.state.dlg,document.querySelectorAll('.gho').length); A.setState({dlg:null,prj:[]}); await w(); return o`);
    assert.deepEqual(r, [['Design', 'Writing', 'Code', 'Admin', 'Other'], 'Other', true, 'Code', null, 0, 'Every day', null, 'form', true, 0, 3, null, 'form', true, null, null, 'form', 0]);
  });
  await test('Reduce animation still works after a session is finished', async () => {
    const r = await js(`${W} A.setState({items:[A.fresh({id:501,name:'Calm',d:T(),start:600,dur:30})],run:null,fin:null}); await w(); A.start(501); await w(1700); A.finish(); await w(900); A.finDone(); await w(1200); A.setCalm(true); await w(); const o=[A.still(),typeof A.rest]; A.form('task',null,{name:'x'}); await w(300); q('.fmm .vbt[aria-label^="Day"]').click(); await w(300); btn('Next month').click(); await w(); key('Escape'); await w(300); o.push(A.state.cl,document.querySelectorAll('.gho').length); A.setCalm(false); A.setState({dlg:null,items:[]}); await w(); return o`);
    assert.deepEqual(r, [true, 'function', null, 0]);
  });
  await test('as many alarms as you like: they ring, snooze, repeat, and switch themselves off', async () => {
    const m = await js(`${W} A.setState({run:null,dlg:null,ins:null,items:[],rts:[],rms:[],alz:{},rmt:0,page:'today'}); await w(); const m=Math.floor(A.state.now/60)+3, hm=v=>String(Math.floor(v/60)).padStart(2,'0')+':'+String(v%60).padStart(2,'0'); for(const [n,at,days] of [['Tea',m,[0,0,0,0,0,0,0]],['',m+4,[1,1,1,1,1,1,1]],['Late',m+90,[0,0,0,0,0,0,0]]]){A.open('rem'); await w(100); btn('Add an alarm').click(); await w(); A.setState(s=>({fm:Object.assign({},s.fm,{v:Object.assign({},s.fm.v,{name:n,start:hm(at),days,z:5})})})); await w(100); A.saveForm(); await w();} return [m,A.state.dlg,document.querySelectorAll('.alr').length,A.own(A.state).map(a=>[a.n,a.at-m,a.on]),A.alarms().length<=60]`);
    assert.deepEqual(m.slice(1), ['rem', 3, [['Tea', 0, true], ['Alarm', 4, true], ['Late', 90, true]], true]);
    const t = await js(`return A.ringAt(A.own(A.state)[0])`), go = async v => { await js(`setSkew(0); setSkew(${v}-Date.now())`); }; await go(t + 500); await until('A.state.ring', 'the alarm');
    assert.deepEqual(await js(`${W} const o=[q('.rgn').textContent,!!btn('Start session')]; btn('Snooze 5 min').click(); await w(); return o.concat(A.state.ring,Math.round((A.ringAt(A.own(A.state)[0])-Date.now())/60000))`), ['Tea', false, null, 5]);
    await go(t + 4 * 60000 + 500); await until('A.state.ring', 'the second alarm'); assert.deepEqual(await js(`${W} btn('Stop').click(); await w(); const q2=A.own(A.state)[1]; return [q2.on,Math.round((A.ringAt(q2)-Date.now())/36e5)]`), [true, 24]);
    await go(t + 5.5 * 60000); await until('A.state.ring', 'the snoozed alarm'); await js(`${W} btn('Stop').click(); await w(400)`); await reload(); await wait(500);
    assert.deepEqual(await js(`return [A.state.ring,A.own(A.state).map(a=>a.on)]`), [null, [false, true, true]]);
    await js(`setSkew(0); setSkew(${t}-180000-Date.now()); A.setState({rms:[],alz:{},dlg:null}); A.onVis()`); await wait(300);
  });
  await test('a task can have several alarms, and a project can be made on the way', async () => {
    const r = await js(`${W} A.setState({prj:[],items:[]}); A.form('task',null,{d:T()+1,start:'15:00',name:'Flight'}); await w(); await opt('Alarm','60'); btn('Add another alarm').click(); await w(); btn('Add another alarm').click(); await w(); await opt('Project','new'); await type([...document.querySelectorAll('.fmm .fl2')].find(x=>x.textContent.startsWith('Project name')).querySelector('input'),'Lisbon'); A.saveForm(); await w(); const x=A.state.items[0], o=[A.state.prj.map(p=>p.n),x.proj,x.al,x.als,A.alarms().filter(a=>a.ring).map(a=>new Date(a.at).getHours()*60+new Date(a.at).getMinutes())]; A.look(x.id); await w(); await opt('Alarm',''); o.push(A.state.items[0].al,A.state.items[0].als); A.setState({ins:null}); await w(); return o`);
    assert.deepEqual(r, [['Lisbon'], 0, 60, [0, 10], [840, 890, 900], 0, [10]]);
  });
  await test('a project needs only a name, and can be timed with no task', async () => {
    const r = await js(`${W} A.setState({prj:[],items:[],pf:null,sel:null,run:null,fin:null}); A.go('tasks',{tv:0}); await w(700); A.form('project'); await w(); const o=[document.querySelectorAll('.fmm .fl2').length]; await type(q('.fmm input'),'Garden'); btn('Add project').click(); await w(400); o.push(A.state.prj.map(p=>[p.n,p.c,p.r,p.b,p.h]),!!q('.pje')); btn('Start the timer').click(); await w(1800); o.push(q('.fsb').textContent); return o`); await reload(); await wait(400);
    const z = await js(`${W} const o=[!!A.pjOf(A.state.run.to)]; A.finish(); await w(900); A.finDone(); await w(1500); o.push(A.state.items.map(x=>[x.name,x.proj,x.act])); A.setState({prj:[],items:[],pf:null,pfor:null,mode:'session'}); await w(); return o`);
    assert.deepEqual(r, [0, [['Garden', '', 0, 0, 0]], true, 'Garden']); assert.deepEqual(z, [true, [['Garden', 0, 1]]]);
  });
  await test('deleting from the Reminders list goes back to it, with Undo in reach', async () => {
    const r = await js(`${W} A.setState({items:[A.fresh({id:391,name:'Rung',d:T(),start:1200,rem:1})],rms:[{id:'z1',n:'Water',at:1300,d:T(),rep:0,on:true}],rmt:1}); await w(); A.open('rem'); await w(); [...document.querySelectorAll('.scrim button')].find(b=>/Rung/.test(b.textContent)).click(); await w(400); const o=[A.state.ins]; [...document.querySelectorAll('.isa button')].find(b=>b.textContent==='Delete').click(); await w(400); o.push(A.state.dlg,!!btn('Undo')); btn('Undo').click(); await w(); o.push(A.state.items.length); A.shut(); A.setState({rms:[]}); await w(); return o`);
    assert.deepEqual(r, [391, 'rem', true, 1]);
  });
  await test('on a phone no message covers a button, and Plan can move', async () => {
    win.setContentSize(402, 874); await wait(700);
    const r = await js(`${W} const hits=[]; const over=(a,b)=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom; for (const p of ['today','plan','focus','tasks','rout','ins']) { A.go(p); await w(700); A.toast('A message with some length to it',A.snap()); await w(700); const t=q('.toast').getBoundingClientRect(); document.querySelectorAll('.tpr button,.tabs button,.fbt button,.fmo button,.ftl button,.ndb,.pn button').forEach(b=>{const x=b.getBoundingClientRect(); if(x.width&&over(t,x)) hits.push(p+': '+(b.getAttribute('aria-label')||b.textContent))}); } A.go('plan',{z:0}); await w(); const d0=A.state.pd; btn('Next').click(); await w(); return [hits,A.state.pd-d0]`);
    win.setContentSize(1440, 900); await wait(500); assert.deepEqual(r, [[], 1]);
  });
  await js(`A.setState({page:'today',run:null,fin:null,items:[A.fresh({id:1,name:'A',d:A.state.rday,start:660,rem:1}),A.fresh({id:2,name:'B',d:A.state.rday,start:720,rem:3})]})`); await wait(300);
  await test('sample data never replaces your own', async () => {
    const r = await js(`const w=()=>new Promise(r=>setTimeout(r,250)); A.ownData(); await w(); const n=A.state.items.length; A.ownData(); await w(); return [n, A.state.items.map(x=>x.name)]`); assert.ok(r[0] > 80); assert.deepEqual(r[1], ['A', 'B']);
  });
  await test('every page opens at every size without errors', async () => {
    await js(`A.ownData()`); await wait(200);
    for (const [k, w, h] of [['mac', 1440, 900], ['phone', 402, 874]]) { win.setContentSize(w, h); await wait(500);
      for (const p of ['today', 'plan', 'focus', 'tasks', 'rout', 'ins']) { await js(`A.go('${p}')`); await shot(k + '-' + p); }
      await js(`A.go('rout',{rmv:true,rs:null})`); await shot(k + '-map'); await js(`A.setState({md:3,dlg:'day'})`); await shot(k + '-mapday'); await js(`A.setState({dlg:null}); A.setMap(false); A.open('rem')`); await shot(k + '-reminders'); await js(`A.go('today'); A.tryRing()`); await shot(k + '-banner'); await js(`A.rOut(0)`); await wait(500); await js(`A.form('routine',2)`); await shot(k + '-routform'); await js(`A.setState({dlg:null}); A.runR('r3')`); await until('A.state.run', 'run'); await shot(k + '-routrun'); await js(`A.setState({run:null}); A.go('today')`); await wait(300);
      await js(`A.go('plan')`); for (const z of [0, 1, 2, 3]) { await js(`A.setZ(${z})`); await shot(k + '-plan' + z); await js(`A.$('[aria-label=Next]').click()`); await wait(80); }
      await js(`A.go('tasks',{tv:1})`); await shot(k + '-sheet'); await js(`A.go('today',{tv:0})`); await js(`A.open('set')`); await shot(k + '-settings'); await js(`A.form('task')`); await shot(k + '-new'); await js(`A.setState({dlg:null,sd:0})`); await shot(k + '-evening'); await js(`A.sdEnd()`); }
    assert.equal(await js(`return document.body.innerText.includes('NaN')||document.body.innerText.includes('undefined')`), false);
  });
  await test('no page errors', async () => { assert.deepEqual(errors, []); });
  console.log(fails ? fails + ' failed' : 'All passed'); app.exit(fails ? 1 : 0);
});
