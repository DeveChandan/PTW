import type { SapUser } from '../auth/sapAuthContext';
import {
  offlineDb,
  OFFLINE_SESSION_TTL_MS,
  type OfflineSyncMetaRecord,
  type OfflineTemplateSnapshotRecord,
  type OfflineWorkReferenceRecord
} from './offlineDb';
import { permitWorkLookupApi, referenceKey, type WorkReference } from '../api/modules/permitWorkLookup.api';
import { adminApi } from '../api/modules/admin.api';
import { configApi } from '../api/modules/config.api';
import { checklistApi } from '../api/modules/checklist.api';
import { isolationApi } from '../api/modules/isolation.api';
import { sitePermitApi } from '../api/modules/sitePermit.api';
import { jsaApi } from '../api/modules/jsa.api';
import type { ConfigType } from '../types/config.types';
import { DEFAULT_PLANT_CODE } from '../ptw/plants';

const SYNC_CONFIG_TYPES: ConfigType[] = [
  'PPE',
  'SHIFT',
  'PERMIT_TYPE',
  'WORKER_TYPE',
  'DEPARTMENT',
  'PLANT',
  'ISOLATION_TYPE',
  'ISOLATED_STATE',
  'ISOL_METHOD',
  'DEISOLATED_STATE'
];

const SYNC_CHECKLIST_TYPES = [
  'COLD',
  'HOT',
  'CSE',
  'W@H',
  'ELEC',
  'EXCV',
  'HYD_PNEU',
  'LBRK',
  'RAD',
  'RIG'
] as const;

export interface StartOfDaySyncProgress {
  step: string;
  completed: number;
  total: number;
}

export interface StartOfDaySyncResult {
  meta: OfflineSyncMetaRecord;
  warnings: string[];
}

function getDefaultDateWindow(): { fromDate: string; toDate: string } {
  const now = Date.now();
  const from = new Date(now - 30 * 86400000).toISOString().slice(0, 10);
  const to = new Date(now + 7 * 86400000).toISOString().slice(0, 10);
  return { fromDate: from, toDate: to };
}

export async function shouldAutoSyncWorkPack(
  userId: string,
  maxAgeMs = 4 * 60 * 60 * 1000
): Promise<boolean> {
  if (!userId?.trim()) return false;
  const meta = await offlineDb.getSyncMeta();
  if (!meta) return true;
  if ((meta.syncedBy || '').trim().toUpperCase() !== userId.trim().toUpperCase()) {
    return true;
  }
  return Date.now() - meta.lastSyncedAt > maxAgeMs;
}

/**
 * Downloads the Start-of-Day Work Pack from live SAP OData V4 into IndexedDB
 * so field users can create permits (including Blank Permits with Work Center picker) offline.
 */
