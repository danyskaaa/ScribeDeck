/** Minimal promise wrapper around IndexedDB: one database, four object stores. */

const DB_NAME = 'conceptflow'
const DB_VERSION = 3
export const STORES = { canvases: 'canvases', docs: 'docs', fonts: 'fonts', handwriting: 'handwriting' } as const
type StoreName = (typeof STORES)[keyof typeof STORES]

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORES.canvases)) db.createObjectStore(STORES.canvases, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(STORES.docs)) db.createObjectStore(STORES.docs)
      // Fonts added on this device (lib/fonts.ts), by id.
      if (!db.objectStoreNames.contains(STORES.fonts)) db.createObjectStore(STORES.fonts, { keyPath: 'id' })
      // The personal handwriting profile (lib/handwritingProfile.ts).
      if (!db.objectStoreNames.contains(STORES.handwriting)) db.createObjectStore(STORES.handwriting, { keyPath: 'id' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}

const done = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

async function store(name: StoreName, mode: IDBTransactionMode) {
  return (await openDb()).transaction(name, mode).objectStore(name)
}

export const idb = {
  async get<T>(name: StoreName, key: string): Promise<T | undefined> {
    return done((await store(name, 'readonly')).get(key)) as Promise<T | undefined>
  },
  async getAll<T>(name: StoreName): Promise<T[]> {
    return done((await store(name, 'readonly')).getAll()) as Promise<T[]>
  },
  async put(name: StoreName, value: unknown, key?: string) {
    await done((await store(name, 'readwrite')).put(value, key))
  },
  async delete(name: StoreName, key: string) {
    await done((await store(name, 'readwrite')).delete(key))
  },
}
