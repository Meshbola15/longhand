// Keeps the engine's rows and sync state in the phone's own web view (IndexedDB).
// The system may clear it when the phone is full. That is safe: the page keeps its own
// copy, and the engine compares everything again.
const done = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

export async function openBrowserStore(name = 'longhand') {
  const opening = indexedDB.open(name, 1)
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore('rows', { keyPath: 'key' })
    opening.result.createObjectStore('meta')
  }
  const db = await done(opening)

  return {
    async load() {
      const tx = db.transaction(['rows', 'meta'])
      const [rows, meta] = await Promise.all([done(tx.objectStore('rows').getAll()), done(tx.objectStore('meta').get('one'))])
      return { rows, meta: meta ?? {} }
    },

    // All or nothing: one transaction.
    write: ({ rows = [], meta }) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(['rows', 'meta'], 'readwrite')
        tx.oncomplete = () => resolve()
        tx.onabort = tx.onerror = () => reject(tx.error)
        for (const row of rows) tx.objectStore('rows').put(row)
        if (meta) tx.objectStore('meta').put(meta, 'one')
      }),
  }
}
