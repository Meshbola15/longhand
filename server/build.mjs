// Bundles the server into dist/server.cjs, with the migrations beside it.
// The app ships to people's devices, so the build stops if a secret got in.
import * as esbuild from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { parseEnv } from 'node:util'

const at = (...parts) => path.join(import.meta.dirname, ...parts)

const env = fs.existsSync(at('.env')) ? parseEnv(fs.readFileSync(at('.env'), 'utf8')) : {}
const url = env.SUPABASE_URL ?? ''
const key = env.SUPABASE_PUBLISHABLE_KEY ?? ''

const jwtRole = (jwt) => {
  try {
    return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url')).role
  } catch {
    return undefined
  }
}

function findSecrets(code) {
  const found = []
  if (key && !key.startsWith('sb_publishable_') && jwtRole(key) !== 'anon') {
    found.push('SUPABASE_PUBLISHABLE_KEY is not a publishable (or anon) key')
  }
  if (/postgres(ql)?:\/\/[^\s"'`/:@]+:[^\s"'`/@]+@/.test(code)) found.push('a database URL with a password')
  // Followed by real characters: supabase-js itself mentions the bare prefix.
  if (/sb_secret_[A-Za-z0-9_-]{8,}/.test(code)) found.push('a Supabase secret key')
  const jwts = code.match(/eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g) ?? []
  if (jwts.some((jwt) => jwtRole(jwt) === 'service_role')) found.push('a service_role key')
  if (env.DIRECT_URL && code.includes(env.DIRECT_URL)) found.push('the value of DIRECT_URL')
  return found
}

// An old bundle must not be packaged by mistake after a failed build.
fs.rmSync(at('dist'), { recursive: true, force: true })

// Phones and the website will run the core in a web view, so it must build for one.
await esbuild.build({
  entryPoints: [at('src/core/engine.js')],
  bundle: true,
  platform: 'browser',
  format: 'esm',
  write: false,
  logLevel: 'error',
})

const result = await esbuild.build({
  entryPoints: [at('src/main.js')],
  outfile: at('dist/server.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  alias: { 'better-sqlite3': at('src/store/sqlite-shim.cjs') },
  define: {
    'import.meta.url': 'importMetaUrl', // Prisma's client needs it, and CommonJS has none
    'process.env.SUPABASE_URL': JSON.stringify(url),
    'process.env.SUPABASE_PUBLISHABLE_KEY': JSON.stringify(key),
  },
  banner: { js: "const importMetaUrl = require('node:url').pathToFileURL(__filename).href;" },
  write: false,
  logLevel: 'error',
})
const [bundle] = result.outputFiles

const secrets = findSecrets(bundle.text)
if (secrets.length) {
  console.error(`Build stopped, the app would ship with: ${secrets.join('; ')}.`)
  process.exit(1)
}

fs.mkdirSync(at('dist'))
fs.writeFileSync(bundle.path, bundle.contents)
fs.cpSync(at('prisma/device/migrations'), at('dist/migrations'), { recursive: true })
console.log(`Built dist/server.cjs (${(bundle.contents.length / 1e6).toFixed(1)} MB)`)