export async function downloadStartOfDayWorkPack(
  user: SapUser,
  options?: {
    plant?: string;
    fromDate?: string;
    toDate?: string;
    allDates?: boolean;
    includeTemplateDetails?: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: StartOfDaySyncProgress) => void;
  }
): Promise<StartOfDaySyncResult> {
  const warnings: string[] = [];
  const syncedAt = Date.now();
  const targetPlant = (options?.plant || user.plant || DEFAULT_PLANT_CODE).trim().toUpperCase();
  const { fromDate, toDate } = {
    ...getDefaultDateWindow(),
    ...(options?.fromDate ? { fromDate: options.fromDate } : {}),
    ...(options?.toDate ? { toDate: options.toDate } : {})
  };
  const allDates = options?.allDates ?? false;
  const totalSteps = 6;
  let completed = 0;
  const report = (step: string) => {
    options?.onProgress?.({ step, completed, total: totalSteps });
  };

  // Refresh shift-scoped offline_session first (no passwords stored)
  await offlineDb.saveSession({
    client: user.client || '',
    userId: user.id,
    user,
    roleScopes: user.roleScopes || [],
    syncedAt,
    expiresAt: syncedAt + OFFLINE_SESSION_TTL_MS
  });

  // Step 1: Notifications & Maintenance Orders (all relevant sources)
  report('Syncing open Maintenance Orders & Notifications...');
  const workMap = new Map<string, OfflineWorkReferenceRecord>();
  const addWorkRows = (rows: WorkReference[]) => {
    for (const row of rows) {
      const k = referenceKey(row);
      workMap.set(k, {
        key: k,
        Plant: row.Plant || '',
        ReferenceSource: row.ReferenceSource,
        WorkDate: row.WorkDate || '',
        row,
        syncedAt
      });
    }
  };
  const workQueries = [
    permitWorkLookupApi
      .search({ category: 'Corrective', source: 'notification', fromDate, toDate, orderType: '', allDates }, options?.signal, user.client)
      .then(addWorkRows)
      .catch((e) => warnings.push(`Notifications: ${e?.message || 'sync skipped'}`)),
    permitWorkLookupApi
      .search({ category: 'Corrective', source: 'order', fromDate, toDate, orderType: '', allDates }, options?.signal, user.client)
      .then(addWorkRows)
      .catch((e) => warnings.push(`Corrective Orders: ${e?.message || 'sync skipped'}`)),
    permitWorkLookupApi
      .search({ category: 'Preventive', source: 'order', fromDate, toDate, orderType: '', allDates }, options?.signal, user.client)
      .then(addWorkRows)
      .catch((e) => warnings.push(`Preventive Orders: ${e?.message || 'sync skipped'}`)),
    permitWorkLookupApi
      .search({ category: 'Inspection', source: 'order', fromDate, toDate, orderType: '', allDates }, options?.signal, user.client)
      .then(addWorkRows)
      .catch((e) => warnings.push(`Inspection Orders: ${e?.message || 'sync skipped'}`)),
    permitWorkLookupApi
      .search({ category: 'Shutdown', source: 'shutdown', fromDate, toDate, orderType: '', allDates }, options?.signal, user.client)
      .then(addWorkRows)
      .catch((e) => warnings.push(`Shutdown Orders: ${e?.message || 'sync skipped'}`)),
    permitWorkLookupApi
      .search({ category: 'Other', source: 'order', fromDate, toDate, orderType: '', allDates }, options?.signal, user.client)
      .then(addWorkRows)
      .catch((e) => warnings.push(`Other Orders: ${e?.message || 'sync skipped'}`))
  ];
  await Promise.all(workQueries);
  const allWorkRecords = Array.from(workMap.values());
  await offlineDb.replaceWorkReferences(allWorkRecords);
  completed = 1;

  // Step 2: Plant Work Centers (supports Blank Permit mandatory Arbpl picker)
  report('Syncing SAP Plant Work Centers...');
  let workCentersCount = 0;
  try {
    const wcRows = await adminApi.getWorkCenters(targetPlant, options?.signal);
    workCentersCount = wcRows.length;
    await offlineDb.saveWorkCenters(targetPlant, wcRows, syncedAt);
  } catch (e: any) {
    warnings.push(`Work Centers: ${e?.message || 'sync skipped'}`);
  }
  completed = 2;

  // Step 3: All 10 SAP Configuration Types
  report('Syncing SAP Configuration catalogs...');
  let configsSynced = 0;
  await Promise.all(
    SYNC_CONFIG_TYPES.map(async (cfgType) => {
      try {
        const orderBy = cfgType === 'SHIFT' ? 'SortOrder asc' : undefined;
        const rows = await configApi.fetchConfigByType(cfgType, true, orderBy);
        await offlineDb.saveConfig(cfgType, rows, syncedAt);
        if (rows.length > 0) configsSynced += 1;
      } catch (e: any) {
        warnings.push(`Config ${cfgType}: ${e?.message || 'sync skipped'}`);
      }
    })
  );
  completed = 3;

  // Step 4: Compliance Checklists
  report('Syncing PTW Compliance Checklists...');
  let checklistsSynced = 0;
  await Promise.all(
    SYNC_CHECKLIST_TYPES.map(async (pType) => {
      try {
        const items = await checklistApi.fetchChecklist(pType, {
          forceRefresh: true,
          signal: options?.signal
        });
        await offlineDb.saveChecklist(pType, items, syncedAt);
        if (items.length > 0) checklistsSynced += 1;
      } catch {
        // Optional checklist type not configured in SAP; keep store empty cleanly
        await offlineDb.saveChecklist(pType, [], syncedAt);
      }
    })
  );
  completed = 4;

  // Step 5: Open Isolations & JSA Master F4 Presets
  report('Syncing Isolation Certificates & JSA Presets...');
  let isolationsCount = 0;
  try {
    const isos = await isolationApi.list({ status: 'ALL', forceRefresh: true, signal: options?.signal });
    isolationsCount = isos.length;
    await offlineDb.replaceIsolationsSnapshot(isos, syncedAt);
  } catch (e: any) {
    warnings.push(`Isolations: ${e?.message || 'sync skipped'}`);
  }
  try {
    await jsaApi.fetchJsaMaster({ plant: targetPlant, forceRefresh: true, signal: options?.signal });
  } catch {
    // Non-fatal if JSA entity is unavailable in older environments
  }
  completed = 5;

  // Step 6: Master Permit Templates (+ optionally hydrate up to 20 details)
  report('Syncing Permit Templates...');
  let templatesCount = 0;
  const includeTemplateDetails = options?.includeTemplateDetails ?? true;
  try {
    const templates = await sitePermitApi.getTemplatePermits(targetPlant, options?.signal);
    const hydrated: OfflineTemplateSnapshotRecord[] = includeTemplateDetails
      ? await Promise.all(
          templates.slice(0, 20).map(async (summary) => {
            try {
              const detail = await sitePermitApi.read(summary.Permit_No, options?.signal, true);
              return { permitNo: summary.Permit_No, summary, detail, syncedAt };
            } catch {
              return { permitNo: summary.Permit_No, summary, syncedAt };
            }
          })
        )
      : templates.slice(0, 20).map((summary) => ({ permitNo: summary.Permit_No, summary, syncedAt }));
    templatesCount = hydrated.length;
    await offlineDb.replaceTemplatesSnapshot(hydrated);
  } catch (e: any) {
    warnings.push(`Templates: ${e?.message || 'sync skipped'}`);
  }
  completed = 6;
  report('Offline Work Pack ready');

  const notifCount = allWorkRecords.filter((r) => r.ReferenceSource === 'NOTIFICATION').length;
  const orderCount = allWorkRecords.filter((r) => r.ReferenceSource === 'ORDER').length;

  const meta: OfflineSyncMetaRecord = {
    key: 'work_pack_status',
    lastSyncedAt: syncedAt,
    syncedBy: user.id,
    plantScope: [targetPlant],
    counts: {
      notifications: notifCount,
      orders: orderCount,
      workCenters: workCentersCount,
      configs: configsSynced,
      checklists: checklistsSynced,
      isolations: isolationsCount,
      templates: templatesCount
    }
  };
  await offlineDb.saveSyncMeta(meta);

  return { meta, warnings };
}
