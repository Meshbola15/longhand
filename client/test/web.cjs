// Opens the built website in a subfolder, as GitHub Pages serves it: the landing page, its download links, and the sample at app/?demo.
const { app, BrowserWindow } = require('electron');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os'), assert = require('node:assert/strict'), { spawn } = require('node:child_process');
const SHOTS = process.env.SHOTS, PORT = 4187, BASE = '/longhand', URL0 = 'http://localhost:' + PORT + BASE, GET = 'https://github.com/Meshbola15/longhand/releases/latest/download/', wait = ms => new Promise(r => setTimeout(r, ms));
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'longhand-web-')));
let fails = 0, win, srv, step = ''; const errors = [];
const js = c => win.webContents.executeJavaScript(`(async()=>{const W=ms=>new Promise(r=>setTimeout(r,ms)),$=q=>document.querySelector(q),sc=$('[data-sc]'),fr=$('.Lifr'),A=fr&&fr.contentWindow.LH&&fr.contentWindow.LH.app;${c}})()`);
const until = async (c, what) => { for (let i = 0; i < 100; i++) { if (await js('return !!(' + c + ')').catch(() => false)) return; await wait(100); } throw new Error('Timed out: ' + what); };
const test = async (name, f) => { step = name; try { await f(); console.log('ok   ' + name); } catch (e) { fails++; console.log('FAIL ' + name + '\n     ' + (e.stack || e).toString().split('\n').slice(0, 14).join('\n     ')); } };
const shot = async n => { if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'web-' + n + '.png'), (await win.webContents.capturePage()).toPNG()); };
const serve = () => new Promise(r => { srv = spawn(process.execPath, [path.join(__dirname, '..', 'website', 'server.mjs')], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT, BASE }, stdio: ['ignore', 'pipe', 'inherit'] }); srv.stdout.once('data', r); });
const go = async (u, w, h) => { win.setContentSize(w, h); await win.loadURL(URL0 + u); };
const spot = (id, q) => js(`const s=$('[data-s="${id}"]'); sc.scrollTop=s.offsetTop+(s.offsetHeight-sc.clientHeight)*${q}`);
app.whenReady().then(async () => {
  await serve(); win = new BrowserWindow({ show: false, width: 1440, height: 900, useContentSize: true, webPreferences: { backgroundThrottling: false, offscreen: true } });
  // Browsers post the ResizeObserver notice when a size changes mid-layout; the update simply arrives a frame later
  win.webContents.setAudioMuted(true); win.webContents.on('console-message', e => { if (e.level === 'error' && !e.message.startsWith('ResizeObserver loop completed')) errors.push(step + ': ' + e.message + ' (' + (e.sourceId || '').replace(URL0, '') + ')'); });
  await test('the landing page opens, and its buttons download the app', async () => {
    await go('/', 1440, 900); await until(`$('.Lh0') && sc`, 'landing'); await wait(3200);
    const r = await js(`return {h:$('.Lh0').getAttribute('aria-label'), l:[...document.querySelectorAll('.Lls a[href]')].map(a=>a.getAttribute('href')).filter(h=>h!=='#top'&&!h.endsWith('/Meshbola15/longhand')), ext:performance.getEntriesByType('resource').filter(e=>!e.name.startsWith(location.origin)).length, app:!!fr, font:document.fonts.check('600 40px Inter')}`);
    assert.equal(r.h, 'See the whole day coming.'); assert.deepEqual([...new Set(r.l)].sort(), [GET + 'Longhand.apk', GET + 'Longhand.dmg']); assert.equal(await js(`return $('.Lhrow .Lbt1').textContent`), 'Download for Mac'); assert.equal(await js(`return $('#get a').textContent`), 'Download for Mac'); assert.equal(r.ext, 0); assert.equal(r.app, false); assert.ok(r.font);
  });
  for (const [n, w, h] of [['mac', 1440, 900], ['phone', 402, 874], ['pad', 820, 1100]]) await test('every section shows at ' + n + ' size', async () => {
    await go('/', w, h); await until(`$('.Lh0') && sc`, 'landing'); await wait(3000); await shot(n + '-0hero');
    for (const [i, id, q] of [[1, 'plan', .2], [2, 'plan', .97], [3, 'focus', .02], [4, 'focus', .55], [5, 'focus', .97], [6, 'app', .6], [7, 'more', .1], [8, 'more', .72], [9, 'rout', .3], [10, 'rout', .9], [11, 'len', .6], [12, 'eve', .1], [13, 'eve', .95]]) { await spot(id, q); await wait(id === 'app' ? 3500 : 2300); await shot(n + '-' + i + id); }
    assert.equal(await js(`return document.documentElement.scrollWidth - innerWidth`), 0);
  });
  await test('pressing it says how to open the app the first time', async () => {
    await js(`document.addEventListener('click',e=>{if(e.target.closest('a[href*="/releases/"]'))e.preventDefault()}); $('.Lhrow .Lbt1').click(); await W(300)`); assert.match(await js(`return $('.Lgot').innerText`), /Longhand for Mac is downloading[^]*Applications[^]*Open Anyway/); await shot('mac-got');
    await js(`$('.Lgot button').click(); await W(200); $('[data-get=android]').click(); await W(200)`); assert.match(await js(`return $('.Lgot').innerText`), /Android[^]*allow your browser/); await js(`$('.Lgot button').click()`);
  });
  for (const [ua, first, href] of [['Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/140 Mobile', 'Download for Android', GET + 'Longhand.apk'], ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari', 'Download', '#get'], ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140', 'Download', '#get']]) await test('the button suits the visitor: ' + ua.slice(13, 30), async () => {
    const own = win.webContents.userAgent; win.webContents.userAgent = ua; await go('/', 402, 874); await until(`$('.Lh0') && sc`, 'landing'); assert.deepEqual(await js(`const a=$('.Lhrow .Lbt1'); return [a.textContent, a.getAttribute('href')]`), [first, href]);
    if (href === '#get') { await js(`$('.Lhrow .Lbt1').click(); await W(2500)`); assert.ok(await js(`const b=$('#get').getBoundingClientRect(); return b.top>0&&b.bottom<innerHeight`), 'it goes to the downloads'); await shot('phone-get'); } win.webContents.userAgent = own;
  });
  await test('there is no browser version, only the sample', async () => {
    await win.loadURL(URL0 + '/app/').catch(() => {}); await until(`location.pathname==='${BASE}/' && sc`, 'the way back to the landing page');
    const files = fs.readdirSync(path.join(__dirname, '../website/public'), { recursive: true }); for (const gone of ['sw.js', 'manifest.webmanifest', 'app/phone.js']) assert.ok(!files.includes(gone), gone);
  });
  await test('the app on the page is a sample that never touches saved data', async () => {
    const mine = '{"v":1,"items":[{"name":"My secret plan"}]}'; await js(`localStorage.setItem('longhand-data',${JSON.stringify(mine)}); localStorage.setItem('longhand-theme','light')`);
    await go('/', 1440, 900); await until('sc', 'landing'); await spot('app', .6); await until('A && A.w', 'demo'); await wait(1500);
    const r = await js(`const has=A.state.items.some(x=>/secret/.test(x.name)), n=A.state.items.length, th=A.state.theme, lt=!!fr.contentDocument.querySelector('.tlt'); A.addText('Demo task today at 12:00'); A.setTheme('dark'); A.ownData(); await W(500); return {has,n,th,lt,own:localStorage.getItem('longhand-own'),theme:localStorage.getItem('longhand-theme'),data:localStorage.getItem('longhand-data')}`);
    assert.equal(r.has, false); assert.ok(r.n > 20); assert.equal(r.th, 'dark'); assert.ok(r.lt, 'window buttons'); assert.equal(r.own, null); assert.equal(r.theme, 'light'); assert.equal(r.data, mine);
  });
  await test('the page scrolls on past the app, and the window resizes', async () => {
    await spot('app', .6); await wait(1500); const y = await js('return sc.scrollTop'); for (let i = 0; i < 12; i++) { win.webContents.sendInputEvent({ type: 'mouseWheel', x: 720, y: 450, deltaX: 0, deltaY: -120, canScroll: true }); await wait(40); } await wait(600);
    assert.ok(await js('return sc.scrollTop') > y + 300, 'stuck at ' + y);
    await spot('app', .6); await wait(1200); await js(`[...document.querySelectorAll('.Lahd button')].find(b=>b.textContent==='iPhone').click()`); await wait(1800); assert.equal(await js('return A.state.nar'), true); await shot('mac-6app-phone');
  });
  await test('Reduce animation is shared with the app on the page', async () => { const r = await js(`$('.Lmo').click(); await W(500); const a=[$('.Lls').dataset.calm, A.still()]; $('.Lmo').click(); await W(500); return a.concat($('.Lls').dataset.calm, A.still())`); assert.deepEqual(r, ['y', true, 'n', false]); });
  await test('times follow the visitor\'s clock', async () => { await until(`$('[data-clock]').textContent`, 'the page clock'); const r = await js(`return [$('[data-clock]').textContent, $('.Lrob>span').textContent, !!new Intl.DateTimeFormat(undefined,{hour:'numeric'}).resolvedOptions().hour12]`); for (const x of r.slice(0, 2)) assert.equal(/[AP]M$/.test(x), r[2], x); });
  await test('no page errors', async () => assert.deepEqual([...new Set(errors)], []));
  srv.kill(); console.log(fails ? fails + ' failed' : 'All website tests passed'); app.exit(fails ? 1 : 0);
});
