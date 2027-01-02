const DB_NAME = "nexora-pdf-store";
const STORE_NAME = "pdfs";
const DB_VERSION = 1;

function openPdfDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  });
}

/**
 * Stores the original PDF Blob in browser IndexedDB keyed by record ID
 * as a fast offline/fallback cache alongside MongoDB storage.
 */
export async function savePdfBlob(
  recordId: string,
  fileOrBlob: Blob
): Promise<void> {
  if (!recordId) return;
  try {
    const db = await openPdfDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(fileOrBlob, recordId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("IndexedDB write failed"));
      };
    });
  } catch {
    // Non-fatal: server /api/records/[id]/file remains primary source
  }
}

export async function getPdfBlob(recordId: string): Promise<Blob | null> {
  if (!recordId) return null;
  try {
    const db = await openPdfDb();
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(recordId);
      req.onsuccess = () => {
        db.close();
        resolve(req.result instanceof Blob ? req.result : null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error("IndexedDB read failed"));
      };
    });
  } catch {
    return null;
  }
}

export async function deletePdfBlob(recordId: string): Promise<void> {
  if (!recordId) return;
  try {
    const db = await openPdfDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(recordId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore cleanup errors
  }
}
