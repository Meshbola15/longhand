// The phone build with sign-in by Google and by email, and sync, on two make-believe phones. The cloud is the real migration in memory.
const { app, BrowserWindow, protocol, net, session } = require('electron');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os'), assert = require('node:assert/strict'), { pathToFileURL } = require('node:url');
const WWW = path.join(__dirname, '..', 'www'), SHOTS = process.env.SHOTS, wait = ms => new Promise(r => setTimeout(r, ms));
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'longhand-phone-')));
protocol.registerSchemesAsPrivileged([{ scheme: 'longhand', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
let fails = 0, online = true; const errors = [];
const test = async (name, f) => { try { await f(); console.log('ok   ' + name); } catch (e) { fails++; console.log('FAIL ' + name + '\n     ' + (e.stack || e).toString().split('\n').slice(0, 14).join('\n     ')); } };
app.whenReady().then(async () => {
  const { startCloudDb } = await import(pathToFileURL(path.join(__dirname, '../../server/test/helpers/cloud-db.js'))), cloud = await startCloudDb({ codes: true }), CODE = '12345678';
  const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization, apikey, content-type, x-client-info, x-supabase-api-version, content-profile, accept-profile', 'access-control-allow-methods': '*' };
  const phone = async name => {
    const ses = session.fromPartition('phone-' + name);
    ses.protocol.handle('longhand', q => net.fetch(pathToFileURL(path.join(WWW, new URL(q.url).pathname)).toString()));
    ses.protocol.handle('https', async q => { if (!online) return Response.error(); if (q.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS }); const r = await cloud.fetch(q.url, { method: q.method, headers: q.headers, body: await q.text() }); return new Response(r.status === 204 ? null : await r.text(), { status: r.status, headers: { ...CORS, 'content-type': 'application/json' } }); });
    const win = new BrowserWindow({ show: false, width: 402, height: 874, useContentSize: true, webPreferences: { session: ses, preload: path.join(__dirname, 'phone-preload.cjs'), contextIsolation: false, sandbox: false, backgroundThrottling: false, offscreen: true } });
    win.webContents.setAudioMuted(true); win.webContents.on('console-message', e => { if (e.level === 'error' || /\[longhand\]/.test(e.message)) errors.push(name + ': ' + e.message); });
    const js = c => win.webContents.executeJavaScript(`(async()=>{const A=window.LH&&window.LH.app,W=ms=>new Promise(r=>setTimeout(r,ms));${c}})()`);
    const until = async (c, what) => { for (let i = 0; i < 120; i++) { if (await js('return !!(' + c + ')').catch(() => false)) return; await wait(100); } throw new Error(name + ' timed out: ' + (what || c) + '\n' + await js(`return JSON.stringify(A&&A.state.acc)`)); };
    const start = async () => { await until('A && A.el && A.w', 'the page'); await until('A.state.acc && A.state.acc.at', 'the account'); };
    const settings = () => js(`A.setState({stab:3}); A.open('set'); await W(400)`), text = () => js(`return [...document.querySelectorAll('.acr')].map(x=>x.innerText.replace(/\\s+/g,' ').trim())`), press = t => js(`const b=[...document.querySelectorAll('.acb button')].find(x=>x.textContent.trim()===${JSON.stringify(t)}); if(!b) throw new Error('no button'); b.click(); await W(150)`);
    const google = async email => { await until(`A.state.acc.step==='browser'`, 'the browser'); await js(`nativeFire('App.appUrlOpen',{url:'longhand://auth?code='+encodeURIComponent(${JSON.stringify(email)})})`); };
    const names = () => js('return A.state.items.map(x=>x.name).sort()'), shot = async n => { if (SHOTS) { await wait(900); fs.writeFileSync(path.join(SHOTS, 'phone-' + n + '.png'), (await win.webContents.capturePage()).toPNG()); } };
    await win.loadURL('longhand://app/index.html'); await start();
    // The sign-up sheet: what it says, a button on it, and a field filled in as if typed
    const sheet = () => js(`const d=document.querySelector('.jns'); return d&&d.innerText.replace(/\\s+/g,' ').trim()`), tap = t => js(`const b=[...document.querySelectorAll('.jns button')].find(x=>x.textContent.trim()===${JSON.stringify(t)}); if(!b) throw new Error('no button ${t}'); if(b.disabled) throw new Error('${t} is off'); b.click(); await W(200)`);
    const fill = v => js(`for(const [n,t] of Object.entries(${JSON.stringify(v)})){const i=document.querySelector('.jns input[name="'+n+'"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,t); i.dispatchEvent(new Event('input',{bubbles:true}));} await W(150)`), says = (re, what) => until(`(d=>d&&${re}.test(d.innerText.replace(/\\s+/g,' ')))(document.querySelector('.jns'))`, what || String(re));
    return { win, js, until, start, settings, text, press, google, names, shot, sheet, tap, fill, says };
  };
  const signIn = async (p, email) => { await p.settings(); await p.press('Continue with Google'); await p.google(email); await p.until('A.state.acc.at.user', 'signed in'); };
  const a = await phone('a'), b = await phone('b');
  await test('the first open offers an account, once, and skipping it is fine', async () => {
    assert.match(await a.sheet(), /Same plans on every device.*Continue with Google.*Sign up with email.*I have an account.*Skip for now/); await a.shot('0-welcome'); await a.tap('Skip for now'); assert.equal(await a.sheet(), null);
    a.win.webContents.reload(); await wait(700); await a.start(); assert.equal(await a.sheet(), null, 'it does not ask again'); await b.tap('Skip for now');
  });
  await test('signed out, nothing is sent and Settings offers Google and email', async () => {
    await a.js(`A.addText('From phone A today at 11:00')`); await a.settings(); const t = await a.text(); assert.equal(t.length, 1); assert.match(t[0], /Same plans on every device.*Continue with Google.*Use email/); await a.shot('1-signed-out');
    assert.deepEqual(await cloud.admin('select * from records'), []);
  });
  await test('Google opens in the browser, and cancelling there is fine', async () => {
    await a.press('Continue with Google'); await a.until(`A.state.acc.step==='browser'`); const open = await a.js(`return nativeCalls.find(c=>c[0]==='Browser'&&c[1]==='open')[2].url`); assert.match(open, /\/auth\/v1\/authorize\?provider=google&redirect_to=longhand%3A%2F%2Fauth/); await a.shot('2-browser');
    await a.js(`nativeFire('App.appUrlOpen',{url:'longhand://auth?error=access_denied&error_description=Call+0800+now'})`); await wait(300); const [t] = await a.text(); assert.match(t, /Sign-in was cancelled/); assert.ok(!/0800/.test(t), 'text from the address is never shown');
  });
  await test('a link nobody asked for does nothing', async () => { await a.js(`nativeFire('App.appUrlOpen',{url:'longhand://auth?code=evil@example.com'}); await W(500)`); assert.equal(await a.js('return A.state.acc.at.user'), null); });
  await test('signing in sends what is on the phone', async () => {
    await a.press('Continue with Google'); await a.google('me@example.com'); await a.until('A.state.acc.at.user', 'signed in'); assert.equal(await a.js('return A.state.dlg'), null);
    for (let i = 0; i < 50 && !(await cloud.admin(`select 1 from records where data->>'name' = 'From phone A'`)).length; i++) await wait(100); assert.equal((await cloud.admin(`select 1 from records where data->>'name' = 'From phone A'`)).length, 1);
    await a.settings(); await a.until(`/me@example.com.*Synced just now/s.test(document.querySelector('.acr').innerText)`, 'the account row'); await a.shot('3-signed-in'); await a.js('A.shut()');
  });
  await test('a second phone gets it, and both keep their own', async () => {
    await b.js(`A.addText('From phone B today at 15:00')`); await signIn(b, 'me@example.com'); await b.until(`A.state.items.length===2`, 'both tasks'); assert.deepEqual(await b.names(), ['From phone A', 'From phone B']);
    await a.js(`nativeFire('App.appStateChange',{isActive:true})`); await a.until(`A.state.items.length===2`, 'the other task'); assert.deepEqual(await a.names(), ['From phone A', 'From phone B']);
  });
  await test('changes made offline arrive later', async () => {
    online = false; await a.js(`A.addText('Offline idea today at 17:00'); await W(1200)`); online = true; await a.js(`nativeFire('App.appStateChange',{isActive:true}); await W(1500); nativeFire('App.appStateChange',{isActive:true}); await W(800)`);
    await b.js(`nativeFire('App.appStateChange',{isActive:true})`); await b.until(`A.state.items.some(x=>x.name==='Offline idea')`, 'the offline task');
  });
  await test('the sign-in survives closing the app, even while the browser is open', async () => {
    a.win.webContents.reload(); await wait(700); await a.start(); assert.equal(await a.js('return A.state.acc.at.user.email'), 'me@example.com');
    await a.settings(); await a.press('Sign out'); await a.until('!A.state.acc.at.user', 'signed out'); assert.match((await a.text())[0], /Sign in as me@example\.com/); assert.equal((await a.names()).length, 3, 'signing out keeps the plans here');
    await a.press('Continue with Google'); await a.until(`A.state.acc.step==='browser'`); await a.js(`localStorage.setItem('native-launch','longhand://auth?code=me@example.com')`); a.win.webContents.reload(); await wait(700); await a.start(); await a.until('A.state.acc.at.user', 'signed in after a restart');
  });
  await test('another account: this device asks what to do first', async () => {
    await a.js(`localStorage.removeItem('native-launch')`); await a.settings(); await a.press('Sign out'); await a.until('!A.state.acc.at.user'); await a.press('Continue with Google'); await a.google('other@example.com'); await a.until(`A.state.acc.step==='other'`, 'the question'); assert.match((await a.text())[0], /plans from me@example\.com.*Move them.*Remove them/); await a.shot('4-other'); assert.equal(await a.js('return A.state.acc.at.user'), null);
    await a.press('Remove them'); await a.google('other@example.com'); await a.until(`A.state.acc.at.user && A.state.acc.at.user.email==='other@example.com'`); await a.until('A.state.items.length===0', 'the empty account'); assert.equal((await b.names()).length, 3, 'nothing was deleted in the first account');
  });
  await test('deleting the account empties the cloud and keeps the phone', async () => {
    await b.settings(); await b.press('Delete'); await b.shot('5-delete'); await b.press('Delete it'); await b.until('!A.state.acc.at.user', 'gone'); assert.equal((await b.names()).length, 3); assert.equal((await cloud.admin(`select 1 from records where data->>'name' is not null and not deleted`)).length, 0);
  });
  const c = await phone('c'), d = await phone('d'), inCloud = async n => { for (let i = 0; i < 50 && !(await cloud.admin('select 1 from records where data->>\'name\' = $1', [n])).length; i++) await wait(100); return (await cloud.admin('select 1 from records where data->>\'name\' = $1', [n])).length; };
  await test('signing up with email: a code arrives, and the plans on the phone go along', async () => {
    await c.js(`A.addText('Planned before signing up today at 09:00'); A.join('start'); await W(200)`); await c.tap('Sign up with email'); await c.fill({ email: 'mail@example.com', password: 'short' }); await c.shot('6-sign-up'); await c.tap('Create account'); await c.says(/at least 8 characters/);
    await c.fill({ password: 'long enough' }); await c.tap('Create account'); await c.says(/Check your email.*mail@example\.com/); assert.deepEqual(cloud.mail.at(-1), { to: 'mail@example.com', kind: 'signup' }); await c.shot('7-code');
    await c.fill({ code: '000000' }); await c.tap('Finish'); await c.says(/code is not right/); assert.equal(await c.js('return A.state.acc.at.user'), null);
    await c.fill({ code: CODE.slice(0, 4) + ' ' + CODE.slice(4) }); await c.tap('Finish'); await c.until('A.state.acc.at.user', 'signed in'); assert.equal(await c.sheet(), null); assert.equal(await c.js('return A.state.jn'), null, 'the password is forgotten'); assert.equal(await inCloud('Planned before signing up'), 1);
  });
  await test('logging in on a second phone brings the plans, and changes go both ways', async () => {
    await d.tap('I have an account'); await d.fill({ email: 'mail@example.com', password: 'wrong password' }); await d.tap('Log in'); await d.says(/email or password is not right/); await d.shot('8-log-in'); await d.fill({ password: 'long enough' }); await d.tap('Log in'); await d.until('A.state.items.length===1', 'the plan'); assert.deepEqual(await d.names(), ['Planned before signing up']);
    await d.js(`A.addText('Added on the second phone today at 13:00')`); assert.equal(await inCloud('Added on the second phone'), 1); await c.js(`nativeFire('App.appStateChange',{isActive:true})`); await c.until('A.state.items.length===2', 'the change');
  });
  await test('an address that has an account says so', async () => {
    await d.settings(); await d.press('Sign out'); await d.until('!A.state.acc.at.user', 'signed out'); await d.press('Use email'); await d.says(/Log in.*Forgot/); assert.equal(await d.js(`return document.querySelector('.jns input[name=email]').value`), 'mail@example.com');
    await b.js('A.join("up")'); await b.fill({ email: 'mail@example.com', password: 'long enough' }); await b.tap('Create account'); await b.until(`A.state.acc.step==='other'||/already an account/.test(document.querySelector('.jns').innerText)`, 'the answer'); await b.js('A.shut()');
  });
  await test('a forgotten password is replaced with a code', async () => {
    await d.tap('Forgot your password?'); await d.tap('Send the code'); await d.says(/Set a new password.*mail@example\.com/); assert.equal(cloud.mail.at(-1).kind, 'recover'); await d.shot('9-reset'); await d.fill({ code: CODE, password: 'a new password' }); await d.tap('Save and log in'); await d.until('A.state.acc.at.user', 'signed in'); assert.equal((await d.names()).length, 2);
  });
  await test('another account by email: this phone asks first, then carries on by itself', async () => {
    await c.settings(); await c.press('Sign out'); await c.until('!A.state.acc.at.user', 'signed out'); await c.js('A.join("up",{e:"",p:""})'); await c.fill({ email: 'second@example.com', password: 'long enough' }); await c.tap('Create account'); await c.says(/plans from mail@example\.com.*Move them.*Remove them/); await c.shot('10-other');
    await c.tap('Move them'); await c.says(/Check your email.*second@example\.com/); await c.fill({ code: CODE }); await c.tap('Finish'); await c.until(`A.state.acc.at.user&&A.state.acc.at.user.email==='second@example.com'`, 'the second account'); assert.equal((await c.names()).length, 2, 'the plans moved along');
  });
  await test('no page errors', async () => assert.deepEqual([...new Set(errors)].filter(e => !/Failed to load resource|ERR_FAILED|offline/i.test(e)), []));
  await cloud.stop(); console.log(fails ? fails + ' failed' : 'All phone tests passed'); app.exit(fails ? 1 : 0);
}).catch(e => { console.log(e); app.exit(1); });
