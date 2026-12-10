import { offlineOutboxService } from './offlineOutboxService';
import type { QueuedPermitRecord } from './offlineDb';
import { permitCreateApi } from '../api/modules/permitCreate.api';
import { isolationApi } from '../api/modules/isolation.api';
import { attachmentApi } from '../api/modules/attachment.api';
import { sitePermitApi } from '../api/modules/sitePermit.api';
import { notifyPermitMutated } from '../api/modules/permitCacheInvalidator';
import { isNetworkUnreachableError } from './offlineNetwork';

export interface SyncReplayResult {
  synced: QueuedPermitRecord[];
  failed: QueuedPermitRecord[];
  authRequired: boolean;
  networkInterrupted: boolean;
  warnings: string[];
}

export interface SyncReplayCallbacks {
  onItemProgress?: (localId: string, step: string) => void;
  onAuthRequired?: () => void;
}

let inFlightSyncPromise: Promise<SyncReplayResult> | null = null;

function notifyBroadcast(type: string): void {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('ptw_offline_sync');
      ch.postMessage({ type, at: Date.now() });
      ch.close();
    }
  } catch {
    // ignore unsupported BroadcastChannel
  }
}

function isAuthError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const status = (err as { response?: { status?: number } }).response?.status;
  if (status === 401 || status === 403) return true;
  const msg = String((err as { message?: string }).message || '').toLowerCase();
  return msg.includes('csrf') || msg.includes('sign in') || msg.includes('unauthorized');
}

/**
 * Resets any records left stuck in 'SYNCING' (e.g. if the browser closed/refreshed mid-POST)
 * back to 'QUEUED' so duplicate pre-check + replay can recover them safely.
 */
export async function recoverInterruptedSyncingItems(): Promise<number> {
  if (inFlightSyncPromise) return 0;
  const all = await offlineOutboxService.listAll();
  const stuck = all.filter((item) => item.status === 'SYNCING');
  for (const item of stuck) {
    await offlineOutboxService.updateStatus(item.localId, 'QUEUED', {
      lastError: 'Previous sync was interrupted; ready to retry.'
    });
  }
  return stuck.length;
}

/**
 * Sequentially replays QUEUED (and optionally retried FAILED) offline permits to SAP Gateway.
 * Guarded by an in-memory mutex so two clicks or tabs cannot submit duplicates.
 */
export async function syncQueuedPermits(
  options?: {
    includeFailed?: boolean;
    onlyLocalId?: string;
    callbacks?: SyncReplayCallbacks;
  }
): Promise<SyncReplayResult> {
  if (inFlightSyncPromise) {
    return inFlightSyncPromise;
  }

  inFlightSyncPromise = runSyncReplay(options).finally(() => {
    inFlightSyncPromise = null;
  });
  return inFlightSyncPromise;
}

