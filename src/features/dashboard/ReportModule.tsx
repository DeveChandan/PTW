import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { ModuleDefinition, SapUser } from '../../core/auth/sapAuthContext';
import { sitePermitApi } from '../../core/api/modules/sitePermit.api';
import { isolationApi } from '../../core/api/modules/isolation.api';
import { toast } from '../../shared/context/ToastContext';
import { PLANT_OPTIONS, getDefaultPlantFilter, formatPlantLabel } from '../../core/ptw/plants';

import {
  todayISO,
  dateToISO,
  getPresetStart,
  formatDate,
  exportToCSV,
  convertSapToReportRecords,
  formatDurationMinutes,
  formatPermitStatusLabel,
  getPermitTypeMeta,
  getIsolationTypeMeta,
  computeAssetHotspots,
  computeMaintenanceMix,
  type Category,
  type Preset,
  type ReportRecord,
} from './reports/reportConstants';

import { PermitTypeCode } from './reports/PermitTypeCode';
import { IsolationType } from './reports/IsolationType';
import { ReportAnalytics } from './reports/ReportAnalytics';
import { PermitTatAnalytics } from './reports/PermitTatAnalytics';
import { UserPerformanceReport } from './reports/UserPerformanceReport';
import { PermitTypeIcon } from '../../shared/components/PermitTypeIcon';

export interface ReportModuleProps {
  module: ModuleDefinition;
  user: SapUser | null;
  onBack?: () => void;
  onOpenPermit?: (permitNo: string) => void;
}

const PLANTS = [
  ...PLANT_OPTIONS.map((p) => ({ id: p.code, name: p.label, location: p.location })),
  { id: 'ALL', name: 'ALL - All Operating Plants', location: 'All Sites' },
];

export type DatePreset = 'THIS_MONTH' | 'LAST_WEEK' | 'TODAY' | 'LAST_30_DAYS' | 'ALL' | 'CUSTOM';

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 px-5 py-14 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-slate-200/80 text-2xl font-mono text-slate-500 shadow-inner">
        ∅
      </div>
      <h3 className="text-base font-bold text-slate-800">{message}</h3>
      <p className="mt-2 max-w-md text-xs sm:text-sm text-slate-500">
        Try modifying the date range or clearing the active search and category filters.
      </p>
    </div>
  );
}

function getTypeMeta(category: Category, type: string) {
  return category === 'permit' ? getPermitTypeMeta(type) : getIsolationTypeMeta(type);
}

// In-memory module-level cache to reduce redundant SAP Gateway API calls across tab switches
// Composite key: plantId::dateFrom::dateTo (ensures 0 extra API calls when toggling tabs or revisiting presets)
const plantReportCache = new Map<string, { records: ReportRecord[]; timestamp: number }>();
const REPORT_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes TTL

// Lean $select projection: fetch only necessary fields for reporting, slashing payload by 85%
const REPORT_PERMIT_SELECT_FIELDS = [
  'Permit_No',
  'PermitType',
  'Status',
  'Werks',
  'Tplnr',
  'Auart',
  'Qmart',
  'Aufnr',
  'Qmnum',
  'Ktext',
  'Qmtxt',
  'JobDesc',
  'Equnr',
  'ExecDept',
  'Arbpl',
  'AreaLoc',
  'ValidFromD',
  'ValidFromT',
  'ValidToD',
  'ValidToT',
  'Erdat',
  'Erzet',
  'VerifiedBy',
  'VerifiedDate',
  'VerifiedTime',
  'ApprovedBy',
  'ApprovedDate',
  'ApprovedTime',
  'IssuedBy',
  'IssuedDate',
  'IssuedTime',
  'Aedat',
  'Aezet',
  'LastChangedAt',
  'WorkCompleted',
  'ClosedByAcceptor',
  'ClosedByAreaOpp',
  'GasTestRequired',
  'IsolationRequired',
  'IsolationNo',
  'LotoCertNo',
  'Aenam',
  'Ernam',
  'PermitIssuer',
];

function getReportCacheKey(plantId?: string, dateFrom?: string, dateTo?: string): string {
  const p = (plantId || 'ALL').trim().toUpperCase();
  const f = (dateFrom || 'ALL').trim();
  const t = (dateTo || 'ALL').trim();
  return `${p}::${f}::${t}`;
}

