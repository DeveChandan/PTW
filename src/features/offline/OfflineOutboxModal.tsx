import React, { useEffect, useState } from 'react';
import {
  offlineDb,
  type OfflineSyncMetaRecord,
  type QueuedPermitRecord
} from '../../core/offline/offlineDb';
import { offlineOutboxService } from '../../core/offline/offlineOutboxService';
import { syncQueuedPermits, type SyncReplayResult } from '../../core/offline/offlineSyncEngine';
import { downloadStartOfDayWorkPack, type StartOfDaySyncProgress } from '../../core/offline/offlineSyncService';
import { useNetworkStatus } from '../../shared/hooks/useNetworkStatus';
import { toast } from '../../shared/context/ToastContext';
import type { SapUser } from '../../core/auth/sapAuthContext';

export interface OfflineOutboxModalProps {
  isOpen: boolean;
  user: SapUser | null;
  onClose: () => void;
  onEditOutboxPermit: (record: QueuedPermitRecord) => void;
  onAuthRequired: () => void;
  onSyncCompleted?: (result: SyncReplayResult) => void;
}

type OutboxTab = 'pending' | 'failed' | 'synced';

function formatTimestamp(ms: number | undefined): string {
  if (!ms) return 'Never';
  try {
    return new Date(ms).toLocaleString([], {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return String(ms);
  }
}

export const OfflineOutboxModal: React.FC<OfflineOutboxModalProps> = ({
  isOpen,
  user,
  onClose,
  onEditOutboxPermit,
  onAuthRequired,
  onSyncCompleted
}) => {
  const { isOnline, isSapReachable, checkConnection } = useNetworkStatus();
  const [records, setRecords] = useState<QueuedPermitRecord[]>([]);
  const [syncMeta, setSyncMeta] = useState<OfflineSyncMetaRecord | null>(null);
  const [activeTab, setActiveTab] = useState<OutboxTab>('pending');
  const [isSyncingOutbox, setIsSyncingOutbox] = useState(false);
  const [syncStepText, setSyncStepText] = useState<string | null>(null);
  const [isDownloadingPack, setIsDownloadingPack] = useState(false);
  const [packProgress, setPackProgress] = useState<StartOfDaySyncProgress | null>(null);
  const [bannerMessage, setBannerMessage] = useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadState = async () => {
    const [allRecords, meta] = await Promise.all([
      offlineOutboxService.listAll(),
      offlineDb.getSyncMeta()
    ]);
    setRecords(allRecords);
    setSyncMeta(meta);
  };

  useEffect(() => {
    if (!isOpen) return;
    void loadState();
    const unsub = offlineOutboxService.subscribe(() => {
      void loadState();
    });
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('ptw_offline_sync');
        channel.onmessage = () => {
          void loadState();
        };
      }
    } catch {
      channel = null;
    }
    return () => {
      unsub();
      if (channel) channel.close();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const pendingItems = records.filter((r) => r.status === 'QUEUED' || r.status === 'SYNCING');
  const failedItems = records.filter((r) => r.status === 'FAILED');
  const syncedItems = records.filter((r) => r.status === 'SYNCED');

  const canTransmitToSap = isOnline && isSapReachable;

  const visibleItems =
    activeTab === 'pending' ? pendingItems : activeTab === 'failed' ? failedItems : syncedItems;

  const handleSyncPermits = async (onlyLocalId?: string, includeFailed = true) => {
    if (!canTransmitToSap) {
      await checkConnection();
      setBannerMessage({
        tone: 'warning',
        text: 'SAP Gateway is currently unreachable. Connect to the network and try again.'
      });
      return;
    }
    setIsSyncingOutbox(true);
    setBannerMessage(null);
    setSyncStepText('Starting replay...');
    try {
      const result = await syncQueuedPermits({
        onlyLocalId,
        includeFailed,
        callbacks: {
          onItemProgress: (localId, step) => setSyncStepText(`${localId}: ${step}`),
          onAuthRequired
        }
      });
      onSyncCompleted?.(result);
      if (result.authRequired) {
        const msg = 'SAP session expired during sync. Sign in when prompted, then resume sync.';
        setBannerMessage({ tone: 'warning', text: msg });
        toast.warning(msg, { title: 'Re-authentication Required' });
      } else if (result.networkInterrupted) {
        const msg = `Network dropped mid-sync (${result.synced.length} synced). Remaining permits stay queued.`;
        setBannerMessage({ tone: 'warning', text: msg });
        toast.warning(msg, { title: 'Sync Paused' });
      } else if (result.failed.length > 0) {
        const msg = `${result.synced.length} permit(s) synced, ${result.failed.length} failed validation.`;
        setBannerMessage({ tone: 'error', text: msg });
        toast.error(msg, { title: 'Sync Partially Failed' });
        setActiveTab('failed');
      } else if (result.synced.length > 0) {
        const msg = `Successfully synced ${result.synced.length} offline permit(s) to SAP.`;
        setBannerMessage({ tone: 'success', text: msg });
        toast.success(msg, { title: 'Offline Permits Synced' });
        setActiveTab('synced');
      } else {
        const msg = 'No queued permits matched for sync.';
        setBannerMessage({ tone: 'warning', text: msg });
        toast.info(msg, { title: 'Nothing to Sync' });
      }
      await loadState();
    } finally {
      setIsSyncingOutbox(false);
      setSyncStepText(null);
    }
  };

  const handleDownloadWorkPack = async () => {
    if (!user) return;
    if (!canTransmitToSap) {
      await checkConnection();
      setBannerMessage({
        tone: 'warning',
        text: 'Cannot refresh Start-of-Day Work Pack while SAP is unreachable.'
      });
      return;
    }
    setIsDownloadingPack(true);
    setBannerMessage(null);
    try {
      const res = await downloadStartOfDayWorkPack(user, {
        onProgress: (p) => setPackProgress(p)
      });
      setSyncMeta(res.meta);
      if (res.warnings.length > 0) {
        const msg = `Work Pack downloaded with warnings: ${res.warnings[0]}`;
        setBannerMessage({ tone: 'warning', text: msg });
        toast.warning(msg, { title: 'Work Pack Warning' });
      } else {
        const msg = `Start-of-Day Work Pack updated (${res.meta.counts.notifications} notifications, ${res.meta.counts.orders} orders, ${res.meta.counts.workCenters} work centers).`;
        setBannerMessage({ tone: 'success', text: msg });
        toast.success(msg, { title: 'Offline Work Pack Updated' });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to refresh offline Work Pack.';
      setBannerMessage({ tone: 'error', text: msg });
      toast.error(msg, { title: 'Work Pack Sync Failed' });
    } finally {
      setIsDownloadingPack(false);
      setPackProgress(null);
    }
  };

  const handleDelete = async (localId: string) => {
    await offlineOutboxService.removePermit(localId);
    setConfirmDeleteId(null);
    toast.info(`Removed ${localId} from Offline Outbox.`, { title: 'Outbox Updated' });
    await loadState();
  };

  const handleClearSynced = async () => {
    await offlineOutboxService.clearSyncedReceipts();
    toast.info('Cleared synced offline permit receipts.', { title: 'Outbox Cleared' });
    await loadState();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Offline Work Pack & Outbox"
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-[#006398] to-sky-700 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center">
              <span className="material-symbols-outlined text-[22px]">
                {canTransmitToSap ? 'cloud_done' : 'cloud_off'}
              </span>
            </div>
            <div>
              <h2 className="font-display font-bold text-lg leading-tight">
                Offline Work Pack &amp; Permit Outbox
              </h2>
              <p className="text-xs text-sky-100 mt-0.5">
                {canTransmitToSap
                  ? 'SAP Gateway reachable — ready to download Work Pack or sync queued permits'
                  : 'Offline mode — permits saved locally in IndexedDB will sync when SAP reconnects'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors"
            title="Close Outbox"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Start-of-Day Work Pack Bar */}
        <div className="px-6 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Start-of-Day Work Pack
              </span>
              {syncMeta ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-mono font-semibold">
                  <span className="material-symbols-outlined text-[13px]">check_circle</span>
                  Synced {formatTimestamp(syncMeta.lastSyncedAt)}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-mono font-semibold">
                  <span className="material-symbols-outlined text-[13px]">warning</span>
                  Not downloaded yet
                </span>
              )}
            </div>
            {syncMeta && (
              <p className="text-[11px] text-slate-600 font-mono">
                {syncMeta.counts.notifications} Notif · {syncMeta.counts.orders} Orders ·{' '}
                {syncMeta.counts.workCenters} Work Centers · {syncMeta.counts.checklists} Checklists ·{' '}
                {syncMeta.counts.isolations} Isolations · {syncMeta.counts.templates} Templates
              </p>
            )}
            {isDownloadingPack && packProgress && (
              <p className="text-[11px] text-[#006398] font-medium">
                Downloading ({packProgress.completed}/{packProgress.total}): {packProgress.step}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!canTransmitToSap || isDownloadingPack || !user}
              onClick={handleDownloadWorkPack}
              className="px-3.5 py-2 rounded-xl bg-white border border-sky-300 hover:bg-sky-50 text-[#006398] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed shadow-xs"
            >
              <span className={`material-symbols-outlined text-[16px] ${isDownloadingPack ? 'animate-spin' : ''}`}>
                {isDownloadingPack ? 'sync' : 'download'}
              </span>
              <span>{isDownloadingPack ? 'Syncing Pack...' : 'Sync Work Pack'}</span>
            </button>
            <button
              type="button"
              disabled={!canTransmitToSap || isSyncingOutbox || pendingItems.length + failedItems.length === 0}
              onClick={() => handleSyncPermits(undefined, true)}
              className="px-3.5 py-2 rounded-xl bg-[#006398] hover:bg-[#004f7a] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed shadow-xs"
            >
              <span className={`material-symbols-outlined text-[16px] ${isSyncingOutbox ? 'animate-spin' : ''}`}>
                {isSyncingOutbox ? 'sync' : 'send'}
              </span>
              <span>
                {isSyncingOutbox
                  ? syncStepText || 'Syncing...'
                  : `Sync Queued (${pendingItems.length + failedItems.length})`}
              </span>
            </button>
          </div>
        </div>

        {/* Status Feedback Banner */}
        {bannerMessage && (
          <div
            className={`mx-6 mt-3 px-4 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
              bannerMessage.tone === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : bannerMessage.tone === 'warning'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <span>{bannerMessage.text}</span>
            <button
              type="button"
              onClick={() => setBannerMessage(null)}
              className="text-current/70 hover:text-current"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        )}

        {/* Tabs */}
        <div className="px-6 pt-3 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {(
              [
                { id: 'pending', label: `Pending (${pendingItems.length})`, icon: 'schedule' },
                { id: 'failed', label: `Failed (${failedItems.length})`, icon: 'error' },
                { id: 'synced', label: `Synced (${syncedItems.length})`, icon: 'check_circle' }
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 text-xs font-semibold border-b-2 flex items-center gap-1.5 transition-colors ${
                  activeTab === tab.id
                    ? 'border-[#006398] text-[#006398]'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <span className="material-symbols-outlined text-[16px]">{tab.icon}</span>
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          {activeTab === 'synced' && syncedItems.length > 0 && (
            <button
              type="button"
              onClick={handleClearSynced}
              className="mb-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 flex items-center gap-1"
            >
              <span className="material-symbols-outlined text-[14px]">delete</span>
              <span>Clear Receipts</span>
            </button>
          )}
        </div>

        {/* Outbox Items List */}
        <div className="flex-1 overflow-y-auto p-6 space-y-3">
          {visibleItems.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-slate-200 rounded-2xl bg-slate-50/50">
              <span className="material-symbols-outlined text-[34px] text-slate-400">
                {activeTab === 'pending' ? 'pending' : activeTab === 'failed' ? 'error' : 'check_circle'}
              </span>
              <p className="text-sm font-semibold text-slate-700 mt-2">
                {activeTab === 'pending'
                  ? 'No pending offline permits'
                  : activeTab === 'failed'
                    ? 'No failed permits'
                    : 'No synced receipts yet'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Permits created while offline appear here until transmitted to SAP.
              </p>
            </div>
          ) : (
            visibleItems.map((item) => {
              const isConfirming = confirmDeleteId === item.localId;
              return (
                <div
                  key={item.localId}
                  className="p-4 rounded-xl border border-slate-200 bg-white shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-sky-50 border border-sky-200 text-[#006398] font-mono text-xs font-bold">
                        {item.localId}
                      </span>
                      {item.sapPermitNo && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono text-xs font-bold">
                          SAP: {item.sapPermitNo}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-mono text-[11px] font-semibold">
                        {item.payload.PermitType || 'PERMIT'}
                      </span>
                      {item.referenceKey && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 font-mono text-[11px]">
                          Ref: {item.referenceKey}
                        </span>
                      )}
                      {item.attachmentCount > 0 && (
                        <span className="text-[11px] font-mono text-slate-600">
                          · {item.attachmentCount} file(s)
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      {item.title || item.payload.JobDesc || 'Untitled Offline Permit'}
                    </p>
                    <p className="text-[11px] text-slate-500 font-mono">
                      Plant {item.plant} · WC {item.payload.Arbpl || 'N/A'} · Queued{' '}
                      {formatTimestamp(item.createdAt)}
                    </p>
                    {item.lastError && (
                      <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5 mt-1">
                        {item.lastError}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {item.status !== 'SYNCED' && (
                      <>
                        <button
                          type="button"
                          onClick={() => onEditOutboxPermit(item)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium flex items-center gap-1"
                        >
                          <span className="material-symbols-outlined text-[15px]">edit</span>
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          disabled={!canTransmitToSap || isSyncingOutbox}
                          onClick={() => handleSyncPermits(item.localId, true)}
                          className="px-3 py-1.5 rounded-lg bg-[#006398] hover:bg-[#004f7a] text-white text-xs font-medium flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <span className="material-symbols-outlined text-[15px]">
                            {item.status === 'FAILED' ? 'refresh' : 'send'}
                          </span>
                          <span>{item.status === 'FAILED' ? 'Retry' : 'Sync'}</span>
                        </button>
                      </>
                    )}
                    {isConfirming ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDelete(item.localId)}
                          className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-600"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.localId)}
                        className="p-1.5 rounded-lg border border-slate-200 hover:border-red-200 hover:bg-red-50 text-slate-500 hover:text-red-700"
                        title="Remove from Outbox"
                      >
                        <span className="material-symbols-outlined text-[16px]">delete</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
