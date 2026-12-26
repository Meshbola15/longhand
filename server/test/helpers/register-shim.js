// The build swaps better-sqlite3 for the shim. This does the same when the source
// runs straight under Node. Import it before src/store/store.js.
import { registerHooks } from 'node:module'

const shim = new URL('../../src/store/sqlite-shim.cjs', import.meta.url).href

registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'better-sqlite3' ? { url: shim, shortCircuit: true } : next(specifier, context),
})
