import type { Decision } from "../export/decision.ts";

/** Decisions live in IndexedDB (falls back to memory when unavailable). */
const DB = "playdiff";
const STORE = "decisions";
const memory = new Map<string, Decision>();

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export async function saveDecision(d: Decision): Promise<void> {
  memory.set(d.id, d);
  const db = await open();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(d);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function loadDecisions(adapterId: string): Promise<Decision[]> {
  const db = await open();
  if (!db) return [...memory.values()].filter((d) => d.adapter.id === adapterId);
  return new Promise((resolve) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => resolve((req.result as Decision[]).filter((d) => d.adapter.id === adapterId).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)));
    req.onerror = () => resolve([]);
  });
}

export async function clearDecisions(adapterId: string): Promise<void> {
  for (const [k, d] of memory) if (d.adapter.id === adapterId) memory.delete(k);
  const db = await open();
  if (!db) return;
  const all = await loadDecisions(adapterId);
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, "readwrite");
    for (const d of all) tx.objectStore(STORE).delete(d.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

const SESSION_KEY = "playdiff.session.v1";

export function loadSession<T>(appId: string): T | null {
  try {
    const raw = localStorage.getItem(`${SESSION_KEY}.${appId}`);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function saveSession(appId: string, value: unknown): void {
  try {
    localStorage.setItem(`${SESSION_KEY}.${appId}`, JSON.stringify(value));
  } catch {
    /* storage full or disabled: the session simply is not persisted */
  }
}

export function clearSession(appId: string): void {
  try {
    localStorage.removeItem(`${SESSION_KEY}.${appId}`);
  } catch {
    /* ignore */
  }
}
