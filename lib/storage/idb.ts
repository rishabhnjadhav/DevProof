import { IDB_NAME, IDB_STORE } from "@/lib/constants";

let databasePromise: Promise<IDBDatabase | null> | null = null;

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(IDB_NAME, 1);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });

  return databasePromise;
}

function fallbackKey(key: string): string {
  return `devproof.fallback.${key}`;
}

export async function storageGet<T>(key: string): Promise<T | null> {
  const db = await openDatabase();
  if (!db) {
    if (typeof localStorage === "undefined") return null;
    try {
      const raw = localStorage.getItem(fallbackKey(key));
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  return new Promise((resolve) => {
    try {
      const transaction = db.transaction(IDB_STORE, "readonly");
      const request = transaction.objectStore(IDB_STORE).get(key);
      request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
      request.onerror = () => resolve(null);
      transaction.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function storageSet(key: string, value: unknown): Promise<void> {
  const db = await openDatabase();
  if (!db) {
    if (typeof localStorage === "undefined") throw new Error("Browser storage is unavailable.");
    localStorage.setItem(fallbackKey(key), JSON.stringify(value));
    return;
  }

  await new Promise<void>((resolve, reject) => {
    try {
      const transaction = db.transaction(IDB_STORE, "readwrite");
      transaction.objectStore(IDB_STORE).put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save to IndexedDB."));
      transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted."));
    } catch (error) {
      reject(error instanceof Error ? error : new Error("Could not save to IndexedDB."));
    }
  });
}

export async function storageDelete(key: string): Promise<void> {
  const db = await openDatabase();
  if (!db) {
    if (typeof localStorage !== "undefined") localStorage.removeItem(fallbackKey(key));
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const transaction = db.transaction(IDB_STORE, "readwrite");
      transaction.objectStore(IDB_STORE).delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
      transaction.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearFallbackStorage(): Promise<void> {
  if (typeof localStorage === "undefined") return;
  const keys: string[] = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key?.startsWith("devproof.fallback.")) keys.push(key);
  }
  keys.forEach((key) => localStorage.removeItem(key));
}
