/**
 * Local storage (Phase 1): IndexedDB.
 * - `projects`: project manifests (the same JSON as sri-project.json).
 * - `assets`: ORIGINAL imported bytes, stored unmodified, keyed by asset id.
 * - `exports`: export history (for the dashboard).
 * The native desktop build replaces this with the project folder + SQLite
 * described in DATABASE_SCHEMA.md; the interface below stays the same.
 */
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

let dbPromise: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('exports')) {
        const s = db.createObjectStore('exports', { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const r = fn(t.objectStore(store));
        t.oncomplete = () => resolve(r.result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error ?? new Error('Transaction aborted'));
      }),
  );
}

export const db = {
  saveProject: (p: Project) => tx('projects', 'readwrite', (s) => s.put(p)).then(() => undefined),
  getProject: (id: string) => tx<Project | undefined>('projects', 'readonly', (s) => s.get(id)),
  listProjects: async () => {
    const all = await tx<Project[]>('projects', 'readonly', (s) => s.getAll());
    return all.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  },
  deleteProject: async (p: Project) => {
    await tx('projects', 'readwrite', (s) => s.delete(p.id));
    // Remove assets no other project references.
    const others = (await db.listProjects()).flatMap((x) => x.assets.map((a) => a.id));
    for (const a of p.assets) if (!others.includes(a.id)) await tx('assets', 'readwrite', (s) => s.delete(a.id));
  },
  putAsset: (a: StoredAsset) => tx('assets', 'readwrite', (s) => s.put(a)).then(() => undefined),
  getAsset: (id: string) => tx<StoredAsset | undefined>('assets', 'readonly', (s) => s.get(id)),
  addExport: (e: ExportRecord) => tx('exports', 'readwrite', (s) => s.put(e)).then(() => undefined),
  listExports: async () => {
    const all = await tx<ExportRecord[]>('exports', 'readonly', (s) => s.getAll());
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
};