async function runSyncReplay(options?: {
  includeFailed?: boolean;
  onlyLocalId?: string;
  callbacks?: SyncReplayCallbacks;
}): Promise<SyncReplayResult> {
  const result: SyncReplayResult = {
    synced: [],
    failed: [],
    authRequired: false,
    networkInterrupted: false,
    warnings: []
  };

  const all = await offlineOutboxService.listAll();
  const candidates = all.filter((item) => {
    if (options?.onlyLocalId && item.localId !== options.onlyLocalId) return false;
    if (item.status === 'QUEUED') return true;
    if (options?.includeFailed && item.status === 'FAILED') return true;
    return false;
  });

  if (candidates.length === 0) return result;

  for (const item of candidates) {
    options?.callbacks?.onItemProgress?.(item.localId, 'Checking prerequisites...');
    await offlineOutboxService.updateStatus(item.localId, 'SYNCING');

    try {
      // 1. Stale Isolation Guard: verify linked IsolationNo is not already normalized/closed
      const isoNo = (item.payload.IsolationNo || '').trim();
      const isoReq = item.payload.IsolationRequired === 'X' || item.payload.IsolationRequired === 'Y';
      if (isoReq && isoNo) {
        try {
          const liveIsos = await isolationApi.list({ status: 'ALL', forceRefresh: true });
          const matchedIso = liveIsos.find((i) => i.IsolationNo.trim() === isoNo);
          if (matchedIso) {
            const isoStatus = (matchedIso.Status || '').trim().toUpperCase();
            if (isoStatus === 'NORM' || isoStatus === 'CANC' || isoStatus === 'CLSD') {
              throw new Error(
                `Linked isolation ${isoNo} is already ${isoStatus}. Update the permit before syncing.`
              );
            }
          }
        } catch (isoErr: any) {
          if (isoErr?.message?.includes('Linked isolation')) {
            throw isoErr;
          }
          // Non-fatal if list query fails transiently; continue to SAP create validation
        }
      }

      // 2. Duplicate Pre-Check if prior attempt was interrupted
      let createdPermitNo = '';
      if (item.payload.Aufnr || item.payload.Qmnum) {
        try {
          const existingList = await sitePermitApi.list({
            plant: item.plant || undefined,
            top: 25
          });
          const match = existingList.find(
            (p) =>
              p.Ernam?.trim().toUpperCase() === item.userId.trim().toUpperCase() &&
              (item.payload.Qmnum ? p.Qmnum?.trim() === item.payload.Qmnum.trim() : p.Aufnr?.trim() === item.payload.Aufnr.trim()) &&
              p.ValidFromD === item.payload.ValidFromD &&
              p.ValidFromT === item.payload.ValidFromT &&
              p.JobDesc?.trim() === item.payload.JobDesc?.trim()
          );
          if (match?.Permit_No) {
            createdPermitNo = match.Permit_No;
            result.warnings.push(`${item.localId}: Matched existing SAP permit ${createdPermitNo}.`);
          }
        } catch {
          // Proceed normally if pre-check query unavailable
        }
      }

      // 3. Create Permit in SAP
      if (!createdPermitNo) {
        options?.callbacks?.onItemProgress?.(item.localId, 'Creating permit in SAP...');
        const response = await permitCreateApi.createPermitDeepInsert(item.payload, item.prepareOptions);
        createdPermitNo = response.Permit_No;
      }

      // 4. Link Isolation if applicable (non-fatal warning on failure)
      if (isoReq && isoNo && createdPermitNo) {
        try {
          options?.callbacks?.onItemProgress?.(item.localId, `Linking isolation ${isoNo}...`);
          await isolationApi.update(isoNo, { PermitNo: createdPermitNo });
        } catch (linkErr: any) {
          result.warnings.push(
            `${createdPermitNo}: Permit created, but linking isolation ${isoNo} needs follow-up (${linkErr?.message || 'error'}).`
          );
        }
      }

      // 5. Upload Queued DMS Attachment Blobs
      if (item.attachmentCount > 0 && createdPermitNo) {
        const files = await offlineOutboxService.getAttachments(item.localId);
        if (files.length > 0) {
          options?.callbacks?.onItemProgress?.(
            item.localId,
            `Uploading ${files.length} attachment(s) to ${createdPermitNo}...`
          );
          const uploadRes = await attachmentApi.uploadAndLinkMultipleFiles(files, 'PERMIT', createdPermitNo);
          if (uploadRes.failed.length > 0) {
            result.warnings.push(
              `${createdPermitNo}: ${uploadRes.failed.length} attachment(s) failed to upload.`
            );
          }
        }
      }

      // 6. Mark SYNCED + cleanup blobs + invalidate caches
      const syncedRecord = await offlineOutboxService.updateStatus(item.localId, 'SYNCED', {
        sapPermitNo: createdPermitNo,
        lastError: undefined
      });
      if (syncedRecord) result.synced.push(syncedRecord);
      notifyPermitMutated(createdPermitNo);
      notifyBroadcast('SYNCED');
    } catch (err: any) {
      if (isAuthError(err)) {
        await offlineOutboxService.updateStatus(item.localId, 'QUEUED', {
          lastError: 'SAP authentication required before syncing.'
        });
        result.authRequired = true;
        options?.callbacks?.onAuthRequired?.();
        break;
      }

      if (isNetworkUnreachableError(err)) {
        await offlineOutboxService.updateStatus(item.localId, 'QUEUED', {
          lastError: 'Connection lost during sync. Kept queued for retry.'
        });
        result.networkInterrupted = true;
        break;
      }

      const errMsg = err?.message || 'SAP rejected permit payload.';
      const failedRecord = await offlineOutboxService.updateStatus(item.localId, 'FAILED', {
        lastError: errMsg
      });
      if (failedRecord) result.failed.push(failedRecord);
    }
  }

  return result;
}
