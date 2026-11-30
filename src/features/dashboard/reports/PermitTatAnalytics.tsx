import React, { useState, useMemo, useEffect, useRef } from 'react';
import type { ReportRecord, DetailedPermitTat, GranularTatStep } from './reportConstants';
import {
  ALL_APPLICATION_PERMIT_TYPES,
  getPermitTypeMeta,
  formatDurationSeconds,
  formatDurationMinutes,
  formatPermitStatusLabel,
  computeDurationPercentile,
  exportToCSV,
  calculateGranularPermitTat,
} from './reportConstants';
import { auditLogApi } from '../../../core/api/modules/auditLog.api';
import { PermitTypeIcon } from '../../../shared/components/PermitTypeIcon';

function avgValidSeconds(values: number[]): number {
  const valid = values.filter((v) => typeof v === 'number' && !isNaN(v) && v >= 0);
  if (valid.length === 0) return -1;
  return Math.round(valid.reduce((a, b) => a + b, 0) / valid.length);
}

function getSlaChipMeta(
  sec: number,
  optimalLimitSec: number,
  acceptableLimitSec: number
): { bg: string; text: string; label: string } {
  if (sec < 0) {
    return { bg: 'bg-slate-100 border border-slate-200', text: 'text-slate-600', label: '⏳ Sync Pending' };
  }
  if (sec <= optimalLimitSec) {
    return { bg: 'bg-emerald-100 border border-emerald-200', text: 'text-emerald-800', label: '🟢 Within SLA' };
  }
  if (sec <= acceptableLimitSec) {
    return { bg: 'bg-amber-100 border border-amber-200', text: 'text-amber-900', label: '🟡 Watch' };
  }
  return { bg: 'bg-rose-100 border border-rose-200', text: 'text-rose-800', label: '🔴 SLA Breach' };
}

export interface PermitTatAnalyticsProps {
  records: ReportRecord[];
  onOpenPermit?: (permitNo: string) => void;
}

interface PermitTypeTatSummary {
  type: string;
  label: string;
  color: string;
  badgeBg: string;
  badgeText: string;
  icon: string;
  count: number;

  // Issuance averages (TAT 1..5)
  avgTat1Sec: number;
  avgTat2Sec: number;
  avgTat3Sec: number;
  avgTat4Sec: number;
  avgTat5Sec: number;
  avgIssuanceSec: number;
  issuanceRating: string;

  // Closing averages (TAT C1..C4)
  avgTatC1Sec: number;
  avgTatC2Sec: number;
  avgTatC3Sec: number;
  avgTatC4Sec: number;
  avgClosingSec: number;
  closingRating: string;

  // Lifecycle
  avgWorkSec: number;
  avgTotalCycleSec: number;
}

