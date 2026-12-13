/**
 * Local storage (Phase 1–2): IndexedDB, with an in-memory fallback when the
 * browser blocks storage (private windows, sandboxed frames). In fallback
 * mode nothing persists across reloads and the UI says so.
 * - `projects`: project manifests (the same JSON as sri-project.json).
 * - `assets`: ORIGINAL imported bytes, stored unmodified, keyed by asset id.
 * - `exports`: export history (for the dashboard).
 * The native desktop build replaces this with the project folder + SQLite
 * described in DATABASE_SCHEMA.md; the interface below stays the same.
 */
import { parseProject } from '../core/manifest';
import type { Project } from '../core/types';

const DB_NAME = 'sri';
const DB_VERSION = 1;

export interface StoredAsset {
  id: string;
  fileName: string;
  bytes: ArrayBuffer;
  sha256: string;
}

export interface ExportRecord {
  id: string;
  projectId: string;
  projectName: string;
  fileName: string;
  format: string;
  sampleRate: number;
  bitDepth: number;
  frames: number;
  bytes: number;
  peak: number;
  clippedSamples: number;
  createdAt: string;
}

type StoreName = 'projects' | 'assets' | 'exports';

let dbPromise: Promise<IDBDatabase | null> | undefined;
const memory: Record<StoreName, Map<string, unknown>> = { projects: new Map(), assets: new Map(), exports: new Map() };
export const storageState = { persistent: true };

function open(): Promise<IDBDatabase | null> {
  dbPromise ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('exports')) db.createObjectStore('exports', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  }).then((db) => {
    if (!db) storageState.persistent = false;
    return db;
  });
  return dbPromise;
}

async function run<T>(store: StoreName, mode: IDBTransactionMode, idb: (s: IDBObjectStore) => IDBRequest<T>, mem: (m: Map<string, unknown>) => T): Promise<T> {
  const db = await open();
  if (!db) return mem(memory[store]);
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = idb(t.objectStore(store));
    t.oncomplete = () => resolve(r.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error('Transaction aborted (storage full?)'));
  });
}

const put = (store: StoreName, v: { id: string }) =>
  run(store, 'readwrite', (s) => s.put(v), (m) => (m.set(v.id, v), v.id as IDBValidKey)).then(() => undefined);
const get = <T>(store: StoreName, id: string) => run<T | undefined>(store, 'readonly', (s) => s.get(id), (m) => m.get(id) as T | undefined);
const all = <T>(store: StoreName) => run<T[]>(store, 'readonly', (s) => s.getAll(), (m) => [...m.values()] as T[]);
const del = (store: StoreName, id: string) => run(store, 'readwrite', (s) => s.delete(id), (m) => void m.delete(id)).then(() => undefined);

/** Upgrade projects saved by older SRI versions (manifest migrations). */
function upgrade(p: Project): Project {
  return p.manifestVersion === undefined ? p : parseProject(JSON.stringify(p));
}

export const db = {
  ready: () => open().then(() => storageState.persistent),
  saveProject: (p: Project) => put('projects', p),
  getProject: async (id: string) => {
    const p = await get<Project>('projects', id);
    return p && upgrade(p);
  },
  listProjects: async () => {
    const ps = (await all<Project>('projects')).flatMap((p) => {
      try {
        return [upgrade(p)];
      } catch {
        return [];
      }
    });
    return ps.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  },
  deleteProject: async (p: Project) => {
    await del('projects', p.id);
    // Remove assets no other project references.
    const others = (await db.listProjects()).flatMap((x) => x.assets.map((a) => a.id));
    for (const a of p.assets) if (!others.includes(a.id)) await del('assets', a.id);
  },
  putAsset: (a: StoredAsset) => put('assets', a),
  getAsset: (id: string) => get<StoredAsset>('assets', id),
  addExport: (e: ExportRecord) => put('exports', e),
  listExports: async () => (await all<ExportRecord>('exports')).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
};
