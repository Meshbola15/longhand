// Runs the server inside the app, as a separate process, and passes the page's /api requests to it.
// If it is missing or keeps failing, the app works as before, without sync.
const { app, safeStorage, utilityProcess } = require('electron');
const fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const { Readable } = require('node:stream');

const HOME = app.isPackaged ? path.join(process.resourcesPath, 'server') : path.join(__dirname, '..', '..', 'server', 'dist');
const inData = name => path.join(app.getPath('userData'), name);
const TRIES = 5;
let child = null, ready = Promise.resolve(false), tries = 0, stopping = false;

// The sign-in is kept here, locked with a key from the Mac's Keychain. If that fails it lasts until you quit.
let session = null;
async function openSession() {
  try { return JSON.parse((await safeStorage.decryptStringAsync(fs.readFileSync(inData('session.bin')))).result); } catch (e) { if (e.code !== 'ENOENT') console.warn('[longhand] The saved sign-in could not be read:', e.message); return {}; }
}
let saving = Promise.resolve();
async function saveSession() {
  if (!Object.keys(session).length) return fs.rmSync(inData('session.bin'), { force: true });
  const locked = await safeStorage.encryptStringAsync(JSON.stringify(session));
  fs.writeFileSync(inData('session.tmp'), locked, { mode: 0o600 }); fs.renameSync(inData('session.tmp'), inData('session.bin'));
}
async function onSession(from, { id, op, key, value }) {
  session = session || openSession(); session = await session;
  if (op === 'set') session[key] = value;
  if (op === 'remove') delete session[key];
  if (op !== 'get') await (saving = saving.then(saveSession).catch(e => console.warn('[longhand] The sign-in could not be saved:', e.message)));
  from.postMessage({ type: 'session', id, value: op === 'get' ? session[key] ?? null : null });
}

function start() {
  if (!fs.existsSync(path.join(HOME, 'server.cjs'))) return;
  const own = child = utilityProcess.fork(path.join(HOME, 'server.cjs'), [JSON.stringify({ socket: inData('api.sock'), database: inData('longhand.db'), migrations: path.join(HOME, 'migrations') })], { serviceName: 'Longhand Server', stdio: 'inherit' });
  ready = new Promise(done => {
    own.on('message', m => {
      if (m.type === 'session') onSession(own, m);
      if (m.type === 'ready') { done(true); setTimeout(() => { if (child === own) tries = 0; }, 60000); }
      if (m.type === 'failed') console.error('[longhand] The server did not start:', m.message);
    });
    own.once('exit', () => {
      done(false); if (child === own) child = null;
      if (!stopping && ++tries < TRIES) setTimeout(start, 1000 * 2 ** tries);
    });
  });
}

const off = () => Response.json({ error: { code: 'no-server', message: 'The server is not running.' } }, { status: 503 });
async function forward(req) {
  if (!await ready || !child) return off();
  const url = new URL(req.url), body = req.body ? Buffer.from(await req.arrayBuffer()) : null;
  return new Promise(done => {
    const headers = body ? { 'content-type': req.headers.get('content-type') || '', 'content-length': body.length } : {};
    const r = http.request({ socketPath: inData('api.sock'), method: req.method, path: url.pathname + url.search, headers }, s => done(new Response(Readable.toWeb(s), { status: s.statusCode, headers: { 'content-type': s.headers['content-type'] || '', 'cache-control': 'no-store' } })));
    r.on('error', () => done(off())); r.end(body);
  });
}

// Lets the server finish what it is writing.
async function stop() {
  stopping = true; const own = child; if (!own) return;
  await new Promise(done => { own.once('exit', done); own.postMessage({ type: 'stop' }); setTimeout(() => { own.kill(); done(); }, 5000); });
}

module.exports = { start, stop, forward, running: () => !!child };
