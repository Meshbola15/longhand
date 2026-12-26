// Copies the app into www/ and bundles the native bridge. Capacitor and the Mac app both load www/.
import { build } from 'esbuild';
import { cp, rm, mkdir, readFile, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
await rm('www', { recursive: true, force: true });
await mkdir('www');
await cp('src', 'www', { recursive: true, filter: f => !f.endsWith('native.js') });
await build({ entryPoints: ['src/native.js'], bundle: true, format: 'iife', target: ['chrome111', 'safari16.4'], minify: true, outfile: 'www/native.js' });
// Accounts and sync on phones. The project's address and its public key come from ../server/.env, as in the Mac's server.
const env = await readFile('../server/.env', 'utf8').then(parseEnv, () => ({})), key = env.SUPABASE_PUBLISHABLE_KEY ?? '';
if (key && !key.startsWith('sb_publishable_')) throw new Error('SUPABASE_PUBLISHABLE_KEY in server/.env is not a publishable key. Phones would ship it, so the build stops.');
await build({ entryPoints: ['../server/src/phone.js'], bundle: true, format: 'iife', globalName: 'LHPhone', target: ['chrome111', 'safari16.4'], minify: true, outfile: 'www/phone.js', define: { 'process.env.SUPABASE_URL': JSON.stringify(env.SUPABASE_URL ?? ''), 'process.env.SUPABASE_PUBLISHABLE_KEY': JSON.stringify(key) } });
// The Mac's widgets draw with the app's own sparks and sky, copied in here so there is only one version of each
const src = await readFile('src/index.html', 'utf8'), cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error('widgets: cannot find ' + a); return src.slice(i, j); };
const wid = await readFile('src/widgets.html', 'utf8'), slot = /\/\* SHARED:.*\*\//; if (!slot.test(wid)) throw new Error('widgets.html has no SHARED slot');
await writeFile('www/widgets.html', wid.replace(slot, () => cut('// One spark is one second.', '// Rain, waves and a low hum') + cut('// The world behind the app', "const MO = ['January'")));
console.log('Built www/');

// The website: a landing page at / with the downloads, and the sample inside it at /app/?demo. Deploy the website/ folder.
import { constants, existsSync } from 'node:fs';
await rm('website', { recursive: true, force: true });
await cp('www', 'website/public/app', { recursive: true, filter: f => !/\.caf$|widgets\.html$|phone\.js$/.test(f) }); // the iPhone alarm sounds, the Mac widgets and phone sync
await cp('web', 'website/public', { recursive: true, filter: f => !f.endsWith('server.mjs') });
await cp('web/server.mjs', 'website/server.mjs');
await writeFile('website/package.json', JSON.stringify({ name: 'longhand-website', private: true, type: 'module', engines: { node: '>=20' }, scripts: { start: 'node server.mjs' } }, null, 2) + '\n');
// `npm run release:mac` and `npm run release:android` put these here
for (const f of ['Longhand.dmg', 'Longhand.apk']) if (existsSync('downloads/' + f)) await cp('downloads/' + f, 'website/public/downloads/' + f, { mode: constants.COPYFILE_FICLONE }); else console.log('  The website has no ' + f + ' yet');
console.log('Built website/');