export const PermitTatAnalytics: React.FC<PermitTatAnalyticsProps> = ({
  records,
  onOpenPermit,
}) => {
  // 1. Filter out only permit records that have granular TAT
  const permitRecords = useMemo(() => {
    return records.filter((r) => r.category === 'permit' && r.granularTat);
  }, [records]);

  // 2. Filter & UI View Mode states
  const [selectedTypeFilter, setSelectedTypeFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPermitNo, setSelectedPermitNo] = useState<string | null>(null);
  const [tableStepView, setTableStepView] = useState<'all' | 'issuance' | 'closing'>('all');
  const [showDetailedSteps, setShowDetailedSteps] = useState(false);
  const [inspectorStage, setInspectorStage] = useState<'issuance' | 'closing' | 'all'>('issuance');

  // 3. Optimized client-side audit log cache + batch enrichment for accurate aggregate TATs
  const [enrichedAuditMap, setEnrichedAuditMap] = useState<Record<string, DetailedPermitTat>>({});
  const [isBatchSyncing, setIsBatchSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{ done: number; total: number } | null>(null);
  const pendingFetchRef = useRef<Set<string>>(new Set());
  const autoPrefetchedSetRef = useRef<Set<string>>(new Set());

  const syncAuditBatch = async (targets: ReportRecord[]) => {
    const queue = targets.filter((r) => {
      if (!r.permitNo || enrichedAuditMap[r.permitNo]) return false;
      const rawAudit = (r.rawPermit as any)?._AuditLog;
      if (Array.isArray(rawAudit) && rawAudit.length > 0) return false;
      return !pendingFetchRef.current.has(r.permitNo);
    });
    if (queue.length === 0) return;

    setIsBatchSyncing(true);
    setSyncProgress({ done: 0, total: queue.length });
    const workerCount = Math.min(4, queue.length);
    let cursor = 0;
    let completed = 0;

    const runWorker = async () => {
      while (cursor < queue.length) {
        const rec = queue[cursor++];
        const permitNo = rec.permitNo;
        pendingFetchRef.current.add(permitNo);
        try {
          const logs = await auditLogApi.getAuditLogs(permitNo);
          if (Array.isArray(logs) && logs.length > 0 && rec.rawPermit) {
            const enrichedPermit = { ...rec.rawPermit, _AuditLog: logs };
            const newGranular = calculateGranularPermitTat(enrichedPermit as any);
            setEnrichedAuditMap((prev) => ({ ...prev, [permitNo]: newGranular }));
          }
        } catch (err) {
          console.warn('[PermitTatAnalytics] Batch audit sync failed for:', permitNo, err);
        } finally {
          pendingFetchRef.current.delete(permitNo);
          completed++;
          setSyncProgress({ done: completed, total: queue.length });
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    setIsBatchSyncing(false);
  };

  // Auto-prefetch initial batch (up to 15 un-synced permits) on Tab 5 view so KPIs show real SAP timings
  useEffect(() => {
    const initialTargets = permitRecords
      .filter((r) => !enrichedAuditMap[r.permitNo] && !autoPrefetchedSetRef.current.has(r.permitNo))
      .slice(0, 15);
    if (initialTargets.length === 0) return;
    initialTargets.forEach((r) => autoPrefetchedSetRef.current.add(r.permitNo));
    void syncAuditBatch(initialTargets);
  }, [permitRecords]);

  // Lazy-load audit log for inspected permit if not already loaded or cached
  useEffect(() => {
    if (!selectedPermitNo) return;
    const permitNo = selectedPermitNo;

    if (enrichedAuditMap[permitNo]) return;

    const matchedRecord = permitRecords.find((r) => r.permitNo === permitNo);
    if (!matchedRecord) return;

    const rawAudit = (matchedRecord.rawPermit as any)?._AuditLog;
    if (Array.isArray(rawAudit) && rawAudit.length > 0) return;

    if (pendingFetchRef.current.has(permitNo)) return;
    pendingFetchRef.current.add(permitNo);

    // Fetches through cached auditLogApi (5-min cache prevents network hammering)
    auditLogApi
      .getAuditLogs(permitNo)
      .then((logs) => {
        pendingFetchRef.current.delete(permitNo);
        if (Array.isArray(logs) && logs.length > 0 && matchedRecord.rawPermit) {
          const enrichedPermit = {
            ...matchedRecord.rawPermit,
            _AuditLog: logs,
          };
          const newGranular = calculateGranularPermitTat(enrichedPermit as any);
          setEnrichedAuditMap((prev) => ({ ...prev, [permitNo]: newGranular }));
        }
      })
      .catch((err) => {
        pendingFetchRef.current.delete(permitNo);
        console.warn('[PermitTatAnalytics] Error fetching live audit logs for permit:', permitNo, err);
      });
  }, [selectedPermitNo, permitRecords, enrichedAuditMap]);

  // 4. Compute Per-Permit-Type TAT Aggregates strictly over measured values (no 0/negative distortion)
  const permitTypeSummaries = useMemo<PermitTypeTatSummary[]>(() => {
    const map = new Map<string, { items: DetailedPermitTat[] }>();

    ALL_APPLICATION_PERMIT_TYPES.forEach((t) => {
      map.set(t, { items: [] });
    });

    permitRecords.forEach((r) => {
      const g = enrichedAuditMap[r.permitNo] || r.granularTat;
      if (!g) return;
      const typeKey = g.permitType || r.type || 'OTHER';
      if (!map.has(typeKey)) {
        map.set(typeKey, { items: [] });
      }
      map.get(typeKey)!.items.push(g);
    });

    const summaries: PermitTypeTatSummary[] = [];

    map.forEach((val, typeKey) => {
      const meta = getPermitTypeMeta(typeKey);
      const count = val.items.length;

      if (count === 0) {
        summaries.push({
          type: typeKey,
          label: meta.label,
          color: meta.color,
          badgeBg: meta.badgeBg,
          badgeText: meta.badgeText,
          icon: meta.icon,
          count: 0,
          avgTat1Sec: -1,
          avgTat2Sec: -1,
          avgTat3Sec: -1,
          avgTat4Sec: -1,
          avgTat5Sec: -1,
          avgIssuanceSec: -1,
          issuanceRating: '—',
          avgTatC1Sec: -1,
          avgTatC2Sec: -1,
          avgTatC3Sec: -1,
          avgTatC4Sec: -1,
          avgClosingSec: -1,
          closingRating: '—',
          avgWorkSec: -1,
          avgTotalCycleSec: -1,
        });
        return;
      }

      const avgTat1Sec = avgValidSeconds(val.items.map((curr) => curr.tat1Sec));
      const avgTat2Sec = avgValidSeconds(val.items.map((curr) => curr.tat2Sec));
      const avgTat3Sec = avgValidSeconds(val.items.map((curr) => curr.tat3Sec));
      const avgTat4Sec = avgValidSeconds(val.items.map((curr) => curr.tat4Sec));
      const avgTat5Sec = avgValidSeconds(val.items.map((curr) => curr.tat5Sec));
      const avgIssuanceSec = avgValidSeconds(val.items.map((curr) => curr.issuanceTatSec));

      const avgTatC1Sec = avgValidSeconds(val.items.map((curr) => curr.tatC1Sec));
      const avgTatC2Sec = avgValidSeconds(val.items.map((curr) => curr.tatC2Sec));
      const avgTatC3Sec = avgValidSeconds(val.items.map((curr) => curr.tatC3Sec));
      const avgTatC4Sec = avgValidSeconds(val.items.map((curr) => curr.tatC4Sec));
      const avgClosingSec = avgValidSeconds(val.items.map((curr) => curr.closingTatSec));

      const avgWorkSec = avgValidSeconds(val.items.map((curr) => curr.workTatSec));
      const avgTotalCycleSec = avgValidSeconds(val.items.map((curr) => curr.totalCycleTatSec));

      let issuanceRating = '⏳ Sync Pending';
      if (avgIssuanceSec >= 0) {
        if (avgIssuanceSec <= 60) issuanceRating = '🟢 Excellent';
        else if (avgIssuanceSec <= 3600) issuanceRating = '🟢 Optimal';
        else if (avgIssuanceSec <= 7200) issuanceRating = '🟡 Acceptable';
        else issuanceRating = '🔴 Overrun';
      }

      let closingRating = '—';
      if (avgClosingSec >= 0) {
        if (avgClosingSec <= 120) closingRating = '🟢 Excellent';
        else if (avgClosingSec <= 2700) closingRating = '🟢 Optimal';
        else if (avgClosingSec <= 3600) closingRating = '🟡 Acceptable';
        else closingRating = '🔴 Overrun';
      }

      summaries.push({
        type: typeKey,
        label: meta.label,
        color: meta.color,
        badgeBg: meta.badgeBg,
        badgeText: meta.badgeText,
        icon: meta.icon,
        count,
        avgTat1Sec,
        avgTat2Sec,
        avgTat3Sec,
        avgTat4Sec,
        avgTat5Sec,
        avgIssuanceSec,
        issuanceRating,
        avgTatC1Sec,
        avgTatC2Sec,
        avgTatC3Sec,
        avgTatC4Sec,
        avgClosingSec,
        closingRating,
        avgWorkSec,
        avgTotalCycleSec,
      });
    });

    return summaries.sort((a, b) => b.count - a.count);
  }, [permitRecords, enrichedAuditMap]);

  // 5. Overall Top KPIs (Issuance + Closing + Median/P90 + Measured Coverage)
  const overallMetrics = useMemo(() => {
    if (permitRecords.length === 0) {
      return {
        totalPermits: 0,
        syncedAuditCount: 0,
        measuredIssuanceCount: 0,
        measuredClosingCount: 0,
        avgIssuanceSec: -1,
        medianIssuanceSec: -1,
        p90IssuanceSec: -1,
        avgTat1Sec: -1,
        avgTat2Tat3Sec: -1,
        avgTat4Tat5Sec: -1,
        fastestIssuanceType: '—',
        fastestIssuanceTime: '—',
        avgClosingSec: -1,
        medianClosingSec: -1,
        p90ClosingSec: -1,
        avgTatC1TatC2Sec: -1,
        avgTatC3TatC4Sec: -1,
        fastestClosingType: '—',
        fastestClosingTime: '—',
      };
    }

    const granularList = permitRecords
      .map((r) => enrichedAuditMap[r.permitNo] || r.granularTat)
      .filter((g): g is DetailedPermitTat => Boolean(g));

    const syncedAuditCount = granularList.filter((g) => g.isAuditSynced).length;
    const issuanceVals = granularList.map((g) => g.issuanceTatSec).filter((v) => v >= 0);
    const closingVals = granularList.map((g) => g.closingTatSec).filter((v) => v >= 0);

    const avgIssuanceSec = avgValidSeconds(issuanceVals);
    const avgTat1Sec = avgValidSeconds(granularList.map((g) => g.tat1Sec));
    const avgTat2Tat3Sec = avgValidSeconds(
      granularList.map((g) => (g.tat2Sec >= 0 || g.tat3Sec >= 0 ? Math.max(0, g.tat2Sec) + Math.max(0, g.tat3Sec) : -1))
    );
    const avgTat4Tat5Sec = avgValidSeconds(
      granularList.map((g) => (g.tat4Sec >= 0 || g.tat5Sec >= 0 ? Math.max(0, g.tat4Sec) + Math.max(0, g.tat5Sec) : -1))
    );

    const avgClosingSec = avgValidSeconds(closingVals);
    const avgTatC1TatC2Sec = avgValidSeconds(
      granularList.map((g) => (g.tatC1Sec >= 0 || g.tatC2Sec >= 0 ? Math.max(0, g.tatC1Sec) + Math.max(0, g.tatC2Sec) : -1))
    );
    const avgTatC3TatC4Sec = avgValidSeconds(
      granularList.map((g) => (g.tatC3Sec >= 0 || g.tatC4Sec >= 0 ? Math.max(0, g.tatC3Sec) + Math.max(0, g.tatC4Sec) : -1))
    );

    const activeSummaries = permitTypeSummaries.filter((s) => s.count > 0);
    const sortedByIssuance = activeSummaries.filter((s) => s.avgIssuanceSec >= 0).sort((a, b) => a.avgIssuanceSec - b.avgIssuanceSec);
    const fastestIssuance = sortedByIssuance[0];

    const sortedByClosing = activeSummaries.filter((s) => s.avgClosingSec >= 0).sort((a, b) => a.avgClosingSec - b.avgClosingSec);
    const fastestClosing = sortedByClosing[0];

    return {
      totalPermits: permitRecords.length,
      syncedAuditCount,
      measuredIssuanceCount: issuanceVals.length,
      measuredClosingCount: closingVals.length,
      avgIssuanceSec,
      medianIssuanceSec: computeDurationPercentile(issuanceVals, 50),
      p90IssuanceSec: computeDurationPercentile(issuanceVals, 90),
      avgTat1Sec,
      avgTat2Tat3Sec,
      avgTat4Tat5Sec,
      fastestIssuanceType: fastestIssuance ? fastestIssuance.label : '—',
      fastestIssuanceTime: fastestIssuance ? formatDurationSeconds(fastestIssuance.avgIssuanceSec, true) : '—',
      avgClosingSec,
      medianClosingSec: computeDurationPercentile(closingVals, 50),
      p90ClosingSec: computeDurationPercentile(closingVals, 90),
      avgTatC1TatC2Sec,
      avgTatC3TatC4Sec,
      fastestClosingType: fastestClosing ? fastestClosing.label : '—',
      fastestClosingTime: fastestClosing ? formatDurationSeconds(fastestClosing.avgClosingSec, true) : '—',
    };
  }, [permitRecords, permitTypeSummaries, enrichedAuditMap]);

  // Outliers / Slowest Permits & Open Queue Ageing for quick actionability
  const tatInsights = useMemo(() => {
    const withGranular = permitRecords.map((r) => ({
      record: r,
      granular: enrichedAuditMap[r.permitNo] || r.granularTat,
    }));

    const slowestIssuance = withGranular
      .filter((x) => x.granular && x.granular.issuanceTatSec >= 0)
      .sort((a, b) => (b.granular!.issuanceTatSec) - (a.granular!.issuanceTatSec))
      .slice(0, 5);

    const liveWaitingQueue = withGranular
      .filter((x) => x.granular?.isLivePending && (x.granular.pendingAgeMin || 0) > 0)
      .sort((a, b) => (b.granular!.pendingAgeMin || 0) - (a.granular!.pendingAgeMin || 0))
      .slice(0, 5);

    return { slowestIssuance, liveWaitingQueue };
  }, [permitRecords, enrichedAuditMap]);

  // 6. Filtered Records for Table and Live Inspector
  const filteredRecords = useMemo(() => {
    return permitRecords.map((r) => {
      const enriched = enrichedAuditMap[r.permitNo];
      if (enriched) {
        return { ...r, granularTat: enriched };
      }
      return r;
    }).filter((r) => {
      const g = r.granularTat;
      if (!g) return false;

      // Type filter
      if (selectedTypeFilter !== 'ALL') {
        const pType = g.permitType || r.type;
        if (pType !== selectedTypeFilter) return false;
      }

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesPermitNo = r.permitNo.toLowerCase().includes(q);
        const matchesDept = r.department.toLowerCase().includes(q);
        const matchesType = (g.permitType || r.type).toLowerCase().includes(q);
        const matchesActor = g.allLifecycleSteps.some((s) => (s.actor || '').toLowerCase().includes(q));
        if (!matchesPermitNo && !matchesDept && !matchesType && !matchesActor) {
          return false;
        }
      }

      return true;
    });
  }, [permitRecords, selectedTypeFilter, searchQuery, enrichedAuditMap]);

  const [isInspectorDismissed, setIsInspectorDismissed] = useState(false);

  // Currently inspected permit (defaults to first in list or selected)
  const inspectedRecord = useMemo(() => {
    if (isInspectorDismissed) return null;
    if (selectedPermitNo) {
      const match = filteredRecords.find((r) => r.permitNo === selectedPermitNo);
      if (match) return match;
    }
    return filteredRecords[0] || null;
  }, [filteredRecords, selectedPermitNo, isInspectorDismissed]);

  // Active steps for currently inspected permit
  const activeInspectorSteps = useMemo(() => {
    if (!inspectedRecord?.granularTat) return [];
    if (inspectorStage === 'closing') return inspectedRecord.granularTat.closingSteps;
    if (inspectorStage === 'issuance') return inspectedRecord.granularTat.steps;
    return inspectedRecord.granularTat.allLifecycleSteps;
  }, [inspectedRecord, inspectorStage]);

  // Executive KPI summary for inspected permit
  const inspectorMetrics = useMemo(() => {
    if (!activeInspectorSteps.length) return { fastest: null, longest: null, completedCount: 0 };
    const completed = activeInspectorSteps.filter(
      (s) => s.status === 'completed' && s.durationSec !== undefined && s.durationSec >= 0
    );
    const fastest = completed.length > 0
      ? completed.reduce((min, s) => (s.durationSec! < min.durationSec! ? s : min), completed[0])
      : null;
    const longest = completed.length > 0
      ? completed.reduce((max, s) => (s.durationSec! > max.durationSec! ? s : max), completed[0])
      : null;
    return { fastest, longest, completedCount: completed.length };
  }, [activeInspectorSteps]);

  // Handle Export Combined TAT CSV (Both Issuance & Closing)
  const handleExportCSV = () => {
    const headers = [
      'Permit No',
      'Permit Type',
      'Department',
      'Status',
      // Issuance Steps
      'Permit Created',
      'Gas Test Logged',
      'TAT 1: Gas/Prep (sec)',
      'TAT 1 Formatted',
      'TAT 1 Rating',
      'Approver 1 Signed',
      'TAT 2: Appr 1 (sec)',
      'TAT 2 Formatted',
      'TAT 2 Rating',
      'Approver 2 Signed',
      'TAT 3: Appr 2 (sec)',
      'TAT 3 Formatted',
      'TAT 3 Rating',
      'Acceptor Accepted',
      'TAT 4: Acceptor (sec)',
      'TAT 4 Formatted',
      'TAT 4 Rating',
      'Area Operator Signed',
      'TAT 5: Area Op (sec)',
      'TAT 5 Formatted',
      'TAT 5 Rating',
      'Total Issuance TAT',
      'Issuance SLA Rating',
      // Work Execution
      'Work Execution TAT',
      // Closing Steps
      'Work Completion Confirmed',
      'TAT C1: Work Complete (sec)',
      'TAT C1 Formatted',
      'TAT C1 Rating',
      'Acceptor Handover (ACCL)',
      'TAT C2: Acceptor Closure (sec)',
      'TAT C2 Formatted',
      'TAT C2 Rating',
      'Area Clearance (AROP)',
      'TAT C3: Site Inspection (sec)',
      'TAT C3 Formatted',
      'TAT C3 Rating',
      'Final Closed (CLSD)',
      'TAT C4: Final Archival (sec)',
      'TAT C4 Formatted',
      'TAT C4 Rating',
      'Total Closing TAT',
      'Closing SLA Rating',
      'Total End-to-End Cycle TAT',
    ];

    const rows = filteredRecords.map((r) => {
      const g = r.granularTat;
      return [
        `"${r.permitNo}"`,
        `"${g?.permitType || r.type}"`,
        `"${r.department}"`,
        `"${r.status || 'CRTD'}"`,
        // Issuance
        `"${g?.createdTime || '—'}"`,
        `"${g?.gasTestTime || '—'}"`,
        g && g.tat1Sec >= 0 ? g.tat1Sec : '',
        `"${g?.tat1Formatted || '—'}"`,
        `"${g?.tat1Rating || '—'}"`,
        `"${g?.appr1Time || '—'}"`,
        g && g.tat2Sec >= 0 ? g.tat2Sec : '',
        `"${g?.tat2Formatted || '—'}"`,
        `"${g?.tat2Rating || '—'}"`,
        `"${g?.appr2Time || '—'}"`,
        g && g.tat3Sec >= 0 ? g.tat3Sec : '',
        `"${g?.tat3Formatted || '—'}"`,
        `"${g?.tat3Rating || '—'}"`,
        `"${g?.acceptorTime || '—'}"`,
        g && g.tat4Sec >= 0 ? g.tat4Sec : '',
        `"${g?.tat4Formatted || '—'}"`,
        `"${g?.tat4Rating || '—'}"`,
        `"${g?.areaOpTime || '—'}"`,
        g && g.tat5Sec >= 0 ? g.tat5Sec : '',
        `"${g?.tat5Formatted || '—'}"`,
        `"${g?.tat5Rating || '—'}"`,
        `"${g?.issuanceTatFormatted || '—'}"`,
        `"${g?.issuanceRating || '—'}"`,
        // Work
        `"${g?.workTatFormatted || '—'}"`,
        // Closing
        `"${g?.workCompleteTime || '—'}"`,
        g && g.tatC1Sec >= 0 ? g.tatC1Sec : '',
        `"${g?.tatC1Formatted || '—'}"`,
        `"${g?.tatC1Rating || '—'}"`,
        `"${g?.acceptorClosureTime || '—'}"`,
        g && g.tatC2Sec >= 0 ? g.tatC2Sec : '',
        `"${g?.tatC2Formatted || '—'}"`,
        `"${g?.tatC2Rating || '—'}"`,
        `"${g?.areaOpClosureTime || '—'}"`,
        g && g.tatC3Sec >= 0 ? g.tatC3Sec : '',
        `"${g?.tatC3Formatted || '—'}"`,
        `"${g?.tatC3Rating || '—'}"`,
        `"${g?.closedTime || '—'}"`,
        g && g.tatC4Sec >= 0 ? g.tatC4Sec : '',
        `"${g?.tatC4Formatted || '—'}"`,
        `"${g?.tatC4Rating || '—'}"`,
        `"${g?.closingTatFormatted || '—'}"`,
        `"${g?.closingRating || '—'}"`,
        `"${g?.totalCycleTatFormatted || '—'}"`,
      ];
    });

    exportToCSV(`PTW_Full_Lifecycle_TAT_Analysis_${selectedTypeFilter}.csv`, headers, rows);
  };

  return (
    <div className="space-y-6">
      {/* 1. Header Banner & Filter Navigation */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-100 text-[#006398]">
                <span className="material-symbols-outlined text-[20px]">timer</span>
              </span>
              <h2 className="text-lg font-bold text-slate-800">
                PTW Turnaround Time (TAT) &amp; Lifecycle Benchmarking
              </h2>
            </div>
            <p className="mt-1 text-xs sm:text-sm text-slate-500">
              Sub-minute turnaround metrics across Permit Issuance (steps 1–5) and Permit Closing (steps C1–C4) from live SAP timestamps.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Measured Coverage & Batch Sync Button */}
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 border border-slate-200 px-3 py-2 text-xs font-mono font-bold text-slate-700">
              <span className={`h-2 w-2 rounded-full ${overallMetrics.syncedAuditCount > 0 ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              <span>Audit Synced: {overallMetrics.syncedAuditCount}/{overallMetrics.totalPermits}</span>
            </span>

            {overallMetrics.syncedAuditCount < overallMetrics.totalPermits && (
              <button
                type="button"
                disabled={isBatchSyncing}
                onClick={() => void syncAuditBatch(permitRecords)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#006398] hover:bg-[#004e78] px-3.5 py-2 text-xs font-bold text-white shadow-2xs transition cursor-pointer disabled:opacity-60"
                title="Fetch live SAP audit logs across remaining permits for full TAT accuracy"
              >
                <span className={`material-symbols-outlined text-[16px] ${isBatchSyncing ? 'animate-spin' : ''}`}>
                  sync
                </span>
                <span>
                  {isBatchSyncing && syncProgress
                    ? `Syncing ${syncProgress.done}/${syncProgress.total}...`
                    : 'Sync All Audit Timestamps'}
                </span>
              </button>
            )}

            {/* Search Input */}
            <div className="relative">
              <span className="material-symbols-outlined absolute left-3 top-2.5 text-[18px] text-slate-400">
                search
              </span>
              <input
                type="text"
                placeholder="Search permit # or actor..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-48 sm:w-64 rounded-xl border border-slate-200 bg-slate-50/60 py-2 pl-9 pr-3 text-xs font-medium text-slate-700 placeholder-slate-400 focus:border-[#006398] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#006398]/20"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  <span className="material-symbols-outlined text-[16px]">close</span>
                </button>
              )}
            </div>

            {/* Export CSV Button */}
            <button
              type="button"
              onClick={handleExportCSV}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-2xs transition hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px] text-emerald-600">download</span>
              <span>Export Full TAT CSV</span>
            </button>
          </div>
        </div>

        {/* Permit Type Filter Pills */}
        <div className="mt-5 border-t border-slate-100 pt-4">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1 shrink-0">
              Permit Type:
            </span>
            <button
              type="button"
              onClick={() => setSelectedTypeFilter('ALL')}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 font-bold transition cursor-pointer ${
                selectedTypeFilter === 'ALL'
                  ? 'bg-[#006398] text-white shadow-2xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <span>All Types</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10px] font-mono ${
                  selectedTypeFilter === 'ALL' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                }`}
              >
                {permitRecords.length}
              </span>
            </button>

            {permitTypeSummaries.map((summary) => {
              const isSelected = selectedTypeFilter === summary.type;
              return (
                <button
                  key={summary.type}
                  type="button"
                  onClick={() => setSelectedTypeFilter(summary.type)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-semibold transition cursor-pointer ${
                    isSelected
                      ? 'bg-[#006398] text-white shadow-2xs'
                      : 'bg-slate-50 text-slate-700 border border-slate-200/80 hover:bg-slate-100'
                  }`}
                >
                  <PermitTypeIcon
                    icon={summary.icon}
                    type={summary.type}
                    size={15}
                    style={{ color: isSelected ? '#ffffff' : summary.color }}
                  />
                  <span>{summary.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] font-mono font-bold ${
                      isSelected ? 'bg-white/25 text-white' : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {summary.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 2. Top Summary KPI Cards Strip: Issuance & Closing (Dynamic SLA Badges + Median P50/P90) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {/* KPI 1: Avg Issuance TAT */}
        {(() => {
          const sla = getSlaChipMeta(overallMetrics.avgIssuanceSec, 3600, 7200);
          return (
            <div className="rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-50/80 to-sky-50/30 p-3.5 shadow-2xs">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">Avg Issuance TAT</span>
                <span className="material-symbols-outlined text-[18px] text-[#006398]">speed</span>
              </div>
              <div className="mt-1.5 text-xl font-black text-slate-900 font-mono">
                {formatDurationSeconds(overallMetrics.avgIssuanceSec, false)}
              </div>
              <div className="mt-1 flex items-center gap-1">
                <span className={`inline-flex items-center rounded px-1.5 py-0.2 text-[10px] font-bold ${sla.bg} ${sla.text}`}>
                  {sla.label}
                </span>
              </div>
              <p className="mt-1 text-[10px] text-slate-500 font-mono">
                P50: {formatDurationSeconds(overallMetrics.medianIssuanceSec, false)} · P90: {formatDurationSeconds(overallMetrics.p90IssuanceSec, false)}
              </p>
            </div>
          );
        })()}

        {/* KPI 2: Avg Gas & Prep (TAT 1) */}
        {(() => {
          const sla = getSlaChipMeta(overallMetrics.avgTat1Sec, 1800, 3600);
          return (
            <div className="rounded-2xl border border-purple-100 bg-gradient-to-br from-purple-50/80 to-fuchsia-50/30 p-3.5 shadow-2xs">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">Gas &amp; Prep (TAT 1)</span>
                <span className="material-symbols-outlined text-[18px] text-purple-700">science</span>
              </div>
              <div className="mt-1.5 text-xl font-black text-slate-900 font-mono">
                {formatDurationSeconds(overallMetrics.avgTat1Sec, false)}
              </div>
              <div className="mt-1 flex items-center gap-1">
                <span className={`inline-flex items-center rounded px-1.5 py-0.2 text-[10px] font-bold ${sla.bg} ${sla.text}`}>
                  {sla.label}
                </span>
              </div>
              <p className="mt-1 text-[10px] text-slate-500">Create → Gas / Prep (Target ≤30m)</p>
            </div>
          );
        })()}

        {/* KPI 3: Avg Approvals (TAT 2+3) */}
        {(() => {
          const sla = getSlaChipMeta(overallMetrics.avgTat2Tat3Sec, 2400, 7200);
          return (
            <div className="rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50/80 to-blue-50/30 p-3.5 shadow-2xs">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">Approvals (TAT 2+3)</span>
                <span className="material-symbols-outlined text-[18px] text-indigo-700">verified_user</span>
              </div>
              <div className="mt-1.5 text-xl font-black text-slate-900 font-mono">
                {formatDurationSeconds(overallMetrics.avgTat2Tat3Sec, false)}
              </div>
              <div className="mt-1 flex items-center gap-1">
                <span className={`inline-flex items-center rounded px-1.5 py-0.2 text-[10px] font-bold ${sla.bg} ${sla.text}`}>
                  {sla.label}
                </span>
              </div>
              <p className="mt-1 text-[10px] text-slate-500">Appr 1 + Appr 2 Sign-off</p>
            </div>
          );
        })()}

        {/* KPI 4: Avg Closing TAT (TAT C1–C4) */}
        {(() => {
          const sla = getSlaChipMeta(overallMetrics.avgClosingSec, 2700, 3600);
          return (
            <div className="rounded-2xl border border-teal-100 bg-gradient-to-br from-teal-50/80 to-emerald-50/30 p-3.5 shadow-2xs">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">Avg Closing TAT</span>
                <span className="material-symbols-outlined text-[18px] text-teal-700">inventory_2</span>
              </div>
              <div className="mt-1.5 text-xl font-black text-slate-900 font-mono">
                {formatDurationSeconds(overallMetrics.avgClosingSec, false)}
              </div>
              <div className="mt-1 flex items-center gap-1">
                <span className={`inline-flex items-center rounded px-1.5 py-0.2 text-[10px] font-bold ${sla.bg} ${sla.text}`}>
                  {sla.label}
                </span>
              </div>
              <p className="mt-1 text-[10px] text-slate-500 font-mono">
                P50: {formatDurationSeconds(overallMetrics.medianClosingSec, false)} · P90: {formatDurationSeconds(overallMetrics.p90ClosingSec, false)}
              </p>
            </div>
          );
        })()}

        {/* KPI 5: Avg Work Completion Confirmation (TAT C1+C2) */}
        {(() => {
          const sla = getSlaChipMeta(overallMetrics.avgTatC1TatC2Sec, 1800, 3600);
          return (
            <div className="rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50/80 to-green-50/30 p-3.5 shadow-2xs">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">Acceptor Close (C1+C2)</span>
                <span className="material-symbols-outlined text-[18px] text-emerald-700">task_alt</span>
              </div>
              <div className="mt-1.5 text-xl font-black text-slate-900 font-mono">
                {formatDurationSeconds(overallMetrics.avgTatC1TatC2Sec, false)}
              </div>
              <div className="mt-1 flex items-center gap-1">
                <span className={`inline-flex items-center rounded px-1.5 py-0.2 text-[10px] font-bold ${sla.bg} ${sla.text}`}>
                  {sla.label}
                </span>
              </div>
              <p className="mt-1 text-[10px] text-slate-500">Work Complete → ACCL</p>
            </div>
          );
        })()}

        {/* KPI 6: Area Clearance & Archival (TAT C3+C4) */}
        {(() => {
          const sla = getSlaChipMeta(overallMetrics.avgTatC3TatC4Sec, 2700, 3600);
          return (
            <div className="rounded-2xl border border-amber-100 bg-gradient-to-br from-amber-50/80 to-orange-50/30 p-3.5 shadow-2xs">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">Area &amp; CLSD (C3+C4)</span>
                <span className="material-symbols-outlined text-[18px] text-amber-600">lock_reset</span>
              </div>
              <div className="mt-1.5 text-xl font-black text-slate-900 font-mono">
                {formatDurationSeconds(overallMetrics.avgTatC3TatC4Sec, false)}
              </div>
              <div className="mt-1 flex items-center gap-1">
                <span className={`inline-flex items-center rounded px-1.5 py-0.2 text-[10px] font-bold ${sla.bg} ${sla.text}`}>
                  {sla.label}
                </span>
              </div>
              <p className="mt-1 text-[10px] text-slate-500">AROP → Final CLSD</p>
            </div>
          );
        })()}
      </div>

      {/* Outliers & Live Pending Wait Ageing Strip */}
      {(tatInsights.slowestIssuance.length > 0 || tatInsights.liveWaitingQueue.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {tatInsights.slowestIssuance.length > 0 && (
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[16px] text-rose-600">trending_up</span>
                  Top Slowest Issuance Turnarounds
                </span>
                <span className="text-[10px] font-mono text-slate-400">Click row to inspect</span>
              </div>
              <div className="divide-y divide-slate-100">
                {tatInsights.slowestIssuance.map(({ record, granular }) => (
                  <button
                    key={record.permitNo}
                    type="button"
                    onClick={() => {
                      setSelectedPermitNo(record.permitNo);
                      setIsInspectorDismissed(false);
                    }}
                    className="w-full py-1.5 px-2 flex items-center justify-between text-xs hover:bg-slate-50 rounded-lg transition cursor-pointer text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-bold text-[#006398]">{record.permitNo}</span>
                      <span className="px-1.5 py-0.2 rounded bg-slate-100 text-[10px] font-mono text-slate-700">{record.type}</span>
                      <span className="text-slate-500 truncate">{record.department}</span>
                    </div>
                    <span className="font-mono font-bold text-slate-900 shrink-0">
                      {formatDurationSeconds(granular!.issuanceTatSec, false)} ({granular!.issuanceRating})
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {tatInsights.liveWaitingQueue.length > 0 && (
            <div className="rounded-2xl border border-amber-200/80 bg-amber-50/30 p-4 shadow-2xs space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[16px] text-amber-600">hourglass_top</span>
                  Longest Open Queue Ageing (Pending / Floor)
                </span>
                <span className="text-[10px] font-mono text-amber-700">Live Wait</span>
              </div>
              <div className="divide-y divide-amber-100">
                {tatInsights.liveWaitingQueue.map(({ record, granular }) => (
                  <button
                    key={record.permitNo}
                    type="button"
                    onClick={() => {
                      setSelectedPermitNo(record.permitNo);
                      setIsInspectorDismissed(false);
                    }}
                    className="w-full py-1.5 px-2 flex items-center justify-between text-xs hover:bg-amber-50/70 rounded-lg transition cursor-pointer text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-bold text-[#006398]">{record.permitNo}</span>
                      <span className="text-amber-900 font-medium truncate">{granular!.pendingStageLabel}</span>
                    </div>
                    <span className="font-mono font-bold text-amber-900 shrink-0">
                      {formatDurationMinutes(granular!.pendingAgeMin)} open
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. SEPARATE TAT FOR EACH PERMIT TYPE - Matrix with View Toggle */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-[#006398]">category</span>
              Separate Turnaround Time (TAT) by Permit Type
            </h3>
            <p className="text-xs text-slate-500">
              Granular benchmarks across Hot, Cold, CSE, Height, and Electrical for both Issuance and Closing stages.
            </p>
          </div>

          {/* Table Step View Toggle */}
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs font-bold text-slate-700">
            <button
              type="button"
              onClick={() => setTableStepView('all')}
              className={`rounded-lg px-3 py-1.5 transition cursor-pointer ${
                tableStepView === 'all' ? 'bg-white text-[#006398] shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Lifecycle Steps
            </button>
            <button
              type="button"
              onClick={() => setTableStepView('issuance')}
              className={`rounded-lg px-3 py-1.5 transition cursor-pointer ${
                tableStepView === 'issuance' ? 'bg-white text-[#006398] shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Issuance (TAT 1–5)
            </button>
            <button
              type="button"
              onClick={() => setTableStepView('closing')}
              className={`rounded-lg px-3 py-1.5 transition cursor-pointer ${
                tableStepView === 'closing' ? 'bg-white text-[#006398] shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Closing (TAT C1–C4)
            </button>
          </div>
        </div>

        {/* Benchmark Table */}
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-3.5 py-3">Permit Type</th>
                <th className="px-3 py-3 text-center">Permits</th>

                {/* Issuance Columns */}
                {(tableStepView === 'all' || tableStepView === 'issuance') && (
                  <>
                    <th className="px-2.5 py-3 text-center bg-purple-50/60 text-purple-900">
                      TAT 1 (Gas)
                    </th>
                    <th className="px-2.5 py-3 text-center bg-sky-50/60 text-sky-900">
                      TAT 2 (Appr1)
                    </th>
                    <th className="px-2.5 py-3 text-center bg-indigo-50/60 text-indigo-900">
                      TAT 3 (Appr2)
                    </th>
                    <th className="px-2.5 py-3 text-center bg-teal-50/60 text-teal-900">
                      TAT 4 (Acceptor)
                    </th>
                    <th className="px-2.5 py-3 text-center bg-emerald-50/60 text-emerald-900">
                      TAT 5 (Area Op)
                    </th>
                    <th className="px-3 py-3 text-center bg-blue-50 font-black text-blue-950">
                      Issuance TAT
                    </th>
                    <th className="px-3 py-3 text-center">Issuance SLA</th>
                  </>
                )}

                {/* Closing Columns */}
                {(tableStepView === 'all' || tableStepView === 'closing') && (
                  <>
                    <th className="px-2.5 py-3 text-center bg-amber-50/60 text-amber-900">
                      TAT C1 (Work Done)
                    </th>
                    <th className="px-2.5 py-3 text-center bg-orange-50/60 text-orange-900">
                      TAT C2 (ACCL)
                    </th>
                    <th className="px-2.5 py-3 text-center bg-rose-50/60 text-rose-900">
                      TAT C3 (AROP)
                    </th>
                    <th className="px-2.5 py-3 text-center bg-red-50/60 text-red-900">
                      TAT C4 (CLSD)
                    </th>
                    <th className="px-3 py-3 text-center bg-emerald-50 font-black text-emerald-950">
                      Closing TAT
                    </th>
                    <th className="px-3 py-3 text-center">Closing SLA</th>
                  </>
                )}

                <th className="px-3 py-3 text-right">Quick Filter</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
              {permitTypeSummaries.map((s) => {
                const isSelected = selectedTypeFilter === s.type;
                const hasData = s.count > 0;
                return (
                  <tr
                    key={s.type}
                    className={`transition ${
                      isSelected ? 'bg-blue-50/60 font-semibold' : 'hover:bg-slate-50/80'
                    }`}
                  >
                    {/* Permit Type Info */}
                    <td className="px-3.5 py-3">
                      <div className="flex items-center gap-2">
                        <PermitTypeIcon
                          icon={s.icon}
                          type={s.type}
                          size={18}
                          style={{ color: s.color }}
                        />
                        <div>
                          <div className="font-bold text-slate-900">{s.label}</div>
                          <div className="text-[10px] font-mono text-slate-400">{s.type}</div>
                        </div>
                      </div>
                    </td>

                    {/* Count */}
                    <td className="px-3 py-3 text-center">
                      <span className={`inline-flex rounded-md px-2 py-0.5 font-mono text-xs font-bold ${
                        hasData ? 'bg-slate-100 text-slate-800' : 'text-slate-400'
                      }`}>
                        {s.count}
                      </span>
                    </td>

                    {/* Issuance Values */}
                    {(tableStepView === 'all' || tableStepView === 'issuance') && (
                      <>
                        <td className="px-2.5 py-3 text-center font-mono text-xs bg-purple-50/20">
                          {hasData && s.avgTat1Sec >= 0 ? <span className="font-bold text-purple-900">{formatDurationSeconds(s.avgTat1Sec, false)}</span> : '—'}
                        </td>
                        <td className="px-2.5 py-3 text-center font-mono text-xs bg-sky-50/20">
                          {hasData && s.avgTat2Sec >= 0 ? <span className="font-bold text-sky-900">{formatDurationSeconds(s.avgTat2Sec, false)}</span> : '—'}
                        </td>
                        <td className="px-2.5 py-3 text-center font-mono text-xs bg-indigo-50/20">
                          {hasData && s.avgTat3Sec >= 0 ? <span className="font-bold text-indigo-900">{formatDurationSeconds(s.avgTat3Sec, false)}</span> : '—'}
                        </td>
                        <td className="px-2.5 py-3 text-center font-mono text-xs bg-teal-50/20">
                          {hasData && s.avgTat4Sec >= 0 ? <span className="font-bold text-teal-900">{formatDurationSeconds(s.avgTat4Sec, false)}</span> : '—'}
                        </td>
                        <td className="px-2.5 py-3 text-center font-mono text-xs bg-emerald-50/20">
                          {hasData && s.avgTat5Sec >= 0 ? <span className="font-bold text-emerald-900">{formatDurationSeconds(s.avgTat5Sec, false)}</span> : '—'}
                        </td>
                        <td className="px-3 py-3 text-center font-mono text-xs bg-blue-50/40">
                          {hasData && s.avgIssuanceSec >= 0 ? <span className="font-black text-[#006398]">{formatDurationSeconds(s.avgIssuanceSec, true)}</span> : '—'}
                        </td>
                        <td className="px-3 py-3 text-center text-xs">
                          {hasData && s.avgIssuanceSec >= 0 ? (
                            <span className="inline-flex rounded-md bg-blue-50 border border-blue-200 px-2 py-0.5 text-[11px] font-bold text-blue-900">
                              {s.issuanceRating}
                            </span>
                          ) : (
                            <span className="text-slate-400 text-[11px]">{hasData ? '⏳ Sync Pending' : '—'}</span>
                          )}
                        </td>
                      </>
                    )}

                    {/* Closing Values */}
                    {(tableStepView === 'all' || tableStepView === 'closing') && (
                      <>
                        <td className="px-2.5 py-3 text-center font-mono text-xs bg-amber-50/20">
                          {hasData && s.avgTatC1Sec >= 0 ? <span className="font-bold text-amber-900">{formatDurationSeconds(s.avgTatC1Sec, false)}</span> : '—'}
                        </td>
                        <td className="px-2.5 py-3 text-center font-mono text-xs bg-orange-50/20">
                          {hasData && s.avgTatC2Sec >= 0 ? <span className="font-bold text-orange-900">{formatDurationSeconds(s.avgTatC2Sec, false)}</span> : '—'}
                        </td>
                        <td className="px-2.5 py-3 text-center font-mono text-xs bg-rose-50/20">
                          {hasData && s.avgTatC3Sec >= 0 ? <span className="font-bold text-rose-900">{formatDurationSeconds(s.avgTatC3Sec, false)}</span> : '—'}
                        </td>
                        <td className="px-2.5 py-3 text-center font-mono text-xs bg-red-50/20">
                          {hasData && s.avgTatC4Sec >= 0 ? <span className="font-bold text-red-900">{formatDurationSeconds(s.avgTatC4Sec, false)}</span> : '—'}
                        </td>
                        <td className="px-3 py-3 text-center font-mono text-xs bg-emerald-50/40">
                          {hasData && s.avgClosingSec >= 0 ? <span className="font-black text-emerald-900">{formatDurationSeconds(s.avgClosingSec, true)}</span> : '—'}
                        </td>
                        <td className="px-3 py-3 text-center text-xs">
                          {hasData && s.avgClosingSec > 0 ? (
                            <span className="inline-flex rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                              {s.closingRating}
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                      </>
                    )}

                    {/* Quick Filter Button */}
                    <td className="px-3 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedTypeFilter(s.type === selectedTypeFilter ? 'ALL' : s.type)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition cursor-pointer ${
                          isSelected
                            ? 'bg-[#006398] text-white shadow-2xs'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {isSelected ? 'Filtered' : 'Filter'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 4. LIVE PERMIT AUDIT INSPECTOR (STEP-BY-STEP ISSUANCE & CLOSING) */}
      {inspectedRecord && inspectedRecord.granularTat && (
        <div className="rounded-2xl border-2 border-[#006398]/30 bg-white p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#006398] text-white shadow-sm">
                <span className="material-symbols-outlined text-[22px]">verified</span>
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900">
                    Live Audit Log Step-by-Step Turnaround Time
                  </h3>
                  <span className="font-mono text-sm font-bold text-[#006398] bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">
                    {inspectedRecord.permitNo}
                  </span>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                    {inspectedRecord.type}
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  Exact interval timestamps extracted from live SAP permit approvals &amp; lifecycle audit trail
                </p>
                <div className="flex items-center gap-2 flex-wrap mt-1">
                  <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200">
                    Plant: {inspectedRecord.werks || inspectedRecord.rawPermit?.Werks || '—'}
                  </span>
                  <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200" title="Functional Location">
                    FLoc: {inspectedRecord.tplnr || inspectedRecord.rawPermit?.Tplnr || '—'}
                  </span>
                  {(inspectedRecord.auart || inspectedRecord.rawPermit?.Auart) && (
                    <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200">
                      MO: {inspectedRecord.auart || inspectedRecord.rawPermit?.Auart} #{inspectedRecord.aufnr || inspectedRecord.rawPermit?.Aufnr || ''}
                      {(inspectedRecord.ktext || inspectedRecord.rawPermit?.Ktext || (inspectedRecord.rawPermit as any)?.KTEXT) ? ` • ${inspectedRecord.ktext || inspectedRecord.rawPermit?.Ktext || (inspectedRecord.rawPermit as any)?.KTEXT}` : ''}
                    </span>
                  )}
                  {(inspectedRecord.qmart || inspectedRecord.rawPermit?.Qmart) && (
                    <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                      Notif: {inspectedRecord.qmart || inspectedRecord.rawPermit?.Qmart} #{inspectedRecord.qmnum || inspectedRecord.rawPermit?.Qmnum || ''}
                      {(inspectedRecord.qmtxt || inspectedRecord.rawPermit?.Qmtxt) ? ` • ${inspectedRecord.qmtxt || inspectedRecord.rawPermit?.Qmtxt}` : ''}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {/* Stage Selector in Inspector */}
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs font-bold text-slate-700">
                <button
                  type="button"
                  onClick={() => setInspectorStage('issuance')}
                  className={`rounded-lg px-2.5 py-1.5 transition cursor-pointer ${
                    inspectorStage === 'issuance' ? 'bg-white text-[#006398] shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Issuance (1–5)
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorStage('closing')}
                  className={`rounded-lg px-2.5 py-1.5 transition cursor-pointer ${
                    inspectorStage === 'closing' ? 'bg-white text-emerald-800 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Closing (C1–C4)
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorStage('all')}
                  className={`rounded-lg px-2.5 py-1.5 transition cursor-pointer ${
                    inspectorStage === 'all' ? 'bg-white text-indigo-800 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Full Lifecycle
                </button>
              </div>

              {onOpenPermit && (
                <button
                  type="button"
                  onClick={() => onOpenPermit(inspectedRecord.permitNo)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#006398] px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#0284c7] transition cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">open_in_new</span>
                  <span>Open Permit</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsInspectorDismissed(true)}
                className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition cursor-pointer"
                title="Dismiss Inspector"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Visual Step Display matching the requested user format */}
            <div className="lg:col-span-7 flex flex-col rounded-xl border border-slate-200 bg-slate-50/70 p-4 font-mono text-xs sm:text-sm text-slate-800 space-y-3">
              <div className="font-bold text-[11px] uppercase tracking-wider text-slate-500 font-sans border-b border-slate-200 pb-1.5 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[16px] text-emerald-700">radio_button_checked</span>
                  <span>
                    {inspectorStage === 'closing'
                      ? 'Permit Closing Milestones (TAT C1–C4)'
                      : inspectorStage === 'issuance'
                      ? 'Permit Issuance Milestones (TAT 1–5)'
                      : 'End-to-End Permit Lifecycle (Issuance & Closing)'}
                  </span>
                </span>
                <span className={`font-bold font-mono text-[10px] px-2 py-0.5 rounded border ${
                  inspectedRecord.granularTat.isAuditSynced
                    ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                    : inspectedRecord.granularTat.dataSource === 'sap_headers'
                    ? 'text-blue-700 bg-blue-50 border-blue-200'
                    : 'text-amber-700 bg-amber-50 border-amber-200'
                }`}>
                  {inspectedRecord.granularTat.isAuditSynced
                    ? 'Live SAP Audit Events'
                    : inspectedRecord.granularTat.dataSource === 'sap_headers'
                    ? 'SAP Header Timestamps'
                    : 'Audit Sync Pending'}
                </span>
              </div>

              {/* Side-by-side columns when All Lifecycle is selected */}
              {inspectorStage === 'all' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 flex-1">
                  {/* Stage 1: Issuance Sub-Column */}
                  <div className="space-y-2">
                    <div className="font-bold text-[11px] uppercase tracking-wider text-blue-900 font-sans border-b border-blue-200/60 pb-1 flex items-center justify-between">
                      <span className="flex items-center gap-1">
                        <span className="material-symbols-outlined text-[14px] text-[#006398]">verified_user</span>
                        Stage 1: Issuance
                      </span>
                      <span className="font-mono text-[10px] bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded font-bold">5 Steps</span>
                    </div>

                    <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-slate-200/80 shadow-2xs text-xs">
                      <span className="font-semibold text-slate-700">Permit Created:</span>
                      <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                        {inspectedRecord.granularTat.createdTime}
                      </span>
                    </div>

                    <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-slate-200/80 shadow-2xs text-xs">
                      <span className="font-semibold text-slate-700">Gas Test Logged:</span>
                      <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                        {inspectedRecord.granularTat.gasTestTime}
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-emerald-900 font-bold text-xs">
                      <span>→ TAT 1 = {inspectedRecord.granularTat.tat1Formatted}</span>
                      <span className="text-[11px] font-black">({inspectedRecord.granularTat.tat1Rating})</span>
                    </div>

                    <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-slate-200/80 shadow-2xs text-xs">
                      <span className="font-semibold text-slate-700">Approver 1 Signed:</span>
                      <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                        {inspectedRecord.granularTat.appr1Time}
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-emerald-900 font-bold text-xs">
                      <span>→ TAT 2 = {inspectedRecord.granularTat.tat2Formatted}</span>
                      <span className="text-[11px] font-black">({inspectedRecord.granularTat.tat2Rating})</span>
                    </div>

                    <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-slate-200/80 shadow-2xs text-xs">
                      <span className="font-semibold text-slate-700">Approver 2 Signed:</span>
                      <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                        {inspectedRecord.granularTat.appr2Time}
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-emerald-900 font-bold text-xs">
                      <span>→ TAT 3 = {inspectedRecord.granularTat.tat3Formatted}</span>
                      <span className="text-[11px] font-black">({inspectedRecord.granularTat.tat3Rating})</span>
                    </div>

                    <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-slate-200/80 shadow-2xs text-xs">
                      <span className="font-semibold text-slate-700">Acceptor Accepted:</span>
                      <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                        {inspectedRecord.granularTat.acceptorTime}
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-emerald-900 font-bold text-xs">
                      <span>→ TAT 4 = {inspectedRecord.granularTat.tat4Formatted}</span>
                      <span className="text-[11px] font-black">({inspectedRecord.granularTat.tat4Rating})</span>
                    </div>

                    <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-slate-200/80 shadow-2xs text-xs">
                      <span className="font-semibold text-slate-700">Area Operator Signed:</span>
                      <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                        {inspectedRecord.granularTat.areaOpTime}
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-emerald-900 font-bold text-xs">
                      <span>→ TAT 5 = {inspectedRecord.granularTat.tat5Formatted}</span>
                      <span className="text-[11px] font-black">({inspectedRecord.granularTat.tat5Rating})</span>
                    </div>

                    <div className="flex items-center justify-between rounded-xl bg-gradient-to-r from-blue-700 to-sky-600 px-3.5 py-2 text-white font-bold shadow-2xs text-xs mt-2">
                      <span>Total Issuance: {inspectedRecord.granularTat.issuanceTatFormatted}</span>
                      <span className="bg-white/20 px-2 py-0.5 rounded text-[10px] font-black">
                        {inspectedRecord.granularTat.issuanceRating}
                      </span>
                    </div>
                  </div>

                  {/* Stage 2: Closing Sub-Column */}
                  <div className="space-y-2">
                    <div className="font-bold text-[11px] uppercase tracking-wider text-teal-900 font-sans border-b border-teal-200/60 pb-1 flex items-center justify-between">
                      <span className="flex items-center gap-1">
                        <span className="material-symbols-outlined text-[14px] text-teal-700">lock_reset</span>
                        Stage 2: Closing
                      </span>
                      <span className="font-mono text-[10px] bg-teal-100 text-teal-800 px-1.5 py-0.5 rounded font-bold">4 Steps</span>
                    </div>

                    {/* Step C1: Work Completion */}
                    <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-slate-200/80 shadow-2xs text-xs">
                      <span className="font-semibold text-slate-700">Work Completed:</span>
                      <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                        {inspectedRecord.granularTat.workCompleteTime || 'Pending'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-amber-900 font-bold text-xs">
                      <span>→ TAT C1 = {inspectedRecord.granularTat.tatC1Formatted}</span>
                      <span className="text-[11px] font-black">({inspectedRecord.granularTat.tatC1Rating})</span>
                    </div>

                    {/* Step C2: Acceptor Closure */}
                    <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-slate-200/80 shadow-2xs text-xs">
                      <span className="font-semibold text-slate-700">Acceptor Handover:</span>
                      <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                        {inspectedRecord.granularTat.acceptorClosureTime || 'Pending'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-orange-50 border border-orange-200 px-2.5 py-1.5 text-orange-900 font-bold text-xs">
                      <span>→ TAT C2 = {inspectedRecord.granularTat.tatC2Formatted}</span>
                      <span className="text-[11px] font-black">({inspectedRecord.granularTat.tatC2Rating})</span>
                    </div>

                    {/* Step C3: Area Clearance */}
                    <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-slate-200/80 shadow-2xs text-xs">
                      <span className="font-semibold text-slate-700">Area Clearance:</span>
                      <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                        {inspectedRecord.granularTat.areaOpClosureTime || 'Pending'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-1.5 text-rose-900 font-bold text-xs">
                      <span>→ TAT C3 = {inspectedRecord.granularTat.tatC3Formatted}</span>
                      <span className="text-[11px] font-black">({inspectedRecord.granularTat.tatC3Rating})</span>
                    </div>

                    {/* Step C4: Final Issuer Close */}
                    <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-slate-200/80 shadow-2xs text-xs">
                      <span className="font-semibold text-slate-700">Issuer Final Close:</span>
                      <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                        {inspectedRecord.granularTat.closedTime || 'Pending'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-red-50 border border-red-200 px-2.5 py-1.5 text-red-900 font-bold text-xs">
                      <span>→ TAT C4 = {inspectedRecord.granularTat.tatC4Formatted}</span>
                      <span className="text-[11px] font-black">({inspectedRecord.granularTat.tatC4Rating})</span>
                    </div>

                    <div className="flex items-center justify-between rounded-xl bg-gradient-to-r from-teal-700 to-emerald-600 px-3.5 py-2 text-white font-bold shadow-2xs text-xs mt-2">
                      <span>Total Closing: {inspectedRecord.granularTat.closingTatFormatted}</span>
                      <span className="bg-white/20 px-2 py-0.5 rounded text-[10px] font-black">
                        {inspectedRecord.granularTat.closingRating}
                      </span>
                    </div>
                  </div>
                </div>
              ) : inspectorStage === 'issuance' ? (
                /* Single column Issuance */
                <div className="space-y-2.5 flex-1">
                  <div className="flex items-center justify-between bg-white p-2.5 rounded-lg border border-slate-200/80 shadow-2xs">
                    <span className="font-semibold text-slate-700">Permit Created:</span>
                    <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                      {inspectedRecord.granularTat.createdTime}
                    </span>
                  </div>

                  <div className="flex items-center justify-between bg-white p-2.5 rounded-lg border border-slate-200/80 shadow-2xs">
                    <span className="font-semibold text-slate-700">Gas Test Logged:</span>
                    <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                      {inspectedRecord.granularTat.gasTestTime}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-emerald-900 font-bold">
                    <span>→ TAT 1 = {inspectedRecord.granularTat.tat1Formatted}</span>
                    <span className="text-xs font-black">({inspectedRecord.granularTat.tat1Rating})</span>
                  </div>

                  <div className="flex items-center justify-between bg-white p-2.5 rounded-lg border border-slate-200/80 shadow-2xs">
                    <span className="font-semibold text-slate-700">Approver 1 Signed:</span>
                    <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                      {inspectedRecord.granularTat.appr1Time}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-emerald-900 font-bold">
                    <span>→ TAT 2 = {inspectedRecord.granularTat.tat2Formatted}</span>
                    <span className="text-xs font-black">({inspectedRecord.granularTat.tat2Rating})</span>
                  </div>

                  <div className="flex items-center justify-between bg-white p-2.5 rounded-lg border border-slate-200/80 shadow-2xs">
                    <span className="font-semibold text-slate-700">Approver 2 Signed:</span>
                    <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                      {inspectedRecord.granularTat.appr2Time}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-emerald-900 font-bold">
                    <span>→ TAT 3 = {inspectedRecord.granularTat.tat3Formatted}</span>
                    <span className="text-xs font-black">({inspectedRecord.granularTat.tat3Rating})</span>
                  </div>

                  <div className="flex items-center justify-between bg-white p-2.5 rounded-lg border border-slate-200/80 shadow-2xs">
                    <span className="font-semibold text-slate-700">Acceptor Accepted:</span>
                    <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                      {inspectedRecord.granularTat.acceptorTime}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-emerald-900 font-bold">
                    <span>→ TAT 4 = {inspectedRecord.granularTat.tat4Formatted}</span>
                    <span className="text-xs font-black">({inspectedRecord.granularTat.tat4Rating})</span>
                  </div>

                  <div className="flex items-center justify-between bg-white p-2.5 rounded-lg border border-slate-200/80 shadow-2xs">
                    <span className="font-semibold text-slate-700">Area Operator Signed:</span>
                    <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                      {inspectedRecord.granularTat.areaOpTime}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-emerald-900 font-bold">
                    <span>→ TAT 5 = {inspectedRecord.granularTat.tat5Formatted}</span>
                    <span className="text-xs font-black">({inspectedRecord.granularTat.tat5Rating})</span>
                  </div>

                  <div className="flex items-center justify-between rounded-xl bg-gradient-to-r from-blue-700 to-sky-600 px-4 py-3 text-white font-bold shadow-sm">
                    <span className="text-sm">Total Issuance TAT: {inspectedRecord.granularTat.issuanceTatFormatted}</span>
                    <span className="text-xs bg-white/20 px-2 py-0.5 rounded font-black">
                      ({inspectedRecord.granularTat.issuanceRating})
                    </span>
                  </div>
                </div>
              ) : (
                /* Single column Closing */
                <div className="space-y-2.5 flex-1">
                  <div className="flex items-center justify-between bg-white p-2.5 rounded-lg border border-slate-200/80 shadow-2xs">
                    <span className="font-semibold text-slate-700">Work Completed Confirmed:</span>
                    <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                      {inspectedRecord.granularTat.workCompleteTime || 'Pending'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-amber-900 font-bold">
                    <span>→ TAT C1 (Work Completion) = {inspectedRecord.granularTat.tatC1Formatted}</span>
                    <span className="text-xs font-black">({inspectedRecord.granularTat.tatC1Rating})</span>
                  </div>

                  <div className="flex items-center justify-between bg-white p-2.5 rounded-lg border border-slate-200/80 shadow-2xs">
                    <span className="font-semibold text-slate-700">Acceptor Handover (ACCL):</span>
                    <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                      {inspectedRecord.granularTat.acceptorClosureTime || 'Pending'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-lg bg-orange-50 border border-orange-200 px-3 py-2 text-orange-900 font-bold">
                    <span>→ TAT C2 (Acceptor Closure) = {inspectedRecord.granularTat.tatC2Formatted}</span>
                    <span className="text-xs font-black">({inspectedRecord.granularTat.tatC2Rating})</span>
                  </div>

                  <div className="flex items-center justify-between bg-white p-2.5 rounded-lg border border-slate-200/80 shadow-2xs">
                    <span className="font-semibold text-slate-700">Area Operator Clearance (AROP):</span>
                    <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                      {inspectedRecord.granularTat.areaOpClosureTime || 'Pending'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-rose-900 font-bold">
                    <span>→ TAT C3 (Site Inspection &amp; De-Isolation) = {inspectedRecord.granularTat.tatC3Formatted}</span>
                    <span className="text-xs font-black">({inspectedRecord.granularTat.tatC3Rating})</span>
                  </div>

                  <div className="flex items-center justify-between bg-white p-2.5 rounded-lg border border-slate-200/80 shadow-2xs">
                    <span className="font-semibold text-slate-700">Issuer Final Closure (CLSD):</span>
                    <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                      {inspectedRecord.granularTat.closedTime || 'Pending'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-red-900 font-bold">
                    <span>→ TAT C4 (Final Archival) = {inspectedRecord.granularTat.tatC4Formatted}</span>
                    <span className="text-xs font-black">({inspectedRecord.granularTat.tatC4Rating})</span>
                  </div>

                  <div className="flex items-center justify-between rounded-xl bg-gradient-to-r from-teal-700 to-emerald-600 px-4 py-3 text-white font-bold shadow-sm">
                    <span className="text-sm">Total Closing TAT: {inspectedRecord.granularTat.closingTatFormatted}</span>
                    <span className="text-xs bg-white/20 px-2 py-0.5 rounded font-black">
                      (Closing Cycle: {inspectedRecord.granularTat.closingRating})
                    </span>
                  </div>
                </div>
              )}

              {/* End-to-End Grand Total Banner spanning across */}
              {inspectorStage === 'all' && (
                <div className="flex items-center justify-between rounded-xl bg-gradient-to-r from-slate-800 to-indigo-900 px-4 py-3 text-white font-bold shadow-sm mt-1">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px] text-indigo-300">all_inclusive</span>
                    <span className="text-xs sm:text-sm">Full Lifecycle Turnaround Time: {inspectedRecord.granularTat.totalCycleTatFormatted}</span>
                  </div>
                  <span className="text-[11px] bg-white/20 px-2.5 py-0.5 rounded font-mono font-black">
                    End-to-End Cycle
                  </span>
                </div>
              )}
            </div>

            {/* Audit Timeline & Responsibilities - OPTIMIZED SPACE & NO VERTICAL GAPS */}
            <div className="lg:col-span-5 flex flex-col rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-xs">
              <div className="font-bold text-[11px] uppercase tracking-wider text-slate-500 font-sans border-b border-slate-100 pb-2 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-slate-800">
                  <span className="material-symbols-outlined text-[17px] text-[#006398]">timeline</span>
                  <span>Timeline &amp; Actor Responsibilities</span>
                </div>
                <span className="text-[10px] text-slate-600 font-mono bg-slate-100 px-2.5 py-0.5 rounded-full font-bold">
                  {inspectorStage === 'closing'
                    ? '4 Closing Steps'
                    : inspectorStage === 'issuance'
                    ? '5 Issuance Steps'
                    : '9 Lifecycle Steps'}
                </span>
              </div>

              {/* Executive Performance Strip: Utilizes space cleanly and shows actionable SLA insights */}
              <div className="grid grid-cols-3 gap-2 bg-slate-50/90 p-2.5 rounded-xl border border-slate-200/70 text-[11px]">
                <div className="flex flex-col">
                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Fastest Step</span>
                  <span
                    className="font-bold text-emerald-700 truncate"
                    title={inspectorMetrics.fastest ? `${inspectorMetrics.fastest.label} (${inspectorMetrics.fastest.durationFormatted})` : undefined}
                  >
                    {inspectorMetrics.fastest ? `⚡ Step ${inspectorMetrics.fastest.stepNo}: ${inspectorMetrics.fastest.durationFormatted}` : '—'}
                  </span>
                </div>
                <div className="flex flex-col border-x border-slate-200/70 px-2">
                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Longest Step</span>
                  <span
                    className="font-bold text-amber-700 truncate"
                    title={inspectorMetrics.longest ? `${inspectorMetrics.longest.label} (${inspectorMetrics.longest.durationFormatted})` : undefined}
                  >
                    {inspectorMetrics.longest ? `⏱️ Step ${inspectorMetrics.longest.stepNo}: ${inspectorMetrics.longest.durationFormatted}` : '—'}
                  </span>
                </div>
                <div className="flex flex-col pl-1">
                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Milestones</span>
                  <span className="font-bold text-[#006398] truncate">
                    ✓ {inspectorMetrics.completedCount} of {activeInspectorSteps.length} Logged
                  </span>
                </div>
              </div>

              {/* Timeline Cards Container: Starts immediately below header, tightly stacked */}
              <div className="space-y-2.5 overflow-y-auto max-h-[580px] pr-1 text-xs">
                {activeInspectorSteps.map((step: GranularTatStep) => (
                  <div
                    key={step.id}
                    className={`flex flex-col gap-1.5 rounded-xl border p-3 transition-all ${
                      step.status === 'completed'
                        ? 'border-slate-200/90 bg-slate-50/70 hover:bg-slate-50 shadow-2xs'
                        : step.status === 'in_progress'
                        ? 'border-blue-300 bg-blue-50/40 shadow-xs'
                        : 'border-dashed border-slate-200 bg-white opacity-70'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 font-bold text-slate-800">
                        <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-mono font-bold ${
                          String(step.stepNo).startsWith('C')
                            ? 'bg-teal-100 text-teal-800 border border-teal-200'
                            : 'bg-blue-100 text-[#006398] border border-blue-200'
                        }`}>
                          {step.stepNo}
                        </span>
                        <span className="truncate">{step.label}</span>
                      </div>
                      <span className={`text-[11px] font-bold font-mono px-2 py-0.5 rounded-full ${
                        step.performance === 'optimal' || step.performance === 'excellent'
                          ? 'bg-emerald-100 text-emerald-800'
                          : step.performance === 'acceptable'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-red-100 text-red-800'
                      }`}>
                        {step.performanceLabel}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-600 font-mono">
                      <span className="truncate max-w-[240px] text-slate-500">{step.fromEvent} → {step.toEvent}</span>
                      <span className="font-bold text-slate-900 bg-white px-2 py-0.5 rounded-md border border-slate-200 shadow-2xs">
                        {step.durationFormatted}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-slate-500 border-t border-slate-200/60 pt-1.5 mt-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[14px] text-slate-400">person</span>
                        <span>Actor: <strong className="text-slate-700">{step.actor || 'Authorized Safety Officer'}</strong></span>
                      </div>
                      <div className="flex items-center gap-1 font-mono text-slate-500">
                        <span className="material-symbols-outlined text-[13px] text-slate-400">schedule</span>
                        <span>{step.startTimestamp || '—'} → {step.endTimestamp || '—'}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Permit Quick Meta */}
              <div className="border-t border-slate-100 pt-3 flex items-center justify-between text-xs text-slate-500">
                <div className="flex items-center gap-2">
                  <span>Department: <strong className="text-slate-700">{inspectedRecord.department}</strong></span>
                  <span className="text-slate-300">•</span>
                  <span>Permit: <strong className="text-slate-700 font-mono">{inspectedRecord.permitNo}</strong></span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span>Status:</span>
                  <span className="font-bold text-slate-800 font-mono bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                    {inspectedRecord.status}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5. GRANULAR MASTER TABLE */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-[#006398]">table_chart</span>
              Granular Turnaround Time Master Ledger ({filteredRecords.length} Permits)
            </h3>
            <p className="text-xs text-slate-500">
              Click any permit row (or press Enter) to inspect step-by-step timestamps. Toggle step columns for laptop or wide-screen review.
            </p>
          </div>

          <div className="inline-flex w-fit items-center rounded-xl border border-slate-200 bg-slate-50 p-1 shadow-2xs">
            <button
              type="button"
              onClick={() => setShowDetailedSteps(false)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                !showDetailedSteps
                  ? 'bg-[#006398] text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
              title="Compact summary view fitted for laptop screens"
            >
              Summary View
            </button>
            <button
              type="button"
              onClick={() => setShowDetailedSteps(true)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                showDetailedSteps
                  ? 'bg-[#006398] text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
              title="Expand all 9 individual Issuance (1–5) and Closing (C1–C4) columns"
            >
              All 9 Step Columns
            </button>
          </div>
        </div>

        {filteredRecords.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-8 text-center text-xs text-slate-500">
            No permits found matching your search or filter criteria.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-3">Permit #</th>
                  <th className="px-3 py-3">Type</th>
                  <th className="px-3 py-3">Plant / Asset</th>
                  <th className="px-3 py-3">SAP Ref</th>
                  <th className="px-3 py-3">Department</th>

                  {/* Issuance columns */}
                  {showDetailedSteps && (
                    <>
                      <th className="px-2.5 py-3 text-center bg-purple-50/60 text-purple-900">
                        TAT 1 (Gas)
                      </th>
                      <th className="px-2.5 py-3 text-center bg-sky-50/60 text-sky-900">
                        TAT 2 (Appr1)
                      </th>
                      <th className="px-2.5 py-3 text-center bg-indigo-50/60 text-indigo-900">
                        TAT 3 (Appr2)
                      </th>
                      <th className="px-2.5 py-3 text-center bg-teal-50/60 text-teal-900">
                        TAT 4 (Acceptor)
                      </th>
                      <th className="px-2.5 py-3 text-center bg-emerald-50/60 text-emerald-900">
                        TAT 5 (Area Op)
                      </th>
                    </>
                  )}
                  <th className="px-3 py-3 text-center bg-blue-50 font-black text-blue-950">
                    Issuance TAT
                  </th>

                  {/* Closing columns */}
                  {showDetailedSteps && (
                    <>
                      <th className="px-2.5 py-3 text-center bg-amber-50/60 text-amber-900">
                        TAT C1 (Work)
                      </th>
                      <th className="px-2.5 py-3 text-center bg-orange-50/60 text-orange-900">
                        TAT C2 (ACCL)
                      </th>
                      <th className="px-2.5 py-3 text-center bg-rose-50/60 text-rose-900">
                        TAT C3 (AROP)
                      </th>
                      <th className="px-2.5 py-3 text-center bg-red-50/60 text-red-900">
                        TAT C4 (CLSD)
                      </th>
                    </>
                  )}
                  <th className="px-3 py-3 text-center bg-emerald-50 font-black text-emerald-950">
                    Closing TAT
                  </th>

                  <th className="px-3 py-3 text-center">Status</th>
                  <th className="px-3 py-3 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                {filteredRecords.map((r) => {
                  const g = r.granularTat;
                  const isCurrent = inspectedRecord?.permitNo === r.permitNo;
                  const selectRow = () => {
                    setSelectedPermitNo(r.permitNo);
                    setIsInspectorDismissed(false);
                  };
                  return (
                    <tr
                      key={r.permitNo}
                      tabIndex={0}
                      onClick={selectRow}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          selectRow();
                        }
                      }}
                      className={`cursor-pointer transition focus:outline-none focus:bg-blue-50/80 ${
                        isCurrent ? 'bg-blue-50/70 font-semibold' : 'hover:bg-slate-50'
                      }`}
                    >
                      {/* Permit No */}
                      <td className="px-3 py-2.5 font-mono font-bold text-[#006398] whitespace-nowrap">
                        {r.permitNo}
                      </td>

                      {/* Type */}
                      <td className="px-3 py-2.5">
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                          {g?.permitType || r.type}
                        </span>
                      </td>

                      {/* Plant / Asset */}
                      <td className="px-3 py-2.5 font-mono text-slate-700 text-[11px]">
                        <div className="flex flex-col gap-0.5">
                          <span className="inline-flex w-fit px-1.5 py-0.2 rounded bg-slate-100 border border-slate-200 font-bold text-[10px]">
                            {r.werks || r.rawPermit?.Werks || '—'}
                          </span>
                          <span
                            className="max-w-[140px] truncate text-slate-600"
                            title={r.tplnr || r.rawPermit?.Tplnr || r.location || '—'}
                          >
                            {r.tplnr || r.rawPermit?.Tplnr || r.location || '—'}
                          </span>
                        </div>
                      </td>

                      {/* Ref / MO Type */}
                      <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap text-[11px]">
                        {(r.auart || r.rawPermit?.Auart) ? (
                          <div className="flex flex-col gap-0.5">
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200 w-fit">
                              MO: {r.auart || r.rawPermit?.Auart} #{r.aufnr || r.rawPermit?.Aufnr || ''}
                            </span>
                            {(r.ktext || r.rawPermit?.Ktext || (r.rawPermit as any)?.KTEXT) && (
                              <span
                                className="text-[10px] text-slate-500 truncate max-w-[130px]"
                                title={r.ktext || r.rawPermit?.Ktext || (r.rawPermit as any)?.KTEXT}
                              >
                                {r.ktext || r.rawPermit?.Ktext || (r.rawPermit as any)?.KTEXT}
                              </span>
                            )}
                          </div>
                        ) : (r.qmart || r.rawPermit?.Qmart) ? (
                          <div className="flex flex-col gap-0.5">
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 w-fit">
                              Notif: {r.qmart || r.rawPermit?.Qmart} #{r.qmnum || r.rawPermit?.Qmnum || ''}
                            </span>
                            {(r.qmtxt || r.rawPermit?.Qmtxt) && (
                              <span
                                className="text-[10px] text-slate-500 truncate max-w-[130px]"
                                title={r.qmtxt || r.rawPermit?.Qmtxt}
                              >
                                {r.qmtxt || r.rawPermit?.Qmtxt}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      {/* Department */}
                      <td className="px-3 py-2.5 max-w-[140px] truncate text-slate-600">
                        {r.department}
                      </td>

                      {/* Issuance Steps */}
                      {showDetailedSteps && (
                        <>
                          <td className="px-2.5 py-2.5 text-center font-mono bg-purple-50/20">
                            <span className="font-bold text-purple-900">{g?.tat1Formatted || '—'}</span>
                          </td>
                          <td className="px-2.5 py-2.5 text-center font-mono bg-sky-50/20">
                            <span className="font-bold text-sky-900">{g?.tat2Formatted || '—'}</span>
                          </td>
                          <td className="px-2.5 py-2.5 text-center font-mono bg-indigo-50/20">
                            <span className="font-bold text-indigo-900">{g?.tat3Formatted || '—'}</span>
                          </td>
                          <td className="px-2.5 py-2.5 text-center font-mono bg-teal-50/20">
                            <span className="font-bold text-teal-900">{g?.tat4Formatted || '—'}</span>
                          </td>
                          <td className="px-2.5 py-2.5 text-center font-mono bg-emerald-50/20">
                            <span className="font-bold text-emerald-900">{g?.tat5Formatted || '—'}</span>
                          </td>
                        </>
                      )}
                      <td className="px-3 py-2.5 text-center font-mono bg-blue-50/40 whitespace-nowrap">
                        <span className="font-black text-[#006398]">{g?.issuanceTatFormatted || '—'}</span>
                      </td>

                      {/* Closing Steps */}
                      {showDetailedSteps && (
                        <>
                          <td className="px-2.5 py-2.5 text-center font-mono bg-amber-50/20">
                            <span className="font-bold text-amber-900">{g?.tatC1Formatted || '—'}</span>
                          </td>
                          <td className="px-2.5 py-2.5 text-center font-mono bg-orange-50/20">
                            <span className="font-bold text-orange-900">{g?.tatC2Formatted || '—'}</span>
                          </td>
                          <td className="px-2.5 py-2.5 text-center font-mono bg-rose-50/20">
                            <span className="font-bold text-rose-900">{g?.tatC3Formatted || '—'}</span>
                          </td>
                          <td className="px-2.5 py-2.5 text-center font-mono bg-red-50/20">
                            <span className="font-bold text-red-900">{g?.tatC4Formatted || '—'}</span>
                          </td>
                        </>
                      )}
                      <td className="px-3 py-2.5 text-center font-mono bg-emerald-50/40 whitespace-nowrap">
                        <span className="font-black text-emerald-900">{g?.closingTatFormatted || '—'}</span>
                      </td>

                      {/* Status */}
                      <td className="px-3 py-2.5 text-center">
                        {(() => {
                          const st = formatPermitStatusLabel(r.status);
                          return (
                            <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700 whitespace-nowrap" title={st.code}>
                              {st.label}
                            </span>
                          );
                        })()}
                      </td>

                      {/* Inspect Button */}
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            selectRow();
                          }}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition cursor-pointer ${
                            isCurrent
                              ? 'bg-[#006398] text-white shadow-2xs'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {isCurrent ? 'Viewing' : 'Inspect'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
