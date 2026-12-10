import type { SapUser, SapUserRoleScope } from '../auth/sapAuthContext';
import type { PreparePermitCreateOptions } from '../api/modules/permitCreate.validation';
import type { WorkReference } from '../api/modules/permitWorkLookup.api';
import type { WorkCenterRecord } from '../types/admin.types';
import type { SapConfigRecord, ConfigType } from '../types/config.types';
import type { SapChecklistItem } from '../types/checklist.types';
import type { SapIsolationHeader } from '../types/isolation.types';
import type { PermitDeepInsertPayload, PermitDeepInsertResponse, PermitInfoRecord } from '../types/ptw.types';

export const OFFLINE_DB_NAME = 'gfl_ptw_offline_v1';
export const OFFLINE_DB_VERSION = 1;
export const OFFLINE_SESSION_TTL_MS = 14 * 60 * 60 * 1000; // 14 hours (single shift / day)

export type OfflineStoreName =
  | 'offline_session'
  | 'work_references'
  | 'work_centers'
  | 'sap_configs'
  | 'checklists'
  | 'isolations_snapshot'
  | 'templates_snapshot'
  | 'permit_outbox'
  | 'outbox_attachments'
  | 'sync_meta';

export interface OfflineSessionRecord {
  client: string;
  userId: string;
  user: SapUser;
  roleScopes: SapUserRoleScope[];
  syncedAt: number;
  expiresAt: number;
}

export interface OfflineWorkReferenceRecord {
  key: string; // `${ReferenceSource}:${ReferenceId}`
  Plant: string;
  ReferenceSource: string;
  WorkDate: string;
  row: WorkReference;
  syncedAt: number;
}

export interface OfflineWorkCentersRecord {
  plant: string;
  records: WorkCenterRecord[];
  syncedAt: number;
}

export interface OfflineSapConfigRecord {
  configType: ConfigType | string;
  records: SapConfigRecord[];
  syncedAt: number;
}

export interface OfflineChecklistRecord {
  permitType: string;
  items: SapChecklistItem[];
  syncedAt: number;
}

export interface OfflineIsolationSnapshotRecord {
  key: string; // IsolationNo
  header: SapIsolationHeader;
  syncedAt: number;
}

export interface OfflineTemplateSnapshotRecord {
  permitNo: string;
  summary?: PermitInfoRecord;
  detail?: PermitDeepInsertResponse;
  syncedAt: number;
}

export type OutboxStatus = 'QUEUED' | 'SYNCING' | 'SYNCED' | 'FAILED';

export interface QueuedPermitRecord {
  localId: string; // e.g. OFFLINE-001
  clientRequestId: string;
  status: OutboxStatus;
  userId: string;
  plant: string;
  referenceKey?: string;
  title: string;
  payload: PermitDeepInsertPayload;
  prepareOptions: PreparePermitCreateOptions;
  attachmentCount: number;
  createdAt: number;
  updatedAt: number;
  sapPermitNo?: string;
  lastError?: string;
}

export interface OutboxAttachmentRecord {
  id: string; // `${localId}:${index}`
  localId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
}

export interface OfflineSyncMetaRecord {
  key: 'work_pack_status';
  lastSyncedAt: number;
  syncedBy: string;
  plantScope: string[];
  counts: {
    notifications: number;
    orders: number;
    workCenters: number;
    configs: number;
    checklists: number;
    isolations: number;
    templates: number;
  };
}

export interface OfflineStorageAdapter {
  get<T>(store: OfflineStoreName, key: IDBValidKey): Promise<T | null>;
  getAll<T>(store: OfflineStoreName): Promise<T[]>;
  getAllByIndex<T>(store: OfflineStoreName, indexName: string, key: IDBValidKey): Promise<T[]>;
  put<T>(store: OfflineStoreName, value: T): Promise<void>;
  putMany<T>(store: OfflineStoreName, values: T[]): Promise<void>;
  delete(store: OfflineStoreName, key: IDBValidKey): Promise<void>;
  clear(store: OfflineStoreName): Promise<void>;
  replaceAll<T>(store: OfflineStoreName, values: T[]): Promise<void>;
}