// Helper to access persistent cache (sessionStorage + in-memory)
function getCachedReportData(plantId?: string, dateFrom?: string, dateTo?: string): { records: ReportRecord[]; timestamp: number } | null {
  const key = getReportCacheKey(plantId, dateFrom, dateTo);
  // 1. In-memory check (0ms)
  const mem = plantReportCache.get(key);
  if (mem && Date.now() - mem.timestamp < REPORT_CACHE_TTL_MS && mem.records.length > 0) {
    return mem;
  }
  // 2. SessionStorage check (persists across module navigations and page reloads)
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const raw = window.sessionStorage.getItem(`ptw_report_cache_v2_${key}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.records) && Date.now() - parsed.timestamp < REPORT_CACHE_TTL_MS) {
          plantReportCache.set(key, parsed);
          return parsed;
        }
      }
    }
  } catch (err) {
    console.warn('[ReportModule] Could not access sessionStorage cache:', err);
  }
  return null;
}

function setCachedReportData(plantId: string | undefined, dateFrom: string | undefined, dateTo: string | undefined, records: ReportRecord[], timestamp: number) {
  const key = getReportCacheKey(plantId, dateFrom, dateTo);
  plantReportCache.set(key, { records, timestamp });
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(
        `ptw_report_cache_v2_${key}`,
        JSON.stringify({ records, timestamp })
      );
    }
  } catch (err) {
    console.warn('[ReportModule] Could not save cache to sessionStorage:', err);
  }
}

export const ReportModule: React.FC<ReportModuleProps> = ({
  user,
  onBack,
  onOpenPermit,
}) => {
  const today = todayISO();

  // Selected Plant & Live Sync
  const [selectedPlant, setSelectedPlant] = useState<string>(getDefaultPlantFilter(user?.plant));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date>(new Date());

  // Global Creation Date Range State (matching SAP OData V4 Erdat ge ... and Erdat le ...)
  const initialMonthRange = useMemo(() => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const firstDay = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
    const lastDayObj = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const lastDay = `${lastDayObj.getFullYear()}-${pad(lastDayObj.getMonth() + 1)}-${pad(lastDayObj.getDate())}`;
    return { from: firstDay, to: lastDay };
  }, []);

  const [datePreset, setDatePreset] = useState<DatePreset>('THIS_MONTH');
  const [dateFrom, setDateFrom] = useState<string>(initialMonthRange.from);
  const [dateTo, setDateTo] = useState<string>(initialMonthRange.to);

  // Master records (strictly live data from SAP or persistent cache for plant + date window)
  const [records, setRecords] = useState<ReportRecord[]>(() => {
    const cached = getCachedReportData(getDefaultPlantFilter(user?.plant), initialMonthRange.from, initialMonthRange.to);
    return cached ? cached.records : [];
  });

  // Active Tab
  const [activeTab, setActiveTab] = useState<'overall' | Category | 'analytics' | 'tat' | 'users'>('overall');

  // Overall Tab Records View: 'all' (full date window), 'live' (last 3 months), or 'archived' (> 3 months)
  const [recordView, setRecordView] = useState<'all' | 'live' | 'archived'>('all');

  // Overall Tab Search & Filters
  const [overallSearchQuery, setOverallSearchQuery] = useState('');
  const [overallCategoryFilter, setOverallCategoryFilter] = useState<'ALL' | 'permit' | 'isolation'>('ALL');
  const [overallStatusFilter, setOverallStatusFilter] = useState<
    'ALL' | 'ACTIVE' | 'OVERDUE' | 'PENDING' | 'CLOSURE' | 'REJECTED' | 'CLOSED'
  >('ALL');
  const [overallDeptFilter, setOverallDeptFilter] = useState('ALL');
  const [truncationInfo, setTruncationInfo] = useState<{ fetched: number; total?: number; cap: number } | null>(null);
  const [overallSortField, setOverallSortField] = useState<
    'date' | 'category' | 'permitNo' | 'type' | 'department' | 'werks' | 'tplnr' | 'auart' | 'creationTat' | 'approvalTat' | 'workTat' | 'closingTat' | 'totalTat'
  >('date');
  const [overallSortDirection, setOverallSortDirection] = useState<'asc' | 'desc'>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(50);

  // Permit & Isolation date filters stay synchronized automatically for consistent cross-tab comparisons.
  const isDateSyncEnabled = true;

  // Filter States for Permit and Isolation Matrix Tables
  const [permitStart, setPermitStart] = useState(initialMonthRange.from);
  const [permitEnd, setPermitEnd] = useState(initialMonthRange.to);
  const [isolationStart, setIsolationStart] = useState(initialMonthRange.from);
  const [isolationEnd, setIsolationEnd] = useState(initialMonthRange.to);

  const [permitPresets, setPermitPresets] = useState<Preset[]>([]);
  const [isolationPresets, setIsolationPresets] = useState<Preset[]>([]);

  const [permitPresetOpen, setPermitPresetOpen] = useState(false);
  const [isolationPresetOpen, setIsolationPresetOpen] = useState(false);

  const [permitSearchOpen, setPermitSearchOpen] = useState(false);
  const [isolationSearchOpen, setIsolationSearchOpen] = useState(false);
  const [permitSearch, setPermitSearch] = useState('');
  const [isolationSearch, setIsolationSearch] = useState('');

  // Drill-down Modal State
  const [drillDownModal, setDrillDownModal] = useState<{
    isOpen: boolean;
    title: string;
    subtitle: string;
    records: ReportRecord[];
  } | null>(null);

  // Single Record Detail Modal
  const [selectedRecordForDetail, setSelectedRecordForDetail] = useState<ReportRecord | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  // Quick creation date presets matching SAP OData V4 Erdat filter
  const applyDatePreset = (preset: DatePreset) => {
    setDatePreset(preset);
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const toYMD = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    let from = '';
    let to = '';

    if (preset === 'TODAY') {
      from = toYMD(now);
      to = toYMD(now);
    } else if (preset === 'LAST_WEEK') {
      const past = new Date(now);
      past.setDate(past.getDate() - 7);
      from = toYMD(past);
      to = toYMD(now);
    } else if (preset === 'THIS_MONTH') {
      const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
      const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      from = toYMD(firstDay);
      to = toYMD(lastDay);
    } else if (preset === 'LAST_30_DAYS') {
      const past = new Date(now);
      past.setDate(past.getDate() - 30);
      from = toYMD(past);
      to = toYMD(now);
    } else if (preset === 'ALL') {
      from = '';
      to = '';
    }

    setDateFrom(from);
    setDateTo(to);
    setPermitStart(from);
    setPermitEnd(to || today);
    setIsolationStart(from);
    setIsolationEnd(to || today);
    setCurrentPage(1);
    void loadData(selectedPlant, false, from, to);
  };

  // 1. Fetch Live SAP Records on Mount / Plant / Date Change (optimized with composite cache & lean $select)
  const loadData = async (
    plantId = selectedPlant,
    forceRefresh = false,
    fFrom = dateFrom,
    fTo = dateTo
  ) => {
    // Return cached records immediately if fresh and not explicitly forced (0 API calls!)
    if (!forceRefresh) {
      const cached = getCachedReportData(plantId, fFrom, fTo);
      if (cached && cached.records.length > 0) {
        setRecords(cached.records);
        setLastRefreshedAt(new Date(cached.timestamp));
        return;
      }
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsRefreshing(true);

    try {
      const fetchTop = fFrom || fTo ? 500 : 1000;
      const [permitRes, isolationRes] = await Promise.all([
        sitePermitApi
          .list({
            plant: plantId === 'ALL' ? '' : plantId,
            search: '',
            skip: 0,
            top: fetchTop,
            signal: controller.signal,
            type: 'ALL',
            status: 'ALL',
            dateFrom: fFrom,
            dateTo: fTo,
            select: REPORT_PERMIT_SELECT_FIELDS,
            expand: ['_WorkType'],
          })
          .catch((err) => {
            console.warn('[ReportModule] sitePermitApi.list failed:', err);
            return [];
          }),
        isolationApi
          .list({
            dateFrom: fFrom || undefined,
            dateTo: fTo || undefined,
            signal: controller.signal,
            forceRefresh,
          })
          .catch((err) => {
            console.warn('[ReportModule] isolationApi.list failed:', err);
            return [];
          }),
      ]);

      const fetchedLen = Array.isArray(permitRes) ? permitRes.length : 0;
      const serverTotal = (permitRes as any)?.totalCount;
      if (fetchedLen >= fetchTop || (typeof serverTotal === 'number' && serverTotal > fetchedLen)) {
        setTruncationInfo({ fetched: fetchedLen, total: serverTotal, cap: fetchTop });
      } else {
        setTruncationInfo(null);
      }

      // Enrich with locally created permits cache for instant discovery of _WorkType and additional categories
      let enrichedPermits: any[] = [...(permitRes || [])];
      try {
        if (import.meta.env.DEV && typeof window !== 'undefined' && window.localStorage) {
          const localPermits: any[] = JSON.parse(window.localStorage.getItem('ptw_recent_created_permits') || '[]');
          if (Array.isArray(localPermits) && localPermits.length > 0) {
            localPermits.forEach((lp) => {
              const existingIdx = enrichedPermits.findIndex((p) => p.Permit_No === lp.Permit_No);
              if (existingIdx !== -1) {
                // If existing permit from SAP has no _WorkType, enrich it from local cache!
                const existing = enrichedPermits[existingIdx];
                const hasExistingWorkType = Array.isArray(existing._WorkType) && existing._WorkType.length > 0;
                if (!hasExistingWorkType && (lp._WorkType?.length || lp.additionalTypes?.length)) {
                  enrichedPermits[existingIdx] = {
                    ...existing,
                    _WorkType: lp._WorkType || existing._WorkType,
                    additionalTypes: lp.additionalTypes || existing.additionalTypes
                  };
                }
              } else if (lp.Permit_No && (!plantId || plantId === 'ALL' || lp.Werks === plantId)) {
                const erdat = lp.Erdat || lp.ValidFromD;
                if (!fFrom || !erdat || erdat >= fFrom) {
                  if (!fTo || !erdat || erdat <= fTo) {
                    enrichedPermits.unshift(lp);
                  }
                }
              }
            });
          }
        }
      } catch (cacheErr) {
        console.warn('[ReportModule] Could not load local permit cache:', cacheErr);
      }

      const unifiedAll = convertSapToReportRecords(enrichedPermits, isolationRes || []);
      const unified = plantId && plantId !== 'ALL'
        ? unifiedAll.filter((r) => !r.werks || r.werks.trim().toUpperCase() === plantId.trim().toUpperCase())
        : unifiedAll;
      const now = Date.now();
      setCachedReportData(plantId, fFrom, fTo, unified, now);
      setRecords(unified);
      if (enrichedPermits.length > 0 || (isolationRes && isolationRes.length > 0)) {
        toast.info(
          `Synced ${enrichedPermits.length} live permits & ${isolationRes?.length || 0} isolations (${fFrom && fTo ? `${fFrom} → ${fTo}` : 'All Dates'}) from SAP`
        );
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        console.warn('[ReportModule] Failed to fetch live SAP records:', err);
        setRecords([]);
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsRefreshing(false);
        setLastRefreshedAt(new Date());
      }
    }
  };

  useEffect(() => {
    loadData(selectedPlant, false, dateFrom, dateTo);
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [selectedPlant]);

  useEffect(() => {
    if (!selectedRecordForDetail && !drillDownModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedRecordForDetail) {
          setSelectedRecordForDetail(null);
        } else if (drillDownModal) {
          setDrillDownModal(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedRecordForDetail, drillDownModal]);

  // Synchronized Date & Preset Handlers
  function handlePermitStartDateChange(val: string) {
    setPermitStart(val);
    setDateFrom(val);
    setDatePreset('CUSTOM');
    if (isDateSyncEnabled) {
      setIsolationStart(val);
    }
    void loadData(selectedPlant, false, val, dateTo);
  }

  function handlePermitEndDateChange(val: string) {
    setPermitEnd(val);
    setDateTo(val);
    setDatePreset('CUSTOM');
    if (isDateSyncEnabled) {
      setIsolationEnd(val);
    }
    void loadData(selectedPlant, false, dateFrom, val);
  }

  function handleIsolationStartDateChange(val: string) {
    setIsolationStart(val);
    setDateFrom(val);
    setDatePreset('CUSTOM');
    if (isDateSyncEnabled) {
      setPermitStart(val);
    }
    void loadData(selectedPlant, false, val, dateTo);
  }

  function handleIsolationEndDateChange(val: string) {
    setIsolationEnd(val);
    setDateTo(val);
    setDatePreset('CUSTOM');
    if (isDateSyncEnabled) {
      setPermitEnd(val);
    }
    void loadData(selectedPlant, false, dateFrom, val);
  }

  function togglePreset(category: Category, preset: Preset) {
    const current = category === 'permit' ? permitPresets : isolationPresets;
    const isAdding = !current.includes(preset);
    const updated = isAdding
      ? [...current, preset]
      : current.filter((item) => item !== preset);

    if (category === 'permit') {
      setPermitPresets(updated);
      if (isDateSyncEnabled) {
        setIsolationPresets(updated);
      }
    } else {
      setIsolationPresets(updated);
      if (isDateSyncEnabled) {
        setPermitPresets(updated);
      }
    }
  }

  function handleClearPresets(category: Category) {
    if (category === 'permit') {
      setPermitPresets([]);
      if (isDateSyncEnabled) {
        setIsolationPresets([]);
      }
    } else {
      setIsolationPresets([]);
      if (isDateSyncEnabled) {
        setPermitPresets([]);
      }
    }
  }

  // Filter records based on category, dates and presets
  function filterRecords(
    category: Category,
    start: string,
    end: string,
    presets: Preset[]
  ) {
    const categoryRecords = records
      .filter((r) => r.category === category)
      .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);

    const effectiveEnd = end || today;

    if (!start && presets.length === 0) {
      return categoryRecords.filter((r) => !end || r.date <= effectiveEnd);
    }

    const presetStarts = presets.map((p) => getPresetStart(p, effectiveEnd));

    return categoryRecords.filter((r) => {
      const withinCustomDates =
        (!start || r.date >= start) && (!end || r.date <= end);

      const withinPreset =
        presets.length === 0 ||
        presetStarts.some(
          (presetStart) => r.date >= presetStart && r.date <= effectiveEnd
        );

      return withinCustomDates && withinPreset;
    });
  }

  const permitRecords = useMemo(
    () => filterRecords('permit', permitStart, permitEnd, permitPresets),
    [records, permitStart, permitEnd, permitPresets, today]
  );

  const isolationRecords = useMemo(
    () => filterRecords('isolation', isolationStart, isolationEnd, isolationPresets),
    [records, isolationStart, isolationEnd, isolationPresets, today]
  );

  const allRecords = useMemo(
    () => [...records].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id),
    [records]
  );

  const threeMonthsAgo = useMemo(() => {
    const date = new Date(`${today}T12:00:00`);
    date.setMonth(date.getMonth() - 3);
    return dateToISO(date);
  }, [today]);

  const liveRecords = useMemo(
    () =>
      allRecords
        .filter((record) => record.date >= threeMonthsAgo)
        .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id),
    [allRecords, threeMonthsAgo]
  );

  const archivedRecords = useMemo(
    () =>
      allRecords
        .filter((record) => record.date < threeMonthsAgo)
        .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id),
    [allRecords, threeMonthsAgo]
  );

  const baseRecordsForView =
    recordView === 'all'
      ? allRecords
      : recordView === 'live'
      ? liveRecords
      : archivedRecords;

  // Filtered & Sorted Overall Display Records
  const displayRecords = useMemo(() => {
    let filtered = baseRecordsForView;

    // 1. Search Query
    if (overallSearchQuery.trim()) {
      const q = overallSearchQuery.trim().toLowerCase();
      filtered = filtered.filter(
        (r) =>
          r.permitNo.toLowerCase().includes(q) ||
          r.department.toLowerCase().includes(q) ||
          r.type.toLowerCase().includes(q) ||
          (r.location && r.location.toLowerCase().includes(q)) ||
          (r.werks && r.werks.toLowerCase().includes(q)) ||
          (r.tplnr && r.tplnr.toLowerCase().includes(q)) ||
          (r.auart && r.auart.toLowerCase().includes(q)) ||
          (r.aufnr && r.aufnr.toLowerCase().includes(q)) ||
          (r.ktext && r.ktext.toLowerCase().includes(q)) ||
          (r.qmart && r.qmart.toLowerCase().includes(q)) ||
          (r.qmnum && r.qmnum.toLowerCase().includes(q)) ||
          (r.qmtxt && r.qmtxt.toLowerCase().includes(q))
      );
    }

    // 2. Category Filter
    if (overallCategoryFilter !== 'ALL') {
      filtered = filtered.filter((r) => r.category === overallCategoryFilter);
    }

    // 3. Status Filter
    if (overallStatusFilter !== 'ALL') {
      if (overallStatusFilter === 'OVERDUE') {
        filtered = filtered.filter((r) => Boolean(r.isOverdue));
      } else {
        filtered = filtered.filter((r) => formatPermitStatusLabel(r.status).group === overallStatusFilter);
      }
    }

    // 4. Department Filter
    if (overallDeptFilter !== 'ALL') {
      filtered = filtered.filter((r) => r.department === overallDeptFilter);
    }

    // 4. Sorting
    filtered = [...filtered].sort((a, b) => {
      let comparison = 0;
      switch (overallSortField) {
        case 'date':
          comparison = a.date.localeCompare(b.date);
          break;
        case 'permitNo':
          comparison = a.permitNo.localeCompare(b.permitNo);
          break;
        case 'category':
          comparison = a.category.localeCompare(b.category);
          break;
        case 'type':
          comparison = a.type.localeCompare(b.type);
          break;
        case 'department':
          comparison = a.department.localeCompare(b.department);
          break;
        case 'werks':
          comparison = (a.werks || '').localeCompare(b.werks || '');
          break;
        case 'tplnr':
          comparison = (a.tplnr || '').localeCompare(b.tplnr || '');
          break;
        case 'auart':
          comparison = (a.auart || a.qmart || '').localeCompare(b.auart || b.qmart || '');
          break;
        case 'creationTat':
          comparison = (a.creationTatMin || 0) - (b.creationTatMin || 0);
          break;
        case 'approvalTat':
          comparison = (a.approvalTatMin || 0) - (b.approvalTatMin || 0);
          break;
        case 'workTat':
          comparison = (a.workTatMin || 0) - (b.workTatMin || 0);
          break;
        case 'closingTat':
          comparison = (a.closingTatMin || 0) - (b.closingTatMin || 0);
          break;
        case 'totalTat':
          comparison = (a.totalTatMin || 0) - (b.totalTatMin || 0);
          break;
      }
      return overallSortDirection === 'asc' ? comparison : -comparison;
    });

    return filtered;
  }, [
    baseRecordsForView,
    overallSearchQuery,
    overallCategoryFilter,
    overallStatusFilter,
    overallDeptFilter,
    overallSortField,
    overallSortDirection,
  ]);

  // Pagination Slicing
  const paginatedRecords = useMemo(() => {
    if (pageSize >= displayRecords.length) return displayRecords;
    const startIndex = (currentPage - 1) * pageSize;
    return displayRecords.slice(startIndex, startIndex + pageSize);
  }, [displayRecords, currentPage, pageSize]);

  const totalPages = Math.ceil(displayRecords.length / pageSize) || 1;

  const departments = useMemo(
    () => [...new Set(allRecords.map((r) => r.department))].sort(),
    [allRecords]
  );

  // Departments with active permits or isolations in current window
  const activeDepartments = useMemo(() => {
    const activeSet = new Set<string>();
    permitRecords.forEach((r) => activeSet.add(r.department));
    isolationRecords.forEach((r) => activeSet.add(r.department));
    return [...activeSet].sort();
  }, [permitRecords, isolationRecords]);

  function resetFilters() {
    setDatePreset('THIS_MONTH');
    setDateFrom(initialMonthRange.from);
    setDateTo(initialMonthRange.to);

    setPermitStart(initialMonthRange.from);
    setPermitEnd(initialMonthRange.to);
    setIsolationStart(initialMonthRange.from);
    setIsolationEnd(initialMonthRange.to);

    setPermitPresets([]);
    setIsolationPresets([]);

    setPermitSearch('');
    setIsolationSearch('');

    setPermitSearchOpen(false);
    setIsolationSearchOpen(false);
    setPermitPresetOpen(false);
    setIsolationPresetOpen(false);

    setOverallSearchQuery('');
    setOverallCategoryFilter('ALL');
    setOverallStatusFilter('ALL');
    setOverallDeptFilter('ALL');
    setCurrentPage(1);

    void loadData(selectedPlant, false, initialMonthRange.from, initialMonthRange.to);
    toast.info('All report filters have been reset to This Month.');
  }

  // Export Overall Records to CSV with Full Turnaround Time (TAT) Analytics & Technical References
  function handleExportOverallCSV() {
    const headers = [
      'Date',
      'Category',
      'Permit/Isolation No',
      'Type',
      'Risk Class',
      'Job Scope / Description',
      'Plant (Werks)',
      'Functional Location (Tplnr)',
      'MO Type (Auart)',
      'MO Number (Aufnr)',
      'MO Short Text (KTEXT)',
      'Notification Type (Qmart)',
      'Notification Number (Qmnum)',
      'Notification Text (Qmtxt)',
      'Equipment Tag (Equnr)',
      'Department',
      'SAP Status',
      'Lifecycle Stage',
      'Overdue Flag',
      'Valid From',
      'Valid To',
      'Location',
      'Creation TAT',
      'Creation TAT (mins)',
      'Approval TAT',
      'Approval TAT (mins)',
      'Work Execution TAT',
      'Work Execution TAT (mins)',
      'Permit Closing TAT',
      'Permit Closing TAT (mins)',
      'Total TAT',
      'Total TAT (mins)',
      'Bottleneck Stage',
      'SLA Performance',
    ];
    const rows = displayRecords.map((r) => {
      const stInfo = formatPermitStatusLabel(r.status);
      return [
        `"${r.date}"`,
        `"${r.category.toUpperCase()}"`,
        `"${r.permitNo}"`,
        `"${r.type}"`,
        `"${r.isHighRisk ? 'HIGH_RISK' : 'COLD / STANDARD'}"`,
        `"${(r.jobDesc || r.ktext || r.qmtxt || '').replace(/"/g, '""')}"`,
        `"${r.werks || r.rawPermit?.Werks || ''}"`,
        `"${r.tplnr || r.rawPermit?.Tplnr || ''}"`,
        `"${r.auart || r.rawPermit?.Auart || ''}"`,
        `"${r.aufnr || r.rawPermit?.Aufnr || ''}"`,
        `"${(r.ktext || r.rawPermit?.Ktext || (r.rawPermit as any)?.KTEXT || '').replace(/"/g, '""')}"`,
        `"${r.qmart || r.rawPermit?.Qmart || ''}"`,
        `"${r.qmnum || r.rawPermit?.Qmnum || ''}"`,
        `"${(r.qmtxt || r.rawPermit?.Qmtxt || '').replace(/"/g, '""')}"`,
        `"${r.equnr || r.rawPermit?.Equnr || ''}"`,
        `"${r.department}"`,
        `"${stInfo.code}"`,
        `"${stInfo.label}"`,
        `"${r.isOverdue ? 'OVERDUE' : 'ON_TIME'}"`,
        `"${r.validFrom || ''}"`,
        `"${r.validTo || ''}"`,
        `"${r.location || ''}"`,
        `"${r.creationTat || '—'}"`,
        r.creationTatMin ?? '',
        `"${r.approvalTat || '—'}"`,
        r.approvalTatMin ?? '',
        `"${r.workTat || '—'}"`,
        r.workTatMin ?? '',
        `"${r.closingTat || '—'}"`,
        r.closingTatMin ?? '',
        `"${r.totalTat || '—'}"`,
        r.totalTatMin ?? '',
        `"${r.tat?.bottleneckStepName || 'none'}"`,
        `"${r.tat?.isMeasured ? (r.tat?.overallPerformance || 'optimal') : 'unmeasured'}"`,
      ];
    });
    exportToCSV(`GFL-overall-${recordView}-filtered-records-with-TAT.csv`, headers, rows);
  }

  // Drill Down Handler from Matrix Tables
  function handleCellDrillDown(department: string, type: string, cellRecords: ReportRecord[]) {
    const isDate = /^\d{4}-\d{2}-\d{2}$/.test(department);
    const deptTitle = department === 'ALL'
      ? 'All Departments'
      : isDate
      ? `Created on ${formatDate(department)}`
      : department;
    const typeTitle = type === 'ALL' ? 'All Types' : type;
    setDrillDownModal({
      isOpen: true,
      title: `${deptTitle} • ${typeTitle}`,
      subtitle: `${cellRecords.length} record(s) matching selected criteria`,
      records: cellRecords,
    });
  }

  const totalFilteredActivity = permitRecords.length + isolationRecords.length;

  const executiveKpis = useMemo(() => {
    const activeFloor = permitRecords.filter((r) => formatPermitStatusLabel(r.status).group === 'ACTIVE');
    const overdueCount = permitRecords.filter((r) => Boolean(r.isOverdue)).length;
    const highRiskCount = permitRecords.filter((r) => Boolean(r.isHighRisk)).length;
    const highRiskPct = permitRecords.length > 0 ? Math.round((highRiskCount / permitRecords.length) * 100) : 0;

    const pendingQueueCount = permitRecords.filter((r) => {
      const g = formatPermitStatusLabel(r.status).group;
      return g === 'PENDING' || g === 'CLOSURE';
    }).length;
    const approvalBacklogCount = permitRecords.filter((r) => formatPermitStatusLabel(r.status).group === 'PENDING').length;
    const closureBacklogCount = permitRecords.filter((r) => formatPermitStatusLabel(r.status).group === 'CLOSURE').length;

    const rejectedCount = permitRecords.filter((r) => formatPermitStatusLabel(r.status).group === 'REJECTED').length;
    const measuredPermits = permitRecords.filter((r) => r.tat?.isMeasured);
    const slaCompliantCount = measuredPermits.filter((r) => !r.tat?.bottleneckStepName || r.tat.bottleneckStepName === 'none').length;
    const slaRate = measuredPermits.length > 0 ? Math.round((slaCompliantCount / measuredPermits.length) * 100) : null;

    return {
      activeFloorCount: activeFloor.length,
      overdueCount,
      highRiskCount,
      highRiskPct,
      pendingQueueCount,
      approvalBacklogCount,
      closureBacklogCount,
      rejectedCount,
      measuredCount: measuredPermits.length,
      slaRate,
    };
  }, [permitRecords]);

  const assetHotspots = useMemo(
    () => computeAssetHotspots([...permitRecords, ...isolationRecords], 5),
    [permitRecords, isolationRecords]
  );

  const maintenanceMix = useMemo(
    () => computeMaintenanceMix(permitRecords),
    [permitRecords]
  );

  const summaryCards = [
    {
      label: 'Total Permits & Isolations',
      value: totalFilteredActivity,
      caption: `${permitRecords.length} Permits · ${isolationRecords.length} Isolations (${activeDepartments.length} Depts)`,
      icon: 'Σ',
      color: 'bg-gradient-to-br from-blue-600 to-indigo-700 text-white shadow-md shadow-blue-500/25',
      cardStyle: 'border-t-4 border-t-blue-600 bg-gradient-to-br from-white via-white to-blue-50/70',
      badge: `${executiveKpis.highRiskPct}% High-Risk`,
      badgeStyle: 'bg-blue-100/90 text-blue-800 border border-blue-200',
      valueStyle: 'text-blue-900',
    },
    {
      label: 'Active / Overdue on Floor',
      value: executiveKpis.activeFloorCount,
      caption: executiveKpis.overdueCount > 0
        ? `${executiveKpis.overdueCount} permit(s) past shift validity!`
        : 'All active floor permits within validity window',
      icon: '⚡',
      color: executiveKpis.overdueCount > 0
        ? 'bg-gradient-to-br from-rose-600 to-red-700 text-white shadow-md shadow-rose-500/25'
        : 'bg-gradient-to-br from-emerald-600 to-teal-700 text-white shadow-md shadow-emerald-500/25',
      cardStyle: executiveKpis.overdueCount > 0
        ? 'border-t-4 border-t-rose-600 bg-gradient-to-br from-white via-white to-rose-50/60'
        : 'border-t-4 border-t-emerald-600 bg-gradient-to-br from-white via-white to-emerald-50/70',
      badge: executiveKpis.overdueCount > 0 ? `${executiveKpis.overdueCount} Overdue` : 'On Schedule',
      badgeStyle: executiveKpis.overdueCount > 0
        ? 'bg-rose-100 text-rose-800 border border-rose-200'
        : 'bg-emerald-100 text-emerald-800 border border-emerald-200',
      valueStyle: executiveKpis.overdueCount > 0 ? 'text-rose-900' : 'text-emerald-950',
    },
    {
      label: 'Pending Action Backlog',
      value: executiveKpis.pendingQueueCount,
      caption: `${executiveKpis.approvalBacklogCount} Awaiting Sign-off · ${executiveKpis.closureBacklogCount} Closure Queue`,
      icon: '⏳',
      color: 'bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-md shadow-amber-500/25',
      cardStyle: 'border-t-4 border-t-amber-500 bg-gradient-to-br from-white via-white to-amber-50/70',
      badge: executiveKpis.pendingQueueCount > 0 ? 'Action Needed' : 'Queue Clear',
      badgeStyle: 'bg-amber-100/90 text-amber-800 border border-amber-200',
      valueStyle: 'text-amber-950',
    },
    {
      label: 'SLA Compliance & Rejections',
      value: executiveKpis.slaRate !== null ? `${executiveKpis.slaRate}%` : '—',
      caption: executiveKpis.measuredCount > 0
        ? `Measured on ${executiveKpis.measuredCount}/${permitRecords.length} permits · ${executiveKpis.rejectedCount} Rejected`
        : `No measured SLA timestamps · ${executiveKpis.rejectedCount} Rejected`,
      icon: '✓',
      color: 'bg-gradient-to-br from-purple-600 to-violet-700 text-white shadow-md shadow-purple-500/25',
      cardStyle: 'border-t-4 border-t-purple-600 bg-gradient-to-br from-white via-white to-purple-50/70',
      badge: `${executiveKpis.rejectedCount} Rejected`,
      badgeStyle: executiveKpis.rejectedCount > 0
        ? 'bg-rose-100 text-rose-800 border border-rose-200'
        : 'bg-slate-100 text-slate-700 border border-slate-200',
      valueStyle: 'text-purple-900',
    },
  ];

  const tabs = [
    ['overall', 'Executive Overview', 'dashboard'],
    ['permit', 'Permit type', 'description'],
    ['isolation', 'Isolation type', 'lock'],
    ['analytics', 'Charts & Analytics', 'query_stats'],
    ['tat', 'Turnaround Time (TAT)', 'timer'],
    ['users', 'User Performance', 'group'],
  ] as const;

  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-100 via-sky-50/20 to-indigo-50/30 px-3 py-4 sm:px-6 lg:px-8 2xl:px-10 text-slate-800">
      <style>{`
        @media print {
          body { background: white !important; font-size: 10pt !important; }
          nav, button, select, input, .no-print { display: none !important; }
          main { background: white !important; padding: 0 !important; }
          header { border: 1px solid #cbd5e1 !important; box-shadow: none !important; border-top: 4px solid #006398 !important; }
          table { width: 100% !important; border-collapse: collapse !important; }
          th, td { border: 1px solid #cbd5e1 !important; color: #0f172a !important; }
          .shadow-sm, .shadow-md, .shadow-2xs, .shadow-xs, .shadow-xl, .shadow-2xl { box-shadow: none !important; }
        }
      `}</style>
      <div className="w-full space-y-5">
        {/* Executive Print Summary Header (Only rendered cleanly on Print / PDF export) */}
        <section className="hidden print:block rounded-xl border border-slate-300 bg-white p-4 text-slate-900 mb-3">
          <div className="flex items-start justify-between border-b border-slate-300 pb-2.5">
            <div>
              <p className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                Gujarat Fluorochemicals Limited · SAP EAM Permit-to-Work MIS
              </p>
              <h2 className="text-lg font-bold text-slate-900">
                Operational Safety &amp; Turnaround Summary Report
              </h2>
            </div>
            <div className="text-right text-[10px] font-mono text-slate-600">
              <div>Printed: {new Date().toLocaleString('en-IN')}</div>
              <div>Prepared By: {user?.fullName || user?.id || 'PTW Supervisor'}</div>
            </div>
          </div>
          <div className="mt-2.5 grid grid-cols-4 gap-3 text-[11px]">
            <div>
              <span className="text-slate-500 block">Operating Plant</span>
              <strong>{selectedPlant === 'ALL' ? 'ALL Operating Plants' : formatPlantLabel(selectedPlant)}</strong>
            </div>
            <div>
              <span className="text-slate-500 block">Date Window</span>
              <strong>{dateFrom ? `${formatDate(dateFrom)} – ${dateTo ? formatDate(dateTo) : 'Today'}` : 'All Available Dates'}</strong>
            </div>
            <div>
              <span className="text-slate-500 block">Permits / Isolations</span>
              <strong>{permitRecords.length} Permits · {isolationRecords.length} Isolations</strong>
            </div>
            <div>
              <span className="text-slate-500 block">Floor / Overdue / SLA</span>
              <strong>
                {executiveKpis.activeFloorCount} Active · {executiveKpis.overdueCount} Overdue ·{' '}
                {executiveKpis.slaRate !== null ? `${executiveKpis.slaRate}% SLA` : 'SLA Unmeasured'}
              </strong>
            </div>
          </div>
        </section>

        {/* Top Header Card */}
        <header className="no-print rounded-2xl border border-slate-200/90 bg-white/95 backdrop-blur-xs p-5 sm:p-6 shadow-md shadow-slate-200/50 border-t-4 border-t-[#006398]">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            {/* Title & Plant Context */}
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                {onBack && (
                  <button
                    type="button"
                    onClick={onBack}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors shadow-2xs cursor-pointer mr-1"
                    title="Return to Launchpad"
                  >
                    <span className="material-symbols-outlined text-[16px]">arrow_back</span>
                    <span>Launchpad</span>
                  </button>
                )}
                <span className="inline-flex items-center gap-1.5 rounded-md bg-[#006398] px-2.5 py-1 text-xs font-mono font-bold text-white shadow-2xs">
                  <span className="h-1.5 w-1.5 rounded-full bg-cyan-300 animate-pulse" />
                  SAP EAM PTW
                </span>
                <span className="text-xs font-mono text-slate-500 font-semibold">
                  Last Synced: {lastRefreshedAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
              </div>

              <h1 className="text-2xl sm:text-3xl font-display font-extrabold tracking-tight text-slate-900">
                Work Permit &amp; Isolation Report
              </h1>

              <p className="max-w-3xl text-xs sm:text-sm leading-relaxed text-slate-500">
                Operational tracking for permits-to-work, energy isolations, turnaround SLAs, and departmental maintenance load across Gujarat Fluorochemicals Limited.
              </p>
            </div>

            {/* Plant Selector & Action Controls */}
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {/* Plant Switcher */}
              <div className="relative">
                <select
                  value={selectedPlant}
                  onChange={(e) => setSelectedPlant(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-blue-500 focus:bg-white shadow-2xs transition-colors cursor-pointer"
                  aria-label="Select Operating Plant"
                >
                  {PLANTS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Refresh Button (Bypasses in-memory cache to force live SAP sync) */}
              <button
                type="button"
                onClick={() => loadData(selectedPlant, true, dateFrom, dateTo)}
                disabled={isRefreshing}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-colors shadow-2xs cursor-pointer disabled:opacity-50"
                title="Refresh records from SAP Gateway"
              >
                <span className={`material-symbols-outlined text-[16px] text-slate-600 ${isRefreshing ? 'animate-spin' : ''}`}>
                  sync
                </span>
                <span>{isRefreshing ? 'Syncing...' : 'Sync SAP'}</span>
              </button>

              {/* Print / PDF Button */}
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-blue-700 transition-colors shadow-2xs cursor-pointer"
                title="Print or Save Report as PDF (Shift Handover / Toolbox Talk)"
              >
                <span className="material-symbols-outlined text-[16px] text-slate-600">print</span>
                <span>Print / PDF</span>
              </button>

              {/* Reset Filters Button */}
              <button
                type="button"
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow-md transition hover:bg-slate-800 cursor-pointer active:scale-98"
                onClick={resetFilters}
              >
                <span className="text-base leading-none text-amber-400">↺</span>
                <span>Reset filters</span>
              </button>
            </div>
          </div>

          {/* Global Creation Date Filter Bar (SAP OData V4 Erdat ge ... and Erdat le ...) */}
          <div className="mt-4 pt-3.5 border-t border-slate-200/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wider text-slate-500 mr-1">
                <span className="material-symbols-outlined text-[16px] text-[#006398]">calendar_month</span>
                <span>Created:</span>
              </span>
              {[
                { id: 'ALL', label: 'All Dates' },
                { id: 'LAST_WEEK', label: 'Last 1 Week' },
                { id: 'TODAY', label: 'Today' },
                { id: 'THIS_MONTH', label: 'This Month' },
                { id: 'LAST_30_DAYS', label: 'Last 30 Days' }
              ].map((p) => {
                const isSelected = datePreset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyDatePreset(p.id as any)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer border ${
                      isSelected
                        ? 'bg-[#006398] text-white border-[#006398] shadow-xs ring-2 ring-[#006398]/10'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 hover:border-slate-300'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>

            {/* Custom Date Pickers & Active Range Chip */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {datePreset !== 'ALL' && (
                <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
                  Range: {dateFrom && dateTo ? `${dateFrom} → ${dateTo}` : datePreset}
                </span>
              )}
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1 text-xs">
                <span className="text-[10px] uppercase font-bold text-slate-400">From:</span>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDatePreset('CUSTOM');
                    setDateFrom(val);
                    setPermitStart(val);
                    setIsolationStart(val);
                    setCurrentPage(1);
                    void loadData(selectedPlant, false, val, dateTo);
                  }}
                  className="text-slate-700 bg-transparent font-mono outline-hidden cursor-pointer"
                />
                <span className="text-[10px] uppercase font-bold text-slate-400 ml-1">To:</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDatePreset('CUSTOM');
                    setDateTo(val);
                    setPermitEnd(val);
                    setIsolationEnd(val);
                    setCurrentPage(1);
                    void loadData(selectedPlant, false, dateFrom, val);
                  }}
                  className="text-slate-700 bg-transparent font-mono outline-hidden cursor-pointer"
                />
              </div>
            </div>
          </div>
        </header>

        {/* Truncation Warning Banner */}
        {truncationInfo && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px] text-amber-600">warning</span>
              <span>
                <strong>Partial Window Loaded:</strong> Showing the latest{' '}
                <strong className="font-mono">{truncationInfo.fetched}</strong> permit records
                {truncationInfo.total ? ` out of ${truncationInfo.total} matching SAP records` : ` (fetch limit ${truncationInfo.cap})`}.
                Narrow the date range for 100% exhaustive counts.
              </span>
            </div>
          </div>
        )}

        {/* 4 Summary KPI Cards */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {isRefreshing && records.length === 0
            ? Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-sm animate-pulse space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div className="h-3.5 w-32 rounded bg-slate-200" />
                    <div className="h-10 w-10 rounded-xl bg-slate-200" />
                  </div>
                  <div className="flex items-baseline justify-between pt-1">
                    <div className="h-8 w-16 rounded bg-slate-200" />
                    <div className="h-5 w-20 rounded bg-slate-100" />
                  </div>
                  <div className="h-3 w-44 rounded bg-slate-100" />
                </div>
              ))
            : summaryCards.map((card) => (
                <div
                  key={card.label}
                  className={`rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-sm transition duration-200 hover:-translate-y-1 hover:shadow-md ${card.cardStyle}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs sm:text-sm font-bold text-slate-600 uppercase tracking-wider">
                      {card.label}
                    </span>
                    <span
                      className={`flex h-10 w-10 items-center justify-center rounded-xl text-sm font-black ${card.color}`}
                    >
                      {card.icon}
                    </span>
                  </div>

                  <div className="mt-3 flex items-baseline justify-between">
                    <div className={`text-3xl sm:text-4xl font-display font-black tracking-tight ${card.valueStyle}`}>
                      {card.value}
                    </div>
                    <span className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-md ${card.badgeStyle}`}>
                      {card.badge}
                    </span>
                  </div>

                  <p className="mt-1 text-xs text-slate-500 font-medium">{card.caption}</p>
                </div>
              ))}
        </section>

        {/* Navigation Tabs Bar */}
        <nav
          className="flex flex-wrap gap-1.5 rounded-2xl border border-slate-200/90 bg-white/90 backdrop-blur-xs p-2 shadow-sm"
          aria-label="Report views"
        >
          {tabs.map(([key, label, iconName]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs sm:text-sm font-bold transition cursor-pointer ${
                activeTab === key
                  ? 'bg-gradient-to-r from-[#006398] to-[#0284c7] text-white shadow-md shadow-blue-600/20'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">{iconName}</span>
              <span>{label}</span>
              {key === 'permit' && (
                <span className={`px-1.5 py-0.2 rounded-md font-mono text-[10px] font-bold ${activeTab === key ? 'bg-white/20 text-white' : 'bg-blue-100 text-[#006398]'}`}>
                  {permitRecords.length}
                </span>
              )}
              {key === 'isolation' && (
                <span className={`px-1.5 py-0.2 rounded-md font-mono text-[10px] font-bold ${activeTab === key ? 'bg-white/20 text-white' : 'bg-purple-100 text-purple-800'}`}>
                  {isolationRecords.length}
                </span>
              )}
              {key === 'tat' && (
                <span className={`px-1.5 py-0.2 rounded-md font-mono text-[10px] font-bold ${activeTab === key ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'}`}>
                  {permitRecords.length}
                </span>
              )}
            </button>
          ))}
        </nav>

        {/* TAB 1: EXECUTIVE OVERVIEW */}
        {activeTab === 'overall' && (
          <section className="space-y-6">
            {/* Asset Hotspots & Maintenance Order Mix Card */}
            {(assetHotspots.length > 0 || maintenanceMix.totalPermits > 0) && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                {/* Asset Hotspots (Functional Location concentration) */}
                <div className="lg:col-span-7 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm space-y-3">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                    <div>
                      <h2 className="text-sm sm:text-base font-display font-bold text-slate-900 flex items-center gap-2">
                        <span className="material-symbols-outlined text-[#006398] text-[20px]">factory</span>
                        Top Asset &amp; Unit Hotspots
                      </h2>
                      <p className="text-xs text-slate-500">
                        Functional locations with highest permit &amp; isolation concentration in selected window
                      </p>
                    </div>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-mono font-bold text-slate-700">
                      Top {assetHotspots.length} Assets
                    </span>
                  </div>

                  {assetHotspots.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center">No functional locations mapped in this window.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {assetHotspots.map((spot) => {
                        const maxCount = assetHotspots[0]?.totalCount || 1;
                        const widthPct = Math.max(8, Math.round((spot.totalCount / maxCount) * 100));
                        return (
                          <div key={spot.assetKey} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <button
                                type="button"
                                onClick={() => {
                                  setOverallSearchQuery(spot.assetKey);
                                  setCurrentPage(1);
                                }}
                                className="font-mono font-bold text-slate-800 hover:text-[#006398] truncate text-left cursor-pointer"
                                title={`Filter register to ${spot.label}`}
                              >
                                {spot.label}
                                {spot.sublabel && (
                                  <span className="ml-1.5 font-sans font-normal text-slate-400">
                                    · {spot.sublabel}
                                  </span>
                                )}
                              </button>
                              <div className="flex items-center gap-1.5 shrink-0 font-mono text-[11px]">
                                {spot.highRiskCount > 0 && (
                                  <span className="px-1.5 py-0.2 rounded bg-rose-50 text-rose-700 border border-rose-200 font-bold">
                                    {spot.highRiskCount} High-Risk
                                  </span>
                                )}
                                {spot.breakdownCount > 0 && (
                                  <span className="px-1.5 py-0.2 rounded bg-amber-50 text-amber-800 border border-amber-200 font-bold">
                                    {spot.breakdownCount} Breakdown
                                  </span>
                                )}
                                <span className="font-extrabold text-slate-900 min-w-[28px] text-right">
                                  {spot.totalCount}
                                </span>
                              </div>
                            </div>
                            <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-[#006398] to-sky-500 transition-all"
                                style={{ width: `${widthPct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* SAP Maintenance Order Mix */}
                <div className="lg:col-span-5 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm flex flex-col justify-between space-y-3">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                    <div>
                      <h2 className="text-sm sm:text-base font-display font-bold text-slate-900 flex items-center gap-2">
                        <span className="material-symbols-outlined text-indigo-600 text-[20px]">build_circle</span>
                        Maintenance Work Mix
                      </h2>
                      <p className="text-xs text-slate-500">
                        Breakdown vs preventive / shutdown work across {maintenanceMix.totalPermits} permits
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800">Corrective / Breakdown</span>
                      <div className="mt-1 text-xl font-black font-mono text-amber-950">{maintenanceMix.correctiveCount}</div>
                      <span className="text-[10px] text-amber-700 font-mono">PM02 Orders</span>
                    </div>
                    <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-blue-800">Preventive (PM)</span>
                      <div className="mt-1 text-xl font-black font-mono text-blue-950">{maintenanceMix.preventiveCount}</div>
                      <span className="text-[10px] text-blue-700 font-mono">PM01 Orders</span>
                    </div>
                    <div className="rounded-xl border border-purple-200 bg-purple-50/70 p-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-purple-800">Shutdown / Notification</span>
                      <div className="mt-1 text-xl font-black font-mono text-purple-950">
                        {maintenanceMix.shutdownCount + maintenanceMix.notificationCount}
                      </div>
                      <span className="text-[10px] text-purple-700 font-mono">
                        {maintenanceMix.shutdownCount} Turnaround · {maintenanceMix.notificationCount} Notif
                      </span>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">Routine / Unlinked</span>
                      <div className="mt-1 text-xl font-black font-mono text-slate-900">{maintenanceMix.blankOrRoutineCount}</div>
                      <span className="text-[10px] text-slate-500 font-mono">Direct Permit</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Overall Activity Master Table Card */}
            <div className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 shadow-sm space-y-4">
              {/* Header & Controls Strip */}
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <h2 className="text-lg sm:text-xl font-display font-bold text-slate-900 flex items-center gap-2">
                    <span className="material-symbols-outlined text-[#006398] text-[22px]">list_alt</span>
                    Overall Activity Register
                  </h2>
                  <p className="mt-0.5 text-xs sm:text-sm text-slate-500">
                    {recordView === 'all'
                      ? 'All matching permit and isolation records across the selected date range, newest first.'
                      : recordView === 'live'
                      ? 'Recent permit and isolation records from the last 3 months, ordered by date.'
                      : 'Archived permit and isolation records older than 3 months, ordered by date.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {/* Export CSV Button */}
                  {displayRecords.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExportOverallCSV}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 transition shadow-2xs cursor-pointer"
                      title="Download displayed records with full SAP & TAT fields as CSV"
                    >
                      <span className="material-symbols-outlined text-[16px]">download</span>
                      <span>Export CSV</span>
                    </button>
                  )}

                  {/* All Matching vs Live vs Archived Record Switcher */}
                  <div className="flex w-fit rounded-xl border border-slate-200 bg-slate-50 p-1 shadow-2xs">
                    <button
                      type="button"
                      onClick={() => {
                        setRecordView('all');
                        setCurrentPage(1);
                      }}
                      className={`rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                        recordView === 'all'
                          ? 'bg-[#006398] text-white shadow-2xs'
                          : 'text-slate-600 hover:bg-white hover:text-slate-900'
                      }`}
                    >
                      All Matching ({allRecords.length})
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setRecordView('live');
                        setCurrentPage(1);
                      }}
                      className={`rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                        recordView === 'live'
                          ? 'bg-blue-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:bg-white hover:text-slate-900'
                      }`}
                    >
                      Recent &lt;3M ({liveRecords.length})
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setRecordView('archived');
                        setCurrentPage(1);
                      }}
                      className={`rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                        recordView === 'archived'
                          ? 'bg-slate-800 text-white shadow-2xs'
                          : 'text-slate-600 hover:bg-white hover:text-slate-900'
                      }`}
                    >
                      Older &gt;3M ({archivedRecords.length})
                    </button>
                  </div>

                  <span className="w-fit rounded-full bg-blue-100 px-3 py-1 text-xs font-mono font-bold text-blue-700 border border-blue-200">
                    {displayRecords.length} shown
                  </span>
                </div>
              </div>

              {/* Real-Time Filter Toolbar for Overall Table */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-y border-slate-100 py-3 bg-slate-50/50 px-3 rounded-xl">
                {/* Search Box */}
                <div className="relative min-w-[240px] flex-1 max-w-md">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 material-symbols-outlined text-[16px]">
                    search
                  </span>
                  <input
                    type="text"
                    value={overallSearchQuery}
                    onChange={(e) => {
                      setOverallSearchQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="Search permit no, department, type, location..."
                    className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-8 py-1.5 text-xs font-mono text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 shadow-2xs"
                  />
                  {overallSearchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setOverallSearchQuery('');
                        setCurrentPage(1);
                      }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
                    >
                      ×
                    </button>
                  )}
                </div>

                {/* Category Filter Pills */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono font-medium text-slate-500 hidden sm:inline">Category:</span>
                  {(['ALL', 'permit', 'isolation'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setOverallCategoryFilter(cat);
                        setCurrentPage(1);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold transition cursor-pointer ${
                        overallCategoryFilter === cat
                          ? 'bg-blue-600 text-white shadow-2xs'
                          : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {cat === 'ALL' ? 'All' : cat === 'permit' ? 'Permits' : 'Isolations'}
                    </button>
                  ))}
                </div>

                {/* Status Filter Dropdown */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono font-medium text-slate-500 hidden sm:inline">Stage:</span>
                  <select
                    value={overallStatusFilter}
                    onChange={(e) => {
                      setOverallStatusFilter(e.target.value as any);
                      setCurrentPage(1);
                    }}
                    className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs outline-none focus:border-blue-500"
                  >
                    <option value="ALL">All Stages</option>
                    <option value="ACTIVE">Active on Floor</option>
                    <option value="OVERDUE">Overdue Past Shift</option>
                    <option value="PENDING">Pending Approvals / Accept</option>
                    <option value="CLOSURE">Closure Queue (ACCL/AROP)</option>
                    <option value="REJECTED">Rejected</option>
                    <option value="CLOSED">Closed / Normalized</option>
                  </select>
                </div>

                {/* Department Dropdown Filter */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono font-medium text-slate-500 hidden sm:inline">Dept:</span>
                  <select
                    value={overallDeptFilter}
                    onChange={(e) => {
                      setOverallDeptFilter(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs outline-none focus:border-blue-500"
                  >
                    <option value="ALL">All Departments ({departments.length})</option>
                    {departments.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Table Container with Generous Screen Space */}
              {isRefreshing && displayRecords.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 animate-pulse">
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <div key={idx} className="grid grid-cols-6 gap-4 items-center">
                      <div className="h-4 rounded bg-slate-200" />
                      <div className="h-4 rounded bg-slate-200" />
                      <div className="h-4 rounded bg-slate-100 col-span-2" />
                      <div className="h-4 rounded bg-slate-200" />
                      <div className="h-4 rounded bg-slate-100" />
                    </div>
                  ))}
                </div>
              ) : displayRecords.length === 0 ? (
                <EmptyState message="No work/isolation done matching the active search or filters" />
              ) : (
                <div className="overflow-hidden rounded-xl border border-slate-200 shadow-2xs">
                  {/* Generous max-height to properly use screen space */}
                  <div className="max-h-[480px] overflow-auto">
                    <table className="w-full min-w-[920px] border-collapse text-left text-xs">
                      <thead className="sticky top-0 z-20 bg-slate-50/95 backdrop-blur-xs text-[11px] font-mono uppercase tracking-wider text-slate-600 shadow-xs border-b border-slate-200">
                        <tr>
                          <th
                            className="px-4 py-3.5 font-bold cursor-pointer hover:text-blue-700 select-none whitespace-nowrap"
                            onClick={() => {
                              if (overallSortField === 'date') {
                                setOverallSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
                              } else {
                                setOverallSortField('date');
                                setOverallSortDirection('desc');
                              }
                            }}
                          >
                            <div className="flex items-center gap-1">
                              <span>Date</span>
                              {overallSortField === 'date' && (
                                <span>{overallSortDirection === 'asc' ? '↑' : '↓'}</span>
                              )}
                            </div>
                          </th>
                          <th
                            className="px-4 py-3.5 font-bold cursor-pointer hover:text-blue-700 select-none whitespace-nowrap"
                            onClick={() => {
                              if (overallSortField === 'category') {
                                setOverallSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
                              } else {
                                setOverallSortField('category');
                                setOverallSortDirection('asc');
                              }
                            }}
                          >
                            <div className="flex items-center gap-1">
                              <span>Category</span>
                              {overallSortField === 'category' && (
                                <span>{overallSortDirection === 'asc' ? '↑' : '↓'}</span>
                              )}
                            </div>
                          </th>
                          <th
                            className="px-4 py-3.5 font-bold cursor-pointer hover:text-blue-700 select-none"
                            onClick={() => {
                              if (overallSortField === 'permitNo') {
                                setOverallSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
                              } else {
                                setOverallSortField('permitNo');
                                setOverallSortDirection('asc');
                              }
                            }}
                          >
                            <div className="flex items-center gap-1">
                              <span>Permit / Scope</span>
                              {overallSortField === 'permitNo' && (
                                <span>{overallSortDirection === 'asc' ? '↑' : '↓'}</span>
                              )}
                            </div>
                          </th>
                          <th
                            className="px-4 py-3.5 font-bold cursor-pointer hover:text-blue-700 select-none"
                            onClick={() => {
                              if (overallSortField === 'type') {
                                setOverallSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
                              } else {
                                setOverallSortField('type');
                                setOverallSortDirection('asc');
                              }
                            }}
                          >
                            <div className="flex items-center gap-1">
                              <span>Type &amp; Hazards</span>
                              {overallSortField === 'type' && (
                                <span>{overallSortDirection === 'asc' ? '↑' : '↓'}</span>
                              )}
                            </div>
                          </th>
                          <th
                            className="px-4 py-3.5 font-bold cursor-pointer hover:text-blue-700 select-none whitespace-nowrap"
                            onClick={() => {
                              if (overallSortField === 'tplnr') {
                                setOverallSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
                              } else {
                                setOverallSortField('tplnr');
                                setOverallSortDirection('asc');
                              }
                            }}
                          >
                            <div className="flex items-center gap-1">
                              <span>Plant &amp; Asset</span>
                              {overallSortField === 'tplnr' && (
                                <span>{overallSortDirection === 'asc' ? '↑' : '↓'}</span>
                              )}
                            </div>
                          </th>
                          <th
                            className="px-4 py-3.5 font-bold cursor-pointer hover:text-blue-700 select-none whitespace-nowrap"
                            onClick={() => {
                              if (overallSortField === 'auart') {
                                setOverallSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
                              } else {
                                setOverallSortField('auart');
                                setOverallSortDirection('asc');
                              }
                            }}
                          >
                            <div className="flex items-center gap-1">
                              <span>SAP Ref</span>
                              {overallSortField === 'auart' && (
                                <span>{overallSortDirection === 'asc' ? '↑' : '↓'}</span>
                              )}
                            </div>
                          </th>
                          <th
                            className="px-4 py-3.5 font-bold cursor-pointer hover:text-blue-700 select-none"
                            onClick={() => {
                              if (overallSortField === 'department') {
                                setOverallSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
                              } else {
                                setOverallSortField('department');
                                setOverallSortDirection('asc');
                              }
                            }}
                          >
                            <div className="flex items-center gap-1">
                              <span>Department</span>
                              {overallSortField === 'department' && (
                                <span>{overallSortDirection === 'asc' ? '↑' : '↓'}</span>
                              )}
                            </div>
                          </th>
                          <th className="px-4 py-3.5 font-bold whitespace-nowrap">
                            <span>Status</span>
                          </th>
                          <th
                            className="px-4 py-3.5 font-bold cursor-pointer hover:text-blue-700 select-none whitespace-nowrap"
                            onClick={() => {
                              if (overallSortField === 'totalTat') {
                                setOverallSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
                              } else {
                                setOverallSortField('totalTat');
                                setOverallSortDirection('desc');
                              }
                            }}
                          >
                            <div className="flex items-center gap-1">
                              <span>Turnaround &amp; SLA</span>
                              {overallSortField === 'totalTat' && (
                                <span>{overallSortDirection === 'asc' ? '↑' : '↓'}</span>
                              )}
                            </div>
                          </th>
                          <th className="px-4 py-3.5 font-bold text-right">Action</th>
                        </tr>
                      </thead>

                      <tbody className="divide-y divide-slate-100 bg-white">
                        {paginatedRecords.map((r) => (
                          <tr
                            key={`${r.category}-${r.id}`}
                            tabIndex={0}
                            onClick={() => setSelectedRecordForDetail(r)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedRecordForDetail(r);
                              }
                            }}
                            className="transition-colors hover:bg-blue-50/40 focus:outline-none focus:bg-blue-50/60 cursor-pointer"
                          >
                            <td className="whitespace-nowrap px-4 py-3 font-mono text-slate-600">
                              {formatDate(r.date)}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-mono font-bold ${
                                  r.category === 'permit'
                                    ? 'bg-blue-100 text-blue-700 border border-blue-200'
                                    : 'bg-violet-100 text-violet-700 border border-violet-200'
                                }`}
                              >
                                {r.category === 'permit' ? 'Permit' : 'Isolation'}
                              </span>
                            </td>
                            <td className="px-4 py-3 font-mono font-bold text-slate-800">
                              <div className="flex flex-col gap-0.5">
                                <span className="text-[#006398] hover:underline font-mono">
                                  {r.permitNo}
                                </span>
                                {(r.jobDesc || r.ktext || r.qmtxt) && (
                                  <span
                                    className="text-[11px] font-sans font-normal text-slate-500 truncate max-w-[200px]"
                                    title={r.jobDesc || r.ktext || r.qmtxt}
                                  >
                                    {r.jobDesc || r.ktext || r.qmtxt}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              {(() => {
                                const meta = getTypeMeta(r.category, r.type);
                                return (
                                  <div className="flex flex-col gap-1 items-start">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span
                                        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-mono font-bold shadow-2xs ${meta.badgeBg} ${meta.badgeText} border ${meta.borderClass}`}
                                      >
                                        <PermitTypeIcon icon={meta.icon} type={meta.code} size={13} />
                                        <span>{meta.label}</span>
                                      </span>
                                      {r.isHighRisk && (
                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded font-mono text-[9px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                          High-Risk
                                        </span>
                                      )}
                                    </div>

                                    {r.additionalTypes && r.additionalTypes.length > 0 && (
                                      <div className="flex items-center gap-1 flex-wrap mt-0.5">
                                        <span className="text-[9px] font-mono font-bold text-purple-700">
                                          +{r.additionalTypes.length}:
                                        </span>
                                        {r.additionalTypes.map((addT) => {
                                          const addMeta = getPermitTypeMeta(addT);
                                          return (
                                            <span
                                              key={addT}
                                              className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded font-mono text-[9px] font-bold ${addMeta.badgeBg} ${addMeta.badgeText} border ${addMeta.borderClass}`}
                                              title={`Additional Work Category: ${addMeta.label}`}
                                            >
                                              <PermitTypeIcon icon={addMeta.icon} type={addMeta.code} size={10} />
                                              <span>{addT}</span>
                                            </span>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>

                            {/* Plant & Asset (Werks + Tplnr/Location) */}
                            <td className="px-4 py-3 font-mono text-slate-700 max-w-[180px]" title={r.tplnr || r.rawPermit?.Tplnr || r.location || '—'}>
                              <div className="flex flex-col gap-0.5">
                                <span className="inline-flex w-fit items-center px-1.5 py-0.2 rounded font-bold text-[10px] bg-slate-100 text-slate-800 border border-slate-200">
                                  Plant {r.werks || r.rawPermit?.Werks || '—'}
                                </span>
                                <span className="font-semibold text-slate-800 truncate">
                                  {r.tplnr || r.rawPermit?.Tplnr || r.location || '—'}
                                </span>
                              </div>
                            </td>

                            {/* SAP Ref (MO / Notification) */}
                            <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                              {(r.auart || r.rawPermit?.Auart) ? (
                                <div className="flex flex-col gap-0.5 items-start">
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200">
                                    <span>MO: {r.auart || r.rawPermit?.Auart}</span>
                                    {(r.aufnr || r.rawPermit?.Aufnr) && <span>#{r.aufnr || r.rawPermit?.Aufnr}</span>}
                                  </span>
                                  {(r.ktext || r.rawPermit?.Ktext || (r.rawPermit as any)?.KTEXT) && (
                                    <span
                                      className="text-[10px] text-slate-500 truncate max-w-[150px]"
                                      title={r.ktext || r.rawPermit?.Ktext || (r.rawPermit as any)?.KTEXT}
                                    >
                                      {r.ktext || r.rawPermit?.Ktext || (r.rawPermit as any)?.KTEXT}
                                    </span>
                                  )}
                                </div>
                              ) : (r.qmart || r.rawPermit?.Qmart) ? (
                                <div className="flex flex-col gap-0.5 items-start">
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                    <span>Notif: {r.qmart || r.rawPermit?.Qmart}</span>
                                    {(r.qmnum || r.rawPermit?.Qmnum) && <span>#{r.qmnum || r.rawPermit?.Qmnum}</span>}
                                  </span>
                                  {(r.qmtxt || r.rawPermit?.Qmtxt) && (
                                    <span
                                      className="text-[10px] text-slate-500 truncate max-w-[150px]"
                                      title={r.qmtxt || r.rawPermit?.Qmtxt}
                                    >
                                      {r.qmtxt || r.rawPermit?.Qmtxt}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400 font-mono text-[11px]">—</span>
                              )}
                            </td>

                            <td className="px-4 py-3 text-slate-700 font-medium max-w-[150px] truncate" title={r.department}>
                              {r.department}
                            </td>

                            <td className="px-4 py-3 whitespace-nowrap">
                              {(() => {
                                const st = formatPermitStatusLabel(r.status);
                                const toneMap: Record<string, string> = {
                                  emerald: 'bg-emerald-50 text-emerald-800 border-emerald-200',
                                  sky: 'bg-sky-50 text-sky-800 border-sky-200',
                                  amber: 'bg-amber-50 text-amber-900 border-amber-200',
                                  rose: 'bg-rose-50 text-rose-800 border-rose-200',
                                  teal: 'bg-teal-50 text-teal-800 border-teal-200',
                                  slate: 'bg-slate-100 text-slate-700 border-slate-200',
                                };
                                return (
                                  <div className="flex flex-col gap-1 items-start">
                                    <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold border ${toneMap[st.tone]}`} title={st.code}>
                                      {st.label}
                                    </span>
                                    {r.isOverdue && (
                                      <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-mono font-bold bg-rose-600 text-white">
                                        OVERDUE
                                      </span>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>

                            {/* Compact Turnaround & SLA Summary */}
                            <td className="px-4 py-3 font-mono text-slate-800 whitespace-nowrap">
                              <div className="flex flex-col gap-1 items-start">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-xs text-slate-900">{r.totalTat || '—'}</span>
                                  {!r.tat?.isMeasured ? (
                                    <span
                                      className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-slate-100 text-slate-600 border border-slate-200"
                                      title="Insufficient SAP header/audit timestamps to measure SLA"
                                    >
                                      ⏳ Unmeasured
                                    </span>
                                  ) : r.tat?.bottleneckStepName && r.tat.bottleneckStepName !== 'none' ? (
                                    <span
                                      className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-amber-100 text-amber-900 border border-amber-200 truncate max-w-[120px]"
                                      title={r.tat.bottleneckReason || 'Bottleneck detected'}
                                    >
                                      ⚠️ {r.tat.bottleneckStepName.toUpperCase()}
                                    </span>
                                  ) : (
                                    <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                      ✓ SLA Met
                                    </span>
                                  )}
                                </div>
                                <span
                                  className="text-[10px] text-slate-500"
                                  title="Stage breakdown: Approval (Target ≤2h) · Work Shift · Closing (Target ≤45m)"
                                >
                                  Appr {r.approvalTat || '—'} · Work {r.workTat || '—'} · Close {r.closingTat || '—'}
                                </span>
                              </div>
                            </td>

                            <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() => {
                                  if (onOpenPermit && r.category === 'permit') {
                                    onOpenPermit(r.permitNo);
                                  } else {
                                    setSelectedRecordForDetail(r);
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-blue-600 hover:bg-blue-50 transition cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[15px]">visibility</span>
                                <span>Inspect</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>

                      <tfoot className="border-t border-slate-200 bg-slate-50 font-display">
                        <tr className="sticky bottom-0 z-20 bg-slate-50 shadow-xs">
                          <td
                            colSpan={4}
                            className="px-4 py-3.5 font-bold text-slate-700 bg-slate-50 border-t border-slate-200"
                          >
                            Total Activity ({recordView === 'all' ? 'All Matching' : recordView === 'live' ? 'Recent <3M' : 'Older >3M'})
                          </td>
                          <td
                            colSpan={6}
                            className="px-4 py-3.5 font-mono font-extrabold text-slate-900 bg-slate-50 border-t border-slate-200 text-right pr-6"
                          >
                            {displayRecords.length} records matching
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              )}

              {/* Pagination Controls */}
              {displayRecords.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs font-mono text-slate-500 pt-1">
                  <div>
                    Showing <strong>{Math.min((currentPage - 1) * pageSize + 1, displayRecords.length)}</strong> to{' '}
                    <strong>{Math.min(currentPage * pageSize, displayRecords.length)}</strong> of{' '}
                    <strong>{displayRecords.length}</strong> filtered records
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1.5">
                      <span>Rows:</span>
                      <select
                        value={pageSize}
                        onChange={(e) => {
                          setPageSize(Number(e.target.value));
                          setCurrentPage(1);
                        }}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700"
                      >
                        <option value={25}>25</option>
                        <option value={50}>50</option>
                        <option value={100}>100</option>
                        <option value={1000}>All</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={currentPage <= 1}
                        onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                        className="rounded-lg border border-slate-200 px-2 py-1 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      >
                        Previous
                      </button>
                      <span className="px-2">
                        {currentPage} / {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={currentPage >= totalPages}
                        onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
                        className="rounded-lg border border-slate-200 px-2 py-1 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Quick-Jump Strip to Specialized Analytics Tabs (Avoids duplicating matrices on Overview) */}
            <div className="no-print rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-sm sm:text-base font-display font-bold text-slate-900">
                    Deep-Dive Matrices &amp; Lifecycle Analytics
                  </h3>
                  <p className="text-xs text-slate-500">
                    Jump directly to departmental cross-tabulations, daily trend charts, or sub-minute TAT bottlenecks.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('permit')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs font-bold text-[#006398] hover:bg-blue-100 transition cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">description</span>
                    <span>Permit Matrix ({permitRecords.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('isolation')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-purple-200 bg-purple-50/70 px-3.5 py-2 text-xs font-bold text-purple-800 hover:bg-purple-100 transition cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">lock</span>
                    <span>Isolation Matrix ({isolationRecords.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('analytics')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">query_stats</span>
                    <span>Charts &amp; Analytics</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('tat')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 transition cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">timer</span>
                    <span>Turnaround (TAT)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('users')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2 text-xs font-bold text-indigo-800 hover:bg-indigo-100 transition cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">group</span>
                    <span>User Performance</span>
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* TAB 2: PERMIT TYPE ONLY */}
        {activeTab === 'permit' && (
          <PermitTypeCode
            records={permitRecords}
            startDate={permitStart}
            endDate={permitEnd}
            onStartDate={handlePermitStartDateChange}
            onEndDate={handlePermitEndDateChange}
            searchOpen={permitSearchOpen}
            onToggleSearch={() => setPermitSearchOpen((v) => !v)}
            search={permitSearch}
            onSearch={setPermitSearch}
            selectedPresets={permitPresets}
            onTogglePreset={(p) => togglePreset('permit', p)}
            presetOpen={permitPresetOpen}
            onTogglePresetMenu={() => {
              setPermitPresetOpen((v) => !v);
              setIsolationPresetOpen(false);
            }}
            onClearPresets={() => handleClearPresets('permit')}
            isInitialView={!permitStart && permitPresets.length === 0}
            onCellDrillDown={handleCellDrillDown}
          />
        )}

        {/* TAB 3: ISOLATION TYPE ONLY */}
        {activeTab === 'isolation' && (
          <IsolationType
            records={isolationRecords}
            startDate={isolationStart}
            endDate={isolationEnd}
            onStartDate={handleIsolationStartDateChange}
            onEndDate={handleIsolationEndDateChange}
            searchOpen={isolationSearchOpen}
            onToggleSearch={() => setIsolationSearchOpen((v) => !v)}
            search={isolationSearch}
            onSearch={setIsolationSearch}
            selectedPresets={isolationPresets}
            onTogglePreset={(p) => togglePreset('isolation', p)}
            presetOpen={isolationPresetOpen}
            onTogglePresetMenu={() => {
              setIsolationPresetOpen((v) => !v);
              setPermitPresetOpen(false);
            }}
            onClearPresets={() => handleClearPresets('isolation')}
            isInitialView={!isolationStart && isolationPresets.length === 0}
            onCellDrillDown={handleCellDrillDown}
          />
        )}

        {/* TAB 4: CHARTS & ANALYTICS */}
        {activeTab === 'analytics' && (
          <ReportAnalytics records={allRecords} />
        )}

        {/* TAB 5: TURNAROUND TIME (TAT) ANALYTICS */}
        {activeTab === 'tat' && (
          <PermitTatAnalytics
            records={allRecords}
            onOpenPermit={onOpenPermit}
          />
        )}

        {/* TAB 6: USER ID CREATION & PERFORMANCE REPORT */}
        {activeTab === 'users' && (
          <UserPerformanceReport
            records={permitRecords}
            onDrillDownUser={(title, userRecords) =>
              setDrillDownModal({
                isOpen: true,
                title,
                subtitle: `${userRecords.length} permit(s) matching selected SAP User ID`,
                records: userRecords,
              })
            }
          />
        )}

        {/* Footer */}
        <footer className="flex flex-col gap-2 rounded-2xl border border-slate-200/90 bg-white p-4 text-xs text-slate-500 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-700">GFL PTW Executive Analytics</span>
            <span>•</span>
            <span>{formatPlantLabel(selectedPlant)}</span>
          </div>
          <span className="text-slate-400">
            Departments and type columns are generated dynamically from matching SAP records.
          </span>
        </footer>

        {/* Modal 1: Matrix Cell Drill-Down Modal */}
        {drillDownModal && drillDownModal.isOpen && typeof document !== 'undefined' && createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 top-0 left-0 right-0 bottom-0 z-[100] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-md animate-in fade-in duration-150 overflow-y-auto"
            onClick={() => setDrillDownModal(null)}
          >
            <div
              className="w-full max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4 max-h-[85vh] flex flex-col my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-lg font-display font-bold text-slate-900">
                    {drillDownModal.title}
                  </h3>
                  <p className="text-xs font-mono text-slate-500">
                    {drillDownModal.subtitle}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const headers = [
                        'Date',
                        'Category',
                        'Permit/Isolation No',
                        'Type',
                        'Plant (Werks)',
                        'Functional Location (Tplnr)',
                        'MO Type (Auart)',
                        'MO Number (Aufnr)',
                        'MO Text (KTEXT)',
                        'Notification Type (Qmart)',
                        'Notification Number (Qmnum)',
                        'Department',
                        'Location',
                        'Status',
                        'Creation TAT',
                        'Approval TAT',
                        'Work Execution TAT',
                        'Permit Closing TAT',
                        'Total TAT',
                        'Bottleneck Step',
                      ];
                      const rows = drillDownModal.records.map((r) => [
                        `"${r.date}"`,
                        `"${r.category}"`,
                        `"${r.permitNo}"`,
                        `"${r.type}"`,
                        `"${r.werks || r.rawPermit?.Werks || ''}"`,
                        `"${r.tplnr || r.rawPermit?.Tplnr || ''}"`,
                        `"${r.auart || r.rawPermit?.Auart || ''}"`,
                        `"${r.aufnr || r.rawPermit?.Aufnr || ''}"`,
                        `"${(r.ktext || r.rawPermit?.Ktext || (r.rawPermit as any)?.KTEXT || '').replace(/"/g, '""')}"`,
                        `"${r.qmart || r.rawPermit?.Qmart || ''}"`,
                        `"${r.qmnum || r.rawPermit?.Qmnum || ''}"`,
                        `"${r.department}"`,
                        `"${r.location || ''}"`,
                        `"${r.status || 'ACTIVE'}"`,
                        `"${r.creationTat || '—'}"`,
                        `"${r.approvalTat || '—'}"`,
                        `"${r.workTat || '—'}"`,
                        `"${r.closingTat || '—'}"`,
                        `"${r.totalTat || '—'}"`,
                        `"${r.tat?.bottleneckStepName || 'none'}"`,
                      ]);
                      exportToCSV(`GFL-drilldown-${drillDownModal.title.replace(/\s+/g, '_')}.csv`, headers, rows);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">download</span>
                    <span>Export CSV</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDrillDownModal(null)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[18px]">close</span>
                  </button>
                </div>
              </div>

              {/* Drill-down list */}
              <div className="flex-1 overflow-auto rounded-xl border border-slate-200 shadow-2xs">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-[10px] font-mono uppercase tracking-wider text-slate-600 shadow-xs border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2.5 font-bold">Date</th>
                      <th className="px-3 py-2.5 font-bold">Category</th>
                      <th className="px-3 py-2.5 font-bold">Number</th>
                      <th className="px-3 py-2.5 font-bold">Type</th>
                      <th className="px-3 py-2.5 font-bold">Plant</th>
                      <th className="px-3 py-2.5 font-bold">Functional Loc</th>
                      <th className="px-3 py-2.5 font-bold">Doc Ref / MO</th>
                      <th className="px-3 py-2.5 font-bold">Department</th>
                      <th className="px-3 py-2.5 font-bold">Creation TAT</th>
                      <th className="px-3 py-2.5 font-bold">Approval TAT</th>
                      <th className="px-3 py-2.5 font-bold">Work TAT</th>
                      <th className="px-3 py-2.5 font-bold">Closing TAT</th>
                      <th className="px-3 py-2.5 font-bold">Total TAT</th>
                      <th className="px-3 py-2.5 font-bold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {drillDownModal.records.map((r) => (
                      <tr key={`${r.category}-${r.id}`} className="hover:bg-blue-50/40">
                        <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {formatDate(r.date)}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md font-mono text-[10px] font-bold ${
                              r.category === 'permit'
                                ? 'bg-blue-100 text-blue-700'
                                : 'bg-purple-100 text-purple-700'
                            }`}
                          >
                            {r.category.toUpperCase()}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono font-bold text-slate-800">
                          {r.permitNo}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-700">
                          {(() => {
                            const meta = getTypeMeta(r.category, r.type);
                            return (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] font-bold shadow-2xs ${meta.badgeBg} ${meta.badgeText} border ${meta.borderClass}`}
                                >
                                  <PermitTypeIcon icon={meta.icon} type={meta.code} size={12} />
                                  <span>{r.type}</span>
                                </span>
                                {r.isAdditional ? (
                                  <span
                                    className="px-1.5 py-0.2 rounded font-mono text-[9px] font-bold bg-purple-100 text-purple-800 border border-purple-200"
                                    title={`Additional category attached to primary ${r.actualType || 'Permit'}`}
                                  >
                                    Additional Work
                                  </span>
                                ) : (
                                  r.category === 'permit' && (
                                    <span
                                      className="px-1.5 py-0.2 rounded font-mono text-[9px] font-bold bg-[#006398]/10 text-[#006398] border border-[#006398]/30"
                                      title="Primary Permit Type"
                                    >
                                      Primary Type
                                    </span>
                                  )
                                )}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap text-[11px]">
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200">
                            {r.werks || r.rawPermit?.Werks || '—'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-700 max-w-[120px] truncate text-[11px]" title={r.tplnr || r.rawPermit?.Tplnr || '—'}>
                          {r.tplnr || r.rawPermit?.Tplnr || '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap text-[11px]">
                          {(r.auart || r.rawPermit?.Auart) ? (
                            <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 text-[10px] font-bold">
                              MO: {r.auart || r.rawPermit?.Auart} #{r.aufnr || r.rawPermit?.Aufnr || ''}
                            </span>
                          ) : (r.qmart || r.rawPermit?.Qmart) ? (
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                              Notif: {r.qmart || r.rawPermit?.Qmart} #{r.qmnum || r.rawPermit?.Qmnum || ''}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">
                          {r.department}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {r.creationTat || '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {r.approvalTat || '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {r.workTat || '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {r.closingTat || '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono font-bold text-slate-800 whitespace-nowrap">
                          {r.totalTat || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setDrillDownModal(null);
                              if (onOpenPermit && r.category === 'permit') {
                                onOpenPermit(r.permitNo);
                              } else {
                                setSelectedRecordForDetail(r);
                              }
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-800 cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[15px]">visibility</span>
                            <span>Inspect</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-end pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setDrillDownModal(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* Modal 2: Quick Record Inspector */}
        {selectedRecordForDetail && typeof document !== 'undefined' && createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="record-inspector-title"
            className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/70 p-3 sm:p-6 backdrop-blur-sm animate-in fade-in duration-150"
            onClick={() => setSelectedRecordForDetail(null)}
          >
            {(() => {
              const r = selectedRecordForDetail;
              const stInfo = formatPermitStatusLabel(r.status);
              const plantCode = r.werks || r.rawPermit?.Werks || '';
              const primaryMeta = getTypeMeta(r.category, r.actualType || r.type);
              const refText =
                r.ktext ||
                r.rawPermit?.Ktext ||
                (r.rawPermit as any)?.KTEXT ||
                r.qmtxt ||
                r.rawPermit?.Qmtxt ||
                '';
              const toneBadgeMap: Record<string, string> = {
                emerald: 'bg-emerald-50 text-emerald-800 border-emerald-200',
                sky: 'bg-sky-50 text-sky-800 border-sky-200',
                amber: 'bg-amber-50 text-amber-900 border-amber-200',
                rose: 'bg-rose-50 text-rose-800 border-rose-200',
                teal: 'bg-teal-50 text-teal-800 border-teal-200',
                slate: 'bg-slate-100 text-slate-700 border-slate-200',
              };
              const stepStatusMeta: Record<string, { label: string; cls: string }> = {
                completed: { label: 'Completed', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
                in_progress: { label: 'In Progress', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
                pending: { label: 'Pending', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
                na: { label: 'Not Synced', cls: 'bg-slate-100 text-slate-500 border-slate-200' },
              };

              return (
                <div
                  className="w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
                  onClick={(e) => e.stopPropagation()}
                >
                  {/* Sticky Modal Header */}
                  <div className="shrink-0 flex items-start justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-r from-slate-50 to-white px-5 py-4">
                    <div className="flex items-start gap-3 min-w-0">
                      <span
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-black shadow-2xs ${
                          r.category === 'permit'
                            ? 'bg-blue-100 text-[#006398] border border-blue-200'
                            : 'bg-violet-100 text-violet-800 border border-violet-200'
                        }`}
                      >
                        <PermitTypeIcon icon={primaryMeta.icon} type={primaryMeta.code} size={18} />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 id="record-inspector-title" className="font-display text-base sm:text-lg font-extrabold text-slate-900 font-mono">
                            {r.permitNo}
                          </h3>
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${toneBadgeMap[stInfo.tone]}`} title={stInfo.code}>
                            {stInfo.label} ({stInfo.code})
                          </span>
                          {r.isOverdue && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-rose-600 text-white">
                              OVERDUE
                            </span>
                          )}
                          {r.isHighRisk && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-rose-50 text-rose-700 border border-rose-200">
                              High-Risk
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500 truncate">
                          {r.category === 'permit' ? primaryMeta.label : `${primaryMeta.label} Isolation`}
                          {plantCode ? ` · ${formatPlantLabel(plantCode)}` : ''}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedRecordForDetail(null)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer shrink-0"
                      aria-label="Close inspector"
                      title="Close (Esc)"
                    >
                      <span className="material-symbols-outlined text-[20px]">close</span>
                    </button>
                  </div>

                  {/* Scrollable Modal Body */}
                  <div className="flex-1 overflow-y-auto p-5 space-y-4">
                    {/* Operational Summary Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                        <span className="text-slate-400 font-mono text-[10px] uppercase tracking-wider block">
                          Date &amp; Shift Validity
                        </span>
                        <div className="mt-0.5 font-mono font-bold text-slate-900">
                          {formatDate(r.date)}
                          {r.validTo && r.validTo !== r.date ? ` → ${formatDate(r.validTo)}` : ''}
                          {r.validToTime ? ` (until ${r.validToTime.slice(0, 5)})` : ''}
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                        <span className="text-slate-400 font-mono text-[10px] uppercase tracking-wider block">
                          Department
                        </span>
                        <div className="mt-0.5 font-semibold text-slate-900">{r.department}</div>
                      </div>

                      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                        <span className="text-slate-400 font-mono text-[10px] uppercase tracking-wider block">
                          Operating Plant &amp; Area
                        </span>
                        <div className="mt-0.5 font-semibold text-slate-900">
                          {plantCode ? formatPlantLabel(plantCode) : '—'}
                          {r.location ? ` · ${r.location}` : ''}
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                        <span className="text-slate-400 font-mono text-[10px] uppercase tracking-wider block">
                          Safety Prerequisites
                        </span>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${
                            r.gasRequired ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-white text-slate-500 border-slate-200'
                          }`}>
                            Gas Test: {r.gasRequired ? 'Required' : 'No'}
                          </span>
                          <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${
                            r.lotoRequired ? 'bg-purple-50 text-purple-800 border-purple-200' : 'bg-white text-slate-500 border-slate-200'
                          }`}>
                            LOTO Isolation: {r.lotoRequired ? 'Required' : 'No'}
                          </span>
                        </div>
                      </div>

                      {r.jobDesc && (
                        <div className="sm:col-span-2 rounded-xl border border-slate-200/80 bg-white p-3">
                          <span className="text-slate-400 font-mono text-[10px] uppercase tracking-wider block">
                            Job Scope / Work Description
                          </span>
                          <p className="mt-0.5 text-xs font-medium text-slate-800 leading-relaxed">{r.jobDesc}</p>
                        </div>
                      )}
                    </div>

                    {/* SAP Technical & Order References */}
                    <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-3.5 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between font-bold text-slate-800">
                        <span className="flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-[16px] text-[#006398]">domain</span>
                          <span>SAP Technical &amp; Order Reference</span>
                        </span>
                        {plantCode && (
                          <span className="font-mono text-[11px] px-2.5 py-0.5 rounded-md bg-blue-50 text-[#006398] border border-blue-200 font-bold">
                            {formatPlantLabel(plantCode)}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        <div className="bg-white p-2.5 rounded-lg border border-slate-200/80">
                          <span className="text-slate-400 font-mono text-[9px] block uppercase font-bold">Functional Location</span>
                          <span className="font-mono font-bold text-slate-800 break-all">
                            {r.tplnr || r.rawPermit?.Tplnr || '—'}
                          </span>
                        </div>

                        <div className="bg-white p-2.5 rounded-lg border border-slate-200/80">
                          <span className="text-slate-400 font-mono text-[9px] block uppercase font-bold">Equipment Tag</span>
                          <span className="font-mono font-bold text-slate-800">
                            {r.equnr || r.rawPermit?.Equnr || '—'}
                          </span>
                        </div>

                        <div className="sm:col-span-2 bg-white p-2.5 rounded-lg border border-slate-200/80">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-400 font-mono text-[9px] block uppercase font-bold">
                              {(r.auart || r.rawPermit?.Auart)
                                ? `Maintenance Order (${r.auart || r.rawPermit?.Auart})`
                                : (r.qmart || r.rawPermit?.Qmart)
                                ? `Notification (${r.qmart || r.rawPermit?.Qmart})`
                                : 'Reference Document'}
                            </span>
                            <span className="font-mono font-bold text-[#006398] text-[11px]">
                              {r.aufnr || r.rawPermit?.Aufnr || r.qmnum || r.rawPermit?.Qmnum || '—'}
                            </span>
                          </div>
                          {refText && (
                            <p className="text-slate-600 font-medium text-[11px] mt-1">
                              {refText}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Authorized Work Categories (Permits) */}
                    {r.category === 'permit' && (
                      <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-slate-800">
                            Authorized Work Categories
                          </span>
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md font-mono text-[10px] font-bold border ${primaryMeta.badgeBg} ${primaryMeta.badgeText} ${primaryMeta.borderClass}`}
                          >
                            <PermitTypeIcon icon={primaryMeta.icon} type={primaryMeta.code} size={12} />
                            <span>Primary: {primaryMeta.label}</span>
                          </span>
                        </div>

                        {r.additionalTypes && r.additionalTypes.length > 0 ? (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                              {r.additionalTypes.length + 1} Combined Work Types
                            </span>
                            {r.additionalTypes.map((addType) => {
                              const addMeta = getPermitTypeMeta(addType);
                              return (
                                <span
                                  key={addType}
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[11px] font-bold border shadow-2xs ${addMeta.badgeBg} ${addMeta.badgeText} ${addMeta.borderClass}`}
                                  title={`${addMeta.label} (${addMeta.code})`}
                                >
                                  <PermitTypeIcon icon={addMeta.icon} type={addMeta.code} size={12} />
                                  <span>{addMeta.label}</span>
                                </span>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-xs text-slate-500">
                            Single-category permit (no supplementary work hazards attached).
                          </p>
                        )}
                      </div>
                    )}

                    {/* Turnaround Time (TAT) Step-by-Step Lifecycle Analysis */}
                    {r.tat && (
                      <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="material-symbols-outlined text-[18px] text-[#006398]">timer</span>
                            <span className="font-bold text-xs text-slate-800">
                              Turnaround Time (TAT) Lifecycle Breakdown
                            </span>
                          </div>
                          <span className="font-mono text-xs font-black text-[#006398] bg-blue-100/80 px-2.5 py-0.5 rounded-md border border-blue-200">
                            Elapsed: {r.tat.totalTat}
                          </span>
                        </div>

                        {/* 4 Step Timeline */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                          {r.tat.steps.map((st) => {
                            const badge = stepStatusMeta[st.status] || stepStatusMeta.na;
                            return (
                              <div
                                key={st.name}
                                className={`p-3 rounded-xl border ${
                                  st.isBottleneck
                                    ? 'bg-rose-50/70 border-rose-200'
                                    : st.status === 'completed'
                                    ? 'bg-white border-slate-200'
                                    : st.status === 'in_progress'
                                    ? 'bg-blue-50/30 border-blue-200'
                                    : 'bg-white/80 border-slate-200/80'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-slate-800 text-[11px]">{st.label}</span>
                                  <span
                                    className={`font-mono font-bold text-[11px] px-2 py-0.5 rounded ${
                                      st.isBottleneck
                                        ? 'bg-rose-100 text-rose-800'
                                        : 'bg-slate-100 text-slate-900'
                                    }`}
                                  >
                                    {st.tatFormatted}
                                  </span>
                                </div>
                                <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono">
                                  <span className="text-slate-500">Target: &le; {formatDurationMinutes(st.targetMin)}</span>
                                  <span className={`px-1.5 py-0.2 rounded border font-semibold font-sans ${badge.cls}`}>
                                    {badge.label}
                                  </span>
                                </div>
                                {st.detail && (
                                  <p className="mt-1.5 text-[10px] text-slate-500 leading-snug">
                                    {st.detail}
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {/* Honest Lifecycle Diagnostic Callout */}
                        {r.isOverdue ? (
                          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-xs">
                            <span className="material-symbols-outlined text-[16px] text-rose-600 shrink-0 mt-0.5">error</span>
                            <div className="text-[11px]">
                              <span className="font-bold">Shift Overdue: </span>
                              <span>Validity window expired without permit handback/closure.</span>
                            </div>
                          </div>
                        ) : !r.tat.isMeasured ? (
                          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 text-xs">
                            <span className="material-symbols-outlined text-[16px] text-slate-500 shrink-0 mt-0.5">info</span>
                            <div className="text-[11px]">
                              <span className="font-bold">Audit Sync Needed for Step SLA: </span>
                              <span>Creation/approval step intervals will populate once detailed audit timestamps are synced in the Turnaround Time (TAT) tab.</span>
                            </div>
                          </div>
                        ) : r.tat.bottleneckReason ? (
                          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                            <span className="material-symbols-outlined text-[16px] text-amber-600 shrink-0 mt-0.5">warning</span>
                            <div className="text-[11px]">
                              <span className="font-bold">Process Bottleneck: </span>
                              <span>{r.tat.bottleneckReason}</span>
                            </div>
                          </div>
                        ) : r.tat.isLivePending ? (
                          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 text-xs">
                            <span className="material-symbols-outlined text-[16px] text-blue-600 shrink-0 mt-0.5">schedule</span>
                            <div className="text-[11px]">
                              <span className="font-bold">{r.tat.pendingStageLabel || 'Active Workflow Stage'}: </span>
                              <span>Measured steps so far meet SLA; permit is currently progressing through authorization/closure.</span>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-medium">
                            <span className="material-symbols-outlined text-[15px] text-emerald-600">check_circle</span>
                            <span>All measured lifecycle steps executed within target safety SLA benchmarks.</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Sticky Modal Footer */}
                  <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/80 px-5 py-3.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRecordForDetail(null);
                        setActiveTab('tat');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[16px] text-[#006398]">timer</span>
                      <span>View Full TAT Audit</span>
                    </button>

                    <div className="flex items-center gap-2">
                      {onOpenPermit && r.category === 'permit' && (
                        <button
                          type="button"
                          onClick={() => {
                            const pNo = r.permitNo;
                            setSelectedRecordForDetail(null);
                            onOpenPermit(pNo);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#006398] px-4 py-2 text-xs font-semibold text-white hover:bg-[#004e78] transition shadow-2xs cursor-pointer"
                        >
                          <span>Open Full Permit Record</span>
                          <span className="material-symbols-outlined text-[16px]">launch</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedRecordForDetail(null)}
                        className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>,
          document.body
        )}
      </div>
    </main>
  );
};

export default ReportModule;
