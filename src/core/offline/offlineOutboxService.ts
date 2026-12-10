import {
  getOfflineStorageAdapter,
  type OutboxAttachmentRecord,
  type OutboxStatus,
  type QueuedPermitRecord
} from './offlineDb';
import { preparePermitCreate, type PreparePermitCreateOptions } from '../api/modules/permitCreate.validation';
import type { PermitDeepInsertPayload } from '../types/ptw.types';

type OutboxListener = () => void;
const listeners = new Set<OutboxListener>();

function emitOutboxChanged(): void {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore subscriber errors
    }
  });
}

function generateClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

async function nextLocalId(): Promise<string> {
  const existing = await offlineOutboxService.listAll();
  let maxNum = 0;
  for (const row of existing) {
    const match = /^OFFLINE-(\d+)$/.exec(row.localId);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `OFFLINE-${String(maxNum + 1).padStart(3, '0')}`;
}

export function deriveReferenceKey(payload: PermitDeepInsertPayload): string | undefined {
  const qmnum = (payload.Qmnum || '').trim();
  if (qmnum) return `NOTIFICATION:${qmnum}`;
  const aufnr = (payload.Aufnr || '').trim();
  if (aufnr && aufnr.toUpperCase() !== 'BLANK PERMIT') return `ORDER:${aufnr}`;
  return undefined;
}

export interface QueuePermitInput {
  userId: string;
  payload: PermitDeepInsertPayload;
  prepareOptions?: PreparePermitCreateOptions;
  attachments?: File[];
  existingLocalId?: string;
}

export const offlineOutboxService = {
  subscribe(listener: OutboxListener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  async listAll(): Promise<QueuedPermitRecord[]> {
    const adapter = getOfflineStorageAdapter();
    const rows = await adapter.getAll<QueuedPermitRecord>('permit_outbox');
    return rows.sort((a, b) => a.createdAt - b.createdAt);
  },

  async getByLocalId(localId: string): Promise<QueuedPermitRecord | null> {
    return getOfflineStorageAdapter().get<QueuedPermitRecord>('permit_outbox', localId);
  },

  async getByReferenceKey(referenceKey: string): Promise<QueuedPermitRecord | null> {
    if (!referenceKey) return null;
    const rows = await this.listAll();
    return (
      rows.find(
        (r) =>
          r.referenceKey === referenceKey &&
          (r.status === 'QUEUED' || r.status === 'SYNCING' || r.status === 'FAILED')
      ) || null
    );
  },

  async getPendingCount(): Promise<number> {
    const rows = await this.listAll();
    return rows.filter((r) => r.status === 'QUEUED' || r.status === 'FAILED' || r.status === 'SYNCING').length;
  },

  async getAttachments(localId: string): Promise<File[]> {
    const adapter = getOfflineStorageAdapter();
    const rows = await adapter.getAllByIndex<OutboxAttachmentRecord>('outbox_attachments', 'localId', localId);
    rows.sort((a, b) => a.id.localeCompare(b.id));
    return rows.map((rec) => {
      if (typeof File !== 'undefined') {
        return new File([rec.blob], rec.fileName, { type: rec.mimeType || 'application/octet-stream' });
      }
      // Fallback for non-File Node environments
      return Object.assign(rec.blob, { name: rec.fileName }) as unknown as File;
    });
  },

  /**
   * Validates the permit synchronously via preparePermitCreate before persisting
   * payload and attachment blobs to IndexedDB.
   */
  async queuePermit(input: QueuePermitInput): Promise<QueuedPermitRecord> {
    const prepareOptions = input.prepareOptions || {};
    // Ensure invalid permits can never enter the offline outbox
    preparePermitCreate(input.payload, prepareOptions);

    const adapter = getOfflineStorageAdapter();
    const now = Date.now();
    const existing = input.existingLocalId ? await this.getByLocalId(input.existingLocalId) : null;
    const localId = existing?.localId || (await nextLocalId());
    const files = input.attachments || [];

    // Replace existing attachment blobs for this localId
    const oldAtts = await adapter.getAllByIndex<OutboxAttachmentRecord>('outbox_attachments', 'localId', localId);
    for (const old of oldAtts) {
      await adapter.delete('outbox_attachments', old.id);
    }
    if (files.length > 0) {
      const attRecords: OutboxAttachmentRecord[] = files.map((file, index) => ({
        id: `${localId}:${String(index).padStart(4, '0')}`,
        localId,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size || 0,
        blob: file
      }));
      await adapter.putMany('outbox_attachments', attRecords);
    }

    const record: QueuedPermitRecord = {
      localId,
      clientRequestId: existing?.clientRequestId || generateClientRequestId(),
      status: 'QUEUED',
      userId: input.userId,
      plant: (input.payload.Werks || '').trim(),
      referenceKey: deriveReferenceKey(input.payload),
      title: (input.payload.JobDesc || input.payload.Ktext || input.payload.Qmtxt || localId).trim().slice(0, 80),
      payload: input.payload,
      prepareOptions,
      attachmentCount: files.length,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      lastError: undefined
    };

    await adapter.put('permit_outbox', record);
    emitOutboxChanged();
    return record;
  },

  async updateStatus(
    localId: string,
    status: OutboxStatus,
    extra?: { sapPermitNo?: string; lastError?: string }
  ): Promise<QueuedPermitRecord | null> {
    const adapter = getOfflineStorageAdapter();
    const current = await this.getByLocalId(localId);
    if (!current) return null;
    const updated: QueuedPermitRecord = {
      ...current,
      status,
      updatedAt: Date.now(),
      ...(extra?.sapPermitNo !== undefined ? { sapPermitNo: extra.sapPermitNo } : {}),
      lastError: extra?.lastError
    };
    await adapter.put('permit_outbox', updated);
    if (status === 'SYNCED') {
      await this.deleteAttachments(localId);
    }
    emitOutboxChanged();
    return updated;
  },

  async deleteAttachments(localId: string): Promise<void> {
    const adapter = getOfflineStorageAdapter();
    const rows = await adapter.getAllByIndex<OutboxAttachmentRecord>('outbox_attachments', 'localId', localId);
    for (const row of rows) {
      await adapter.delete('outbox_attachments', row.id);
    }
  },

  async removePermit(localId: string): Promise<void> {
    const adapter = getOfflineStorageAdapter();
    await this.deleteAttachments(localId);
    await adapter.delete('permit_outbox', localId);
    emitOutboxChanged();
  },

  async clearSyncedReceipts(): Promise<void> {
    const rows = await this.listAll();
    for (const r of rows) {
      if (r.status === 'SYNCED') {
        await this.removePermit(r.localId);
      }
    }
  }
};