const STORE_KEY_PATHS: Record<OfflineStoreName, string> = {
  offline_session: 'client',
  work_references: 'key',
  work_centers: 'plant',
  sap_configs: 'configType',
  checklists: 'permitType',
  isolations_snapshot: 'key',
  templates_snapshot: 'permitNo',
  permit_outbox: 'localId',
  outbox_attachments: 'id',
  sync_meta: 'key'
};

const STORE_INDEX_EXTRACTORS: Record<OfflineStoreName, Record<string, (v: any) => any>> = {
  offline_session: {},
  work_references: {
    Plant: (v) => v?.Plant,
    ReferenceSource: (v) => v?.ReferenceSource,
    WorkDate: (v) => v?.WorkDate
  },
  work_centers: {},
  sap_configs: {},
  checklists: {},
  isolations_snapshot: {},
  templates_snapshot: {},
  permit_outbox: {
    status: (v) => v?.status,
    referenceKey: (v) => v?.referenceKey,
    createdAt: (v) => v?.createdAt
  },
  outbox_attachments: {
    localId: (v) => v?.localId
  },
  sync_meta: {}
};

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbAvailable()) {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const req = indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      (Object.keys(STORE_KEY_PATHS) as OfflineStoreName[]).forEach((name) => {
        if (!db.objectStoreNames.contains(name)) {
          const store = db.createObjectStore(name, { keyPath: STORE_KEY_PATHS[name] });
          const idxDefs = STORE_INDEX_EXTRACTORS[name];
          Object.keys(idxDefs).forEach((idxName) => {
            store.createIndex(idxName, idxName, { unique: false });
          });
        }
      });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open offline IndexedDB.'));
  });
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed.'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
  });
}

class NativeIndexedDbAdapter implements OfflineStorageAdapter {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private getDb(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = openOfflineDb().catch((err) => {
        this.dbPromise = null;
        throw err;
      });
    }
    return this.dbPromise;
  }

  async get<T>(storeName: OfflineStoreName, key: IDBValidKey): Promise<T | null> {
    const db = await this.getDb();
    const tx = db.transaction(storeName, 'readonly');
    const result = await reqToPromise<T | undefined>(tx.objectStore(storeName).get(key));
    return result ?? null;
  }

  async getAll<T>(storeName: OfflineStoreName): Promise<T[]> {
    const db = await this.getDb();
    const tx = db.transaction(storeName, 'readonly');
    const result = await reqToPromise<T[]>(tx.objectStore(storeName).getAll());
    return Array.isArray(result) ? result : [];
  }

  async getAllByIndex<T>(storeName: OfflineStoreName, indexName: string, key: IDBValidKey): Promise<T[]> {
    const db = await this.getDb();
    const tx = db.transaction(storeName, 'readonly');
    const index = tx.objectStore(storeName).index(indexName);
    const result = await reqToPromise<T[]>(index.getAll(key));
    return Array.isArray(result) ? result : [];
  }

  async put<T>(storeName: OfflineStoreName, value: T): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    await txDone(tx);
  }

  async putMany<T>(storeName: OfflineStoreName, values: T[]): Promise<void> {
    if (values.length === 0) return;
    const db = await this.getDb();
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const v of values) store.put(v);
    await txDone(tx);
  }

  async delete(storeName: OfflineStoreName, key: IDBValidKey): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    await txDone(tx);
  }

  async clear(storeName: OfflineStoreName): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    await txDone(tx);
  }

  async replaceAll<T>(storeName: OfflineStoreName, values: T[]): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.clear();
    for (const v of values) store.put(v);
    await txDone(tx);
  }
}

