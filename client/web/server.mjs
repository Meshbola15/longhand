// A small static server with no dependencies. Hosts set PORT.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
const ROOT = fileURLToPath(new URL('./public', import.meta.url)), PORT = +process.env.PORT || 4173, zipped = new Map();
const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.m4a': 'audio/mp4', '.dmg': 'application/x-apple-diskimage', '.apk': 'application/vnd.android.package-archive' };
const HEAD = Object.fromEntries((await readFile(join(ROOT, '_headers'), 'utf8')).split('\n').slice(1).filter(l => l.includes(':')).map(l => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
createServer(async (q, s) => {
  if (q.method !== 'GET' && q.method !== 'HEAD') return s.writeHead(405).end();
  try {
    let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p === '/app') return s.writeHead(308, { ...HEAD, Location: '/app/' }).end(); if (p.endsWith('/')) p += 'index.html';
    const f = normalize(join(ROOT, p)), t = TYPE[extname(f)]; if (!f.startsWith(ROOT + sep) || !t) throw 0;
    let body = await readFile(f); const h = { ...HEAD, 'Content-Type': t, Vary: 'Accept-Encoding' };
    if (/text|json/.test(t) && /\bgzip\b/.test(q.headers['accept-encoding'] || '')) { const { mtimeMs } = await stat(f); let z = zipped.get(f); if (!z || z.mtimeMs !== mtimeMs) zipped.set(f, z = { mtimeMs, body: gzipSync(body) }); body = z.body; h['Content-Encoding'] = 'gzip'; } // a rebuilt file is zipped again
    s.writeHead(200, { ...h, 'Content-Length': body.length }).end(q.method === 'HEAD' ? undefined : body);
  } catch { s.writeHead(404, { ...HEAD, 'Content-Type': 'text/plain' }).end('Not found'); }
}).listen(PORT, () => console.log('Longhand is at http://localhost:' + PORT));
