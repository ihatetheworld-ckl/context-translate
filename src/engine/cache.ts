import { hashString } from '@/shared/hash';
import type { ProviderId, TranslationStyle } from '@/shared/types';

const DB_NAME = 'ContextTranslateCache';
const STORE_NAME = 'entries';
const DB_VERSION = 1;
const MEMORY_LIMIT = 1500;
const IDB_LIMIT = 10000;
const TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface CacheRecord {
  key: string;
  value: string;
  updatedAt: number;
}

export function buildCacheKey(params: {
  provider: ProviderId;
  model: string;
  style: TranslationStyle;
  domain: string;
  targetLang: string;
  text: string;
}): string {
  return hashString(
    [
      params.provider,
      params.model,
      params.style,
      params.domain,
      params.targetLang,
      params.text,
    ].join('\u0000')
  );
}

export class TranslationCache {
  private memory = new Map<string, string>();
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  private getDb(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
            store.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  private touchMemory(key: string, value: string): void {
    if (this.memory.has(key)) {
      this.memory.delete(key);
    }
    this.memory.set(key, value);
    if (this.memory.size > MEMORY_LIMIT) {
      const oldest = this.memory.keys().next().value;
      if (oldest !== undefined) {
        this.memory.delete(oldest);
      }
    }
  }

  async get(key: string): Promise<string | null> {
    const memHit = this.memory.get(key);
    if (memHit !== undefined) {
      this.touchMemory(key, memHit);
      return memHit;
    }

    const db = await this.getDb();
    if (!db) return null;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => {
          const rec = req.result as CacheRecord | undefined;
          if (!rec) {
            resolve(null);
            return;
          }
          if (Date.now() - rec.updatedAt > TTL_MS) {
            resolve(null);
            return;
          }
          this.touchMemory(key, rec.value);
          resolve(rec.value);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async set(key: string, value: string): Promise<void> {
    this.touchMemory(key, value);
    const db = await this.getDb();
    if (!db) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const rec: CacheRecord = { key, value, updatedAt: Date.now() };
        store.put(rec);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });

    // Opportunistic eviction check
    void this.trimIfNeeded(db);
  }

  private async trimIfNeeded(db: IDBDatabase): Promise<void> {
    try {
      const count = await new Promise<number>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).count();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(0);
      });
      if (count <= IDB_LIMIT) return;

      const toDelete = count - IDB_LIMIT + 200;
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const index = tx.objectStore(STORE_NAME).index('updatedAt');
        let deleted = 0;
        const cursorReq = index.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor && deleted < toDelete) {
            cursor.delete();
            deleted++;
            cursor.continue();
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // ignore cleanup failures
    }
  }

  async getStats(): Promise<{ count: number }> {
    const db = await this.getDb();
    if (!db) return { count: this.memory.size };

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).count();
        req.onsuccess = () => resolve({ count: req.result });
        req.onerror = () => resolve({ count: this.memory.size });
      } catch {
        resolve({ count: this.memory.size });
      }
    });
  }

  async clear(): Promise<void> {
    this.memory.clear();
    const db = await this.getDb();
    if (!db) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}