/** In-memory adapter for Node unit tests and environments without IndexedDB. */
export function createMemoryOfflineAdapter(): OfflineStorageAdapter {
  const stores = new Map<OfflineStoreName, Map<string, any>>();
  (Object.keys(STORE_KEY_PATHS) as OfflineStoreName[]).forEach((name) => {
    stores.set(name, new Map());
  });

  const getStore = (name: OfflineStoreName) => {
    let s = stores.get(name);
    if (!s) {
      s = new Map();
      stores.set(name, s);
    }
    return s;
  };

  return {
    async get<T>(store: OfflineStoreName, key: IDBValidKey): Promise<T | null> {
      return (getStore(store).get(String(key)) as T) ?? null;
    },
    async getAll<T>(store: OfflineStoreName): Promise<T[]> {
      return Array.from(getStore(store).values()) as T[];
    },
    async getAllByIndex<T>(store: OfflineStoreName, indexName: string, key: IDBValidKey): Promise<T[]> {
      const extractor = STORE_INDEX_EXTRACTORS[store]?.[indexName];
      if (!extractor) return [];
      return Array.from(getStore(store).values()).filter((v) => extractor(v) === key) as T[];
    },
    async put<T>(store: OfflineStoreName, value: T): Promise<void> {
      const kp = STORE_KEY_PATHS[store];
      const key = String((value as any)[kp]);
      getStore(store).set(key, value);
    },
    async putMany<T>(store: OfflineStoreName, values: T[]): Promise<void> {
      const kp = STORE_KEY_PATHS[store];
      const map = getStore(store);
      for (const value of values) {
        map.set(String((value as any)[kp]), value);
      }
    },
    async delete(store: OfflineStoreName, key: IDBValidKey): Promise<void> {
      getStore(store).delete(String(key));
    },
    async clear(store: OfflineStoreName): Promise<void> {
      getStore(store).clear();
    },
    async replaceAll<T>(store: OfflineStoreName, values: T[]): Promise<void> {
      const map = getStore(store);
      map.clear();
      const kp = STORE_KEY_PATHS[store];
      for (const value of values) {
        map.set(String((value as any)[kp]), value);
      }
    }
  };
}

let activeAdapter: OfflineStorageAdapter = isIndexedDbAvailable()
  ? new NativeIndexedDbAdapter()
  : createMemoryOfflineAdapter();

export function setOfflineStorageAdapter(adapter: OfflineStorageAdapter): void {
  activeAdapter = adapter;
}

export function getOfflineStorageAdapter(): OfflineStorageAdapter {
  return activeAdapter;
}

export const offlineDb = {
  async saveSession(session: OfflineSessionRecord): Promise<void> {
    await activeAdapter.put('offline_session', session);
  },

  async getValidSession(client: string, nowMs = Date.now()): Promise<OfflineSessionRecord | null> {
    try {
      const record = await activeAdapter.get<OfflineSessionRecord>('offline_session', client);
      if (!record) return null;
      if (record.expiresAt <= nowMs) {
        await activeAdapter.delete('offline_session', client);
        return null;
      }
      return record;
    } catch {
      return null;
    }
  },

  async replaceWorkReferences(rows: OfflineWorkReferenceRecord[]): Promise<void> {
    await activeAdapter.replaceAll('work_references', rows);
  },

  async getAllWorkReferences(): Promise<OfflineWorkReferenceRecord[]> {
    try {
      return await activeAdapter.getAll<OfflineWorkReferenceRecord>('work_references');
    } catch {
      return [];
    }
  },

  async saveWorkCenters(plant: string, records: WorkCenterRecord[], syncedAt = Date.now()): Promise<void> {
    const cleanPlant = (plant || '').trim().toUpperCase() || 'ALL';
    await activeAdapter.put<OfflineWorkCentersRecord>('work_centers', {
      plant: cleanPlant,
      records,
      syncedAt
    });
  },

  async getWorkCenters(plant?: string): Promise<WorkCenterRecord[] | null> {
    try {
      const cleanPlant = (plant || '').trim().toUpperCase() || 'ALL';
      const exact = await activeAdapter.get<OfflineWorkCentersRecord>('work_centers', cleanPlant);
      if (exact) return exact.records;
      const all = await activeAdapter.get<OfflineWorkCentersRecord>('work_centers', 'ALL');
      if (all) {
        return cleanPlant === 'ALL'
          ? all.records
          : all.records.filter((r) => (r.Plant || '').trim().toUpperCase() === cleanPlant);
      }
      return null;
    } catch {
      return null;
    }
  },

  async saveConfig(configType: ConfigType | string, records: SapConfigRecord[], syncedAt = Date.now()): Promise<void> {
    await activeAdapter.put<OfflineSapConfigRecord>('sap_configs', { configType, records, syncedAt });
  },

  async getConfig(configType: ConfigType | string): Promise<SapConfigRecord[] | null> {
    try {
      const rec = await activeAdapter.get<OfflineSapConfigRecord>('sap_configs', configType);
      return rec ? rec.records : null;
    } catch {
      return null;
    }
  },

  async saveChecklist(permitType: string, items: SapChecklistItem[], syncedAt = Date.now()): Promise<void> {
    await activeAdapter.put<OfflineChecklistRecord>('checklists', {
      permitType: permitType.trim().toUpperCase(),
      items,
      syncedAt
    });
  },

  async getChecklist(permitType: string): Promise<SapChecklistItem[] | null> {
    try {
      const rec = await activeAdapter.get<OfflineChecklistRecord>('checklists', permitType.trim().toUpperCase());
      return rec ? rec.items : null;
    } catch {
      return null;
    }
  },

  async replaceIsolationsSnapshot(headers: SapIsolationHeader[], syncedAt = Date.now()): Promise<void> {
    const records: OfflineIsolationSnapshotRecord[] = headers.map((header) => ({
      key: header.IsolationNo,
      header,
      syncedAt
    }));
    await activeAdapter.replaceAll('isolations_snapshot', records);
  },

  async getIsolationsSnapshot(): Promise<SapIsolationHeader[]> {
    try {
      const rows = await activeAdapter.getAll<OfflineIsolationSnapshotRecord>('isolations_snapshot');
      return rows.map((r) => r.header);
    } catch {
      return [];
    }
  },

  async replaceTemplatesSnapshot(items: OfflineTemplateSnapshotRecord[]): Promise<void> {
    await activeAdapter.replaceAll('templates_snapshot', items);
  },

  async getTemplatesSnapshot(): Promise<OfflineTemplateSnapshotRecord[]> {
    try {
      return await activeAdapter.getAll<OfflineTemplateSnapshotRecord>('templates_snapshot');
    } catch {
      return [];
    }
  },

  async saveSyncMeta(meta: OfflineSyncMetaRecord): Promise<void> {
    await activeAdapter.put('sync_meta', meta);
  },

  async getSyncMeta(): Promise<OfflineSyncMetaRecord | null> {
    try {
      return await activeAdapter.get<OfflineSyncMetaRecord>('sync_meta', 'work_pack_status');
    } catch {
      return null;
    }
  },

  async clearReadCachesAndSession(): Promise<void> {
    const stores: OfflineStoreName[] = [
      'offline_session',
      'work_references',
      'work_centers',
      'sap_configs',
      'checklists',
      'isolations_snapshot',
      'templates_snapshot',
      'sync_meta'
    ];
    await Promise.all(stores.map((s) => activeAdapter.clear(s).catch(() => undefined)));
  },

  async clearAllOfflineData(): Promise<void> {
    await Promise.all(
      (Object.keys(STORE_KEY_PATHS) as OfflineStoreName[]).map((s) =>
        activeAdapter.clear(s).catch(() => undefined)
      )
    );
  }
};
