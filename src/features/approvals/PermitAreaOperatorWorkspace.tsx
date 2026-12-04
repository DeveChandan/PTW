import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { SapUser } from '../../core/auth/sapAuthContext';
import type { PermitDeepInsertResponse, PermitInfoRecord } from '../../core/types/ptw.types';
import { resolveLinkedIsolations } from '../../core/ptw/prerequisites';
import { sitePermitApi, type PlantPermitSummary } from '../../core/api/modules/sitePermit.api';
import { permitApproverApi } from '../../core/api/modules/permitApprover.api';
import { PERMIT_CATEGORIES, getPermitValidityState } from '../../core/ptw/siteProcedure';
import {
  PermitValidityBadge,
  PermitValidityBanner,
  useLiveNowMs,
  matchesValidityFilter,
  type ValidityQueueFilter
} from '../../shared/components/PermitValidityBadge';
import { buildPlantOptions, getDefaultPlantFilter } from '../../core/ptw/plants';
import { toast } from '../../shared/context/ToastContext';
import { getMaxHazardRisk } from '../permits/RiskMatrix5x5Section';
import { getTimeBand } from '../../core/ptw/approvalMatrix';
import { useUserPtwRoles } from '../../shared/hooks/useUserPtwRoles';
import {
  resolveWorkspaceScope,
  getScopedWorkCentersForPlant,
  isPermitInUserScope,
  filterPlantOptionsForScope
} from '../../core/auth/ptwAccess';
import { CertificateActions } from '../isolation/CertificateActions';

interface PermitAreaOperatorWorkspaceProps {
  user: SapUser | null;
  onBack: () => void;
  initialPermitNo?: string;
}

type FilterStatus = 'PENDING_CLEARANCE' | 'ALL' | 'COMPLETED' | 'REJECTED';
type DatePreset = 'THIS_MONTH' | 'LAST_WEEK' | 'TODAY' | 'LAST_30_DAYS' | 'ALL' | 'CUSTOM';
type DossierTab = 'clearance' | 'overview' | 'hazards' | 'gas' | 'isolation' | 'approvals';
type MobileView = 'queue' | 'detail';

function getCategoryBadgeClass(code: string): string {
  const clean = (code || '').trim().toUpperCase();
  if (clean === 'HOT') return 'bg-rose-50 text-rose-700 border-rose-200 ring-rose-500/10';
  if (clean === 'COLD') return 'bg-sky-50 text-sky-700 border-sky-200 ring-sky-500/10';
  if (clean === 'CONF' || clean === 'CSE') return 'bg-purple-50 text-purple-700 border-purple-200 ring-purple-500/10';
  if (clean === 'HGHT' || clean === 'W@H' || clean === 'HEIGHT') return 'bg-amber-50 text-amber-700 border-amber-200 ring-amber-500/10';
  if (clean === 'ELEC') return 'bg-yellow-50 text-yellow-800 border-yellow-200 ring-yellow-500/10';
  if (clean === 'RAD' || clean === 'RADI') return 'bg-orange-50 text-orange-700 border-orange-200 ring-orange-500/10';
  if (clean === 'EXCV' || clean === 'EXCA' || clean === 'EXC') return 'bg-emerald-50 text-emerald-700 border-emerald-200 ring-emerald-500/10';
  if (clean === 'LINE' || clean === 'LBRK' || clean === 'LNBK') return 'bg-teal-50 text-teal-700 border-teal-200 ring-teal-500/10';
  if (clean === 'RIGG' || clean === 'RIG') return 'bg-indigo-50 text-indigo-700 border-indigo-200 ring-indigo-500/10';
  if (clean === 'HYPN' || clean === 'HYD_PNEU') return 'bg-cyan-50 text-cyan-700 border-cyan-200 ring-cyan-500/10';
  return 'bg-slate-100 text-slate-700 border-slate-200 ring-slate-500/10';
}

export function getCategoryInfo(code: string) {
  const clean = (code || '').trim();
  const upper = clean.toUpperCase();
  const found = PERMIT_CATEGORIES.find(
    (c) =>
      c.code.toUpperCase() === upper ||
      c.sapCode.toUpperCase() === upper ||
      (c.code === 'HGHT' && (upper === 'W@H' || upper === 'HEIGHT')) ||
      (c.code === 'CONF' && upper === 'CSE') ||
      (c.code === 'LINE' && (upper === 'LBRK' || upper === 'LNBK')) ||
      (c.code === 'RIGG' && upper === 'RIG') ||
      (c.code === 'HYPN' && upper === 'HYD_PNEU') ||
      (c.code === 'EXCV' && (upper === 'EXCA' || upper === 'EXC')) ||
      (c.code === 'RAD' && upper === 'RADI')
  );
  return {
    code: clean,
    label: found?.label || clean,
    icon: found?.icon || 'description',
    desc: found?.desc || 'Permit Activity',
    badgeClass: getCategoryBadgeClass(clean)
  };
}

const PRESET_OPERATOR_COMMENTS = [
  'Area inspected and verified safe for maintenance activity. Process boundaries and local isolations confirmed.',
  'Field equipment cleared and surrounding plant units informed of work. Safe to proceed.',
  'Positive isolation barriers inspected on site. Adjacent operating equipment shielded and protected.',
  'Pre-work housekeeping, drainage and area environmental safeguards confirmed with operating shift.'
];

const PRESET_REJECT_REASONS = [
  'SIMOPS conflict with adjacent live production process or simultaneous maintenance',
  'Process line not fully drained / residual pressure or chemical presence detected',
  'Physical isolation or local LOTO locks not confirmed at equipment boundary',
  'Emergency exits, eyewash stations or fire response routes obstructed in local area',
  'Severe weather / abnormal plant operating condition in vicinity',
  'Discrepancy between permit boundary and actual plant equipment location'
];

export const PermitAreaOperatorWorkspace: React.FC<PermitAreaOperatorWorkspaceProps> = ({
  user,
  onBack,
  initialPermitNo
}) => {
  const [plant, setPlant] = useState<string>(getDefaultPlantFilter(user?.plant));
  const [searchQuery, setSearchQuery] = useState<string>(initialPermitNo || '');
  const [filterStatus, setFilterStatus] = useState<FilterStatus>('PENDING_CLEARANCE');
  const [validityFilter, setValidityFilter] = useState<ValidityQueueFilter>('ALL');
  const nowMs = useLiveNowMs();
  const [dossierTab, setDossierTab] = useState<DossierTab>('clearance');
  const [mobileView, setMobileView] = useState<MobileView>(initialPermitNo ? 'detail' : 'queue');

  const [loadingList, setLoadingList] = useState<boolean>(false);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [sapConnected, setSapConnected] = useState<boolean>(true);
  const [detailSyncWarning, setDetailSyncWarning] = useState<string | null>(null);

  const [permits, setPermits] = useState<PermitInfoRecord[]>([]);
  const [selectedPermitNo, setSelectedPermitNo] = useState<string>(initialPermitNo || '');
  const [selectedPermit, setSelectedPermit] = useState<PermitDeepInsertResponse | null>(null);

  // Creation Date & Pagination State (matching SAP OData V4 Erdat filter & $top=50&$count=true)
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
  const [offset, setOffset] = useState<number>(0);
  const [pageSize, setPageSize] = useState<number>(50);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [plantSummary, setPlantSummary] = useState<PlantPermitSummary | null>(null);

  // Area Operator Form State
  const [operatorComments, setOperatorComments] = useState<string>(PRESET_OPERATOR_COMMENTS[0]);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [copiedPermit, setCopiedPermit] = useState<string | null>(null);

  // Area Operator Verification Checkboxes
  const [checkAreaClear, setCheckAreaClear] = useState<boolean>(true);
  const [checkSimopsEvaluated, setCheckSimopsEvaluated] = useState<boolean>(true);
  const [checkProcessDepressurized, setCheckProcessDepressurized] = useState<boolean>(true);
  const [checkEmergencyRoutes, setCheckEmergencyRoutes] = useState<boolean>(true);

  // Rejection Modal State
  const [showRejectModal, setShowRejectModal] = useState<boolean>(false);
  const [rejectReason, setRejectReason] = useState<string>('');
  const [rejectCustomComments, setRejectCustomComments] = useState<string>('');

  const abortControllerRef = useRef<AbortController | null>(null);

  // Scroll to top on view changes
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
  }, [selectedPermitNo, dossierTab, mobileView]);

  // Helper to create basic permit placeholder from summary record
  const createBasicPermitDossier = (record: PermitInfoRecord): PermitDeepInsertResponse => {
    return {
      ...(record as unknown as PermitDeepInsertResponse),
      _Worker: [],
      _PPE: [],
      _Safety: [],
      _HazardControl: [],
      _Isolation: [],
      _Approval: [],
      _ShiftRenewal: [],
      _Attachment: [],
      _AuditLog: [],
      _WorkType: [],
      _CHK: [],
      _Equipment: [],
      _NATW: []
    };
  };

  // Load Plant-wide aggregate counts for KPI cards synchronized with date boundaries
  const loadPlantSummary = async (
    targetPlant: string,
    signal?: AbortSignal,
    fFrom = dateFrom,
    fTo = dateTo,
    forceRefresh = false
  ) => {
    if (!targetPlant?.trim()) return;
    if (!isUserAdmin && areaOperatorScope.pairs.length === 0) {
      setPlantSummary(null);
      return;
    }
    try {
      const summary = await sitePermitApi.getPlantSummary(
        targetPlant,
        signal,
        forceRefresh,
        fFrom,
        fTo,
        isUserAdmin ? undefined : getScopedWorkCentersForPlant(areaOperatorScope, targetPlant)
      );
      if (!signal?.aborted) {
        setPlantSummary(summary);
      }
    } catch (err) {
      console.warn('[PermitAreaOperatorWorkspace] Could not load plant summary:', err);
    }
  };

  // Helper to apply quick creation date presets matching SAP OData V4 Erdat filter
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
    setOffset(0);
    void loadPermits(0, filterStatus, pageSize, searchQuery, from, to, plant);
    void loadPlantSummary(plant, undefined, from, to);
  };

  // Load Permit List from SAP with pagination and server-side filtering
  const loadPermits = async (
    targetOffset = offset,
    targetStatus = filterStatus,
    targetPageSize = pageSize,
    targetSearch = searchQuery,
    targetDateFrom = dateFrom,
    targetDateTo = dateTo,
    targetPlant = plant
  ) => {
    if (!isUserAdmin && areaOperatorScope.pairs.length === 0) {
      setPermits([]);
      setTotalCount(0);
      setSelectedPermitNo('');
      setSelectedPermit(null);
      setLoadingList(false);
      return;
    }
    setLoadingList(true);
    try {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;

      // Map filterStatus to SAP OData filter parameter (excluding non-relevant CLSD/CLOS/CANC)
      let sapStatus = 'AREA_OPERATOR_QUEUE';
      if (targetStatus === 'PENDING_CLEARANCE') sapStatus = 'PENDING_CLEARANCE';
      else if (targetStatus === 'COMPLETED') sapStatus = 'CLEARANCE_COMPLETED';
      else if (targetStatus === 'REJECTED') sapStatus = 'REJT';
      else if (targetStatus === 'ALL') sapStatus = 'AREA_OPERATOR_QUEUE';

      const data = await sitePermitApi.list({
        plant: targetPlant === 'ALL' ? '' : targetPlant,
        workCenter: isUserAdmin ? undefined : getScopedWorkCentersForPlant(areaOperatorScope, targetPlant),
        search: targetSearch,
        skip: targetOffset,
        top: targetPageSize,
        signal: controller.signal,
        type: 'ALL',
        status: sapStatus,
        dateFrom: targetDateFrom,
        dateTo: targetDateTo,
        select: [
          'Permit_No',
          'PermitType',
          'Status',
          'JobDesc',
          'AreaLoc',
          'Werks',
          'Arbpl',
          'Erdat',
          'Erzet',
          'ValidFromD',
          'ValidFromT',
          'ValidToD',
          'ValidToT',
          'SupvName',
          'Aenam',
          'PermitIssuer'
        ],
        expand: ['_WorkType']
      });
      const scopedData = data.filter((p) => isPermitInUserScope(p, areaOperatorScope, isUserAdmin));
      setPermits(scopedData);
      setTotalCount(
        areaOperatorScope.isScoped || (!isUserAdmin && areaOperatorScope.plants.length > 0)
          ? scopedData.length
          : (typeof data.totalCount === 'number' ? data.totalCount : scopedData.length)
      );
      setOffset(targetOffset);
      setSapConnected(true);

      // Auto-select initial or first in-scope permit if none selected
      if (!selectedPermitNo && scopedData.length > 0) {
        const preferred = scopedData.find((p) => p.Status === 'ACCP') || scopedData[0];
        if (preferred) {
          setSelectedPermitNo(preferred.Permit_No);
          void loadPermitDetail(preferred.Permit_No, scopedData);
        }
      } else if (scopedData.length === 0) {
        setSelectedPermitNo('');
        setSelectedPermit(null);
      }
    } catch (err: unknown) {
      const isCanceled = err instanceof Error && (err.name === 'AbortError' || err.name === 'CanceledError' || (err as any).code === 'ERR_CANCELED');
      if (!isCanceled) {
        setSapConnected(false);
        setPermits([]);
        setSelectedPermitNo('');
        setSelectedPermit(null);
        toast.error('Unable to fetch permit records from SAP. Please verify your VPN / network connection.', {
          title: 'SAP Connection Error'
        });
      }
    } finally {
      setLoadingList(false);
    }
  };

  // Load Specific Permit Deep Detail without blocking UI
  const loadPermitDetail = async (
    permitNo: string,
    currentList: PermitInfoRecord[] = permits,
    forceRefresh = false
  ) => {
    if (!permitNo?.trim()) return;

    // 1. Immediately provide basic dossier so user never sees a blank screen or stuck spinner
    const matched = currentList.find((p) => p.Permit_No === permitNo) || permits.find((p) => p.Permit_No === permitNo);
    if (matched && (!selectedPermit || selectedPermit.Permit_No !== permitNo)) {
      setSelectedPermit(createBasicPermitDossier(matched));
    }

    setLoadingDetail(true);
    setDetailSyncWarning(null);

    try {
      const detail = await sitePermitApi.read(permitNo, undefined, forceRefresh);
      if (!isPermitInUserScope(detail, areaOperatorScope, isUserAdmin)) {
        setSelectedPermit(null);
        setSelectedPermitNo('');
        toast.warning(
          `Permit ${detail.Permit_No} (${detail.Werks || '—'} / ${detail.Arbpl || '—'}) is outside your assigned Plant & Work Center scope.`,
          { title: 'Scope Restricted' }
        );
        return;
      }
      setSelectedPermit(detail);
      setSapConnected(true);
    } catch (err: unknown) {
      setSapConnected(false);
      setDetailSyncWarning(
        'Permit details could not be loaded from SAP. Refresh before taking action.'
      );
      setSelectedPermit(null);
    } finally {
      setLoadingDetail(false);
    }
  };


  useEffect(() => {
    if (selectedPermitNo) {
      void loadPermitDetail(selectedPermitNo);
    }
  }, [selectedPermitNo]);

  // Copy permit helper
  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedPermit(text);
    setTimeout(() => setCopiedPermit(null), 2000);
    toast.info(`Permit ${text} copied to clipboard`, { title: 'Copied' });
  };

  // Handle Area Operator Complete / Accept Submission via SAP RAP Bound Action: completeAreaOperator
  const handleCompleteAreaOperator = async () => {
    if (!selectedPermit || loadingDetail || detailSyncWarning) return;

    if (getPermitValidityState(selectedPermit).isExpired) {
      toast.warning(
        `Permit ${selectedPermit.Permit_No} validity has ended (${selectedPermit.ValidToD || ''} ${selectedPermit.ValidToT || ''}). Field activation is locked; you can reject/return it.`,
        { title: 'Validity Ended' }
      );
      return;
    }

    if (!hasAreaOperatorAuthorization) {
      toast.error('You do not have the required Area Operator (PTW_AREA_OPP) role to complete this action.', {
        title: 'Authorization Required'
      });
      return;
    }

    if (!isPermitInUserScope(selectedPermit, areaOperatorScope, isUserAdmin)) {
      toast.warning(
        `Permit ${selectedPermit.Permit_No} (${selectedPermit.Werks || '—'} / ${selectedPermit.Arbpl || '—'}) is outside your assigned Plant & Work Center scope.`,
        { title: 'Scope Restricted' }
      );
      return;
    }

    if (!isReadyForClearance) {
      toast.warning(
        `Permit is currently in status ${selectedPermit.Status}. Section K Field Acceptance (ACCP) must be completed before Area Operator clearance.`,
        { title: 'Workflow Stage Incomplete' }
      );
      return;
    }

    if (!checkAreaClear || !checkSimopsEvaluated || !checkProcessDepressurized || !checkEmergencyRoutes) {
      toast.warning('Please confirm all 4 Area Operator site verification checkboxes before completing.', {
        title: 'Safeguard Checklist Required'
      });
      return;
    }

    const finalComments = operatorComments.trim();
    if (!finalComments) {
      toast.warning('Please provide area verification remarks or boundary status.', {
        title: 'Comments Required'
      });
      return;
    }

    setSubmitting(true);
    try {
      // Dedicated SAP RAP Bound Action:
      // POST /Approval/com.sap.gateway.srvd_a2x.zptw_services.v0001.completeAreaOperator
      // Payload: { PermitNo: string, Comments: string }
      await permitApproverApi.executeCompleteAreaOperatorAction({
        permitNo: selectedPermit.Permit_No,
        comments: finalComments,
        plant: selectedPermit.Werks || areaOperatorScope.plant || plant,
        workCenter: selectedPermit.Arbpl || areaOperatorScope.workCenter
      });

      toast.success(
        `Permit ${selectedPermit.Permit_No} cleared by Area Operator and Activated (ACTV) via SAP .completeAreaOperator action!`,
        { title: 'Area Operator Clearance Completed' }
      );

      // Immediate UI update
      setSelectedPermit((prev) => (prev ? { ...prev, Status: 'ACTV' } : prev));
      setPermits((prev) =>
        prev.map((p) => (p.Permit_No === selectedPermit.Permit_No ? { ...p, Status: 'ACTV' } : p))
      );

      // Force-refresh detail, list and summary bypassing all TTL caches
      await loadPermitDetail(selectedPermit.Permit_No, permits, true);
      void loadPermits(offset, filterStatus, pageSize, searchQuery, dateFrom, dateTo, plant);
      void loadPlantSummary(plant, undefined, dateFrom, dateTo, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit Area Operator clearance to SAP', {
        title: 'Area Operator Clearance Failed'
      });
    } finally {
      setSubmitting(false);
    }
  };

  // Handle Area Operator Rejection Submission via SAP RAP Bound Action: rejectAreaOperator
  const handleRejectAreaOperator = async () => {
    if (!selectedPermit || loadingDetail || detailSyncWarning) return;

    if (getPermitValidityState(selectedPermit).isExpired) {
      toast.warning(
        `Permit ${selectedPermit.Permit_No} validity has ended (${selectedPermit.ValidToD || ''} ${selectedPermit.ValidToT || ''}). Rejection is locked.`,
        { title: 'Validity Ended' }
      );
      return;
    }

    if (!hasAreaOperatorAuthorization) {
      toast.error('You do not have the required Area Operator (PTW_AREA_OPP) role to reject permits.', {
        title: 'Authorization Required'
      });
      return;
    }

    if (!isPermitInUserScope(selectedPermit, areaOperatorScope, isUserAdmin)) {
      toast.warning(
        `Permit ${selectedPermit.Permit_No} (${selectedPermit.Werks || '—'} / ${selectedPermit.Arbpl || '—'}) is outside your assigned Plant & Work Center scope.`,
        { title: 'Scope Restricted' }
      );
      return;
    }

    const finalReason = (rejectCustomComments || rejectReason).trim();
    if (!finalReason) {
      toast.warning('Please provide safety reason / justification for Area Operator rejection.', {
        title: 'Rejection Reason Required'
      });
      return;
    }

    setSubmitting(true);
    try {
      // Dedicated SAP RAP Bound Action:
      // POST /Approval/com.sap.gateway.srvd_a2x.zptw_services.v0001.rejectAreaOperator
      // Payload: { PermitNo: string, Reason: string }
      await permitApproverApi.executeRejectAreaOperatorAction({
        permitNo: selectedPermit.Permit_No,
        reason: finalReason,
        plant: selectedPermit.Werks || areaOperatorScope.plant || plant,
        workCenter: selectedPermit.Arbpl || areaOperatorScope.workCenter
      });

      toast.success(
        `Permit ${selectedPermit.Permit_No} REJECTED by Area Operator via SAP .rejectAreaOperator action`,
        { title: 'Permit Rejected by Area Operator' }
      );

      setShowRejectModal(false);
      setRejectReason('');
      setRejectCustomComments('');

      // Immediate UI state update
      setSelectedPermit((prev) => (prev ? { ...prev, Status: 'REJT' } : prev));
      setPermits((prev) =>
        prev.map((p) => (p.Permit_No === selectedPermit.Permit_No ? { ...p, Status: 'REJT' } : p))
      );

      // Force-refresh detail, list and summary bypassing all TTL caches
      await loadPermitDetail(selectedPermit.Permit_No, permits, true);
      void loadPermits(offset, filterStatus, pageSize, searchQuery, dateFrom, dateTo, plant);
      void loadPlantSummary(plant, undefined, dateFrom, dateTo, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to reject permit in SAP', {
        title: 'Area Operator Rejection Failed'
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleFilterChange = (newStatus: FilterStatus) => {
    setFilterStatus(newStatus);
    setOffset(0);
    void loadPermits(0, newStatus, pageSize, searchQuery, dateFrom, dateTo, plant);
  };

  // Counts for KPI Strip (Plant-wide summary from SAP with fallback)
  const pendingCount = useMemo(() => {
    if (plantSummary?.pendingClearance !== undefined) return plantSummary.pendingClearance;
    if (plantSummary?.accepted !== undefined) return plantSummary.accepted;
    return permits.filter((p) => p.Status === 'ACCP').length;
  }, [plantSummary, permits]);

  const completedCount = useMemo(() => {
    if (plantSummary?.statusCounts) {
      const sc = plantSummary.statusCounts;
      // Area Operator active clearance: ISSU/ACTV + ACCL + AROP (excludes non-relevant CLSD/CLOS/CANC)
      return (sc.ISSU || 0) + (sc.ACCL || 0) + (sc.AROP || 0);
    }
    if (plantSummary?.active !== undefined) return plantSummary.active;
    return permits.filter((p) => p.Status === 'ISSU' || p.Status === 'ACTV' || p.Status === 'ACCL' || p.Status === 'AROP').length;
  }, [plantSummary, permits]);

  const rejectedCount = useMemo(() => {
    if (plantSummary?.rejected !== undefined) return plantSummary.rejected;
    return permits.filter((p) => p.Status === 'REJT' || p.Status === 'CANC').length;
  }, [plantSummary, permits]);

  const totalPlantCount = useMemo(() => {
    if (plantSummary?.total !== undefined) return plantSummary.total;
    return totalCount > 0 ? totalCount : permits.length;
  }, [plantSummary, totalCount, permits]);

  const queueTotalCount = useMemo(() => {
    if (plantSummary?.statusCounts) {
      const sc = plantSummary.statusCounts;
      // Area Operator queue: ACCP + ISSU + ACCL + AROP + REJT (all active permits requiring area operator verification/action, excluding CLSD/CLOS/CANC)
      return (sc.ACCP || 0) + (sc.ISSU || 0) + (sc.ACCL || 0) + (sc.AROP || 0) + (sc.REJT || 0);
    }
    return totalCount > 0 ? totalCount : permits.length;
  }, [plantSummary, totalCount, permits]);

  // Risk info
  const riskInfo = useMemo(() => {
    return getMaxHazardRisk(selectedPermit?._HazardControl);
  }, [selectedPermit]);

  const isPermitRejected = useMemo(() => {
    if (!selectedPermit) return false;
    return (
      selectedPermit.Status === 'REJT' ||
      selectedPermit.Status === 'REJC' ||
      selectedPermit.Status === 'CANC'
    );
  }, [selectedPermit]);

  const isPermitActive = useMemo(() => {
    if (!selectedPermit) return false;
    return (
      selectedPermit.Status === 'ACTV' ||
      selectedPermit.Status === 'ISSU' ||
      selectedPermit.Status === 'ACCL' ||
      selectedPermit.Status === 'AROP' ||
      selectedPermit.Status === 'CLSD' ||
      selectedPermit.Status === 'CLOS'
    );
  }, [selectedPermit]);

  const isReadyForClearance = useMemo(() => {
    if (!selectedPermit) return false;
    return selectedPermit.Status === 'ACCP';
  }, [selectedPermit]);

  const categoryInfo = useMemo(() => {
    return getCategoryInfo(selectedPermit?.PermitType || '');
  }, [selectedPermit?.PermitType]);

  const permitTimeBand = useMemo(() => {
    return getTimeBand(selectedPermit?.ValidFromT || new Date());
  }, [selectedPermit?.ValidFromT]);

  // User authorization evaluation strictly from SAP /UserRole entity set
  const {
    roles: userRoles,
    displayRoles: userDisplayRoles,
    roleScopes: liveRoleScopes,
    isLoadingRoles,
    isUserAdmin,
    hasAreaOperatorRole: hasAreaOperatorAuthorization,
    refreshRoles
  } = useUserPtwRoles(user);

  const areaOperatorScope = useMemo(() => {
    const explicitRoles = ['PTW_AREA_OPP', 'PTW_AOPR', 'PTW_AREA_OWNER', 'PTW_AREA_ROLE', 'PTW_AREA_OPP_ROLE'];
    const hasExplicitAreaScope = liveRoleScopes.some((s) =>
      ['PTW_AREA_OPP', 'ZPTW_AREA_OPP', 'PTW_AOPR', 'ZPTW_AOPR', 'PTW_AREA_OWNER', 'ZPTW_AREA_OWNER', 'PTW_AREA_ROLE', 'PTW_AREA_OPP_ROLE'].includes(
        s.role.trim().toUpperCase()
      )
    );
    const targetRoles = hasExplicitAreaScope ? explicitRoles : [...explicitRoles, 'PTW_ISSU', 'PTW_ISSUER'];
    return resolveWorkspaceScope(user ? { ...user, roleScopes: liveRoleScopes } : null, targetRoles, isUserAdmin);
  }, [user, liveRoleScopes, isUserAdmin]);

  useEffect(() => {
    if (!isUserAdmin && areaOperatorScope.plants.length > 0 && !areaOperatorScope.plants.includes(plant)) {
      setPlant(areaOperatorScope.plant);
    }
  }, [isUserAdmin, areaOperatorScope.plant, areaOperatorScope.plants, plant]);

  const isSelectedInScope = useMemo(
    () => isPermitInUserScope(selectedPermit, areaOperatorScope, isUserAdmin),
    [selectedPermit, areaOperatorScope, isUserAdmin]
  );

  useEffect(() => {
    if (!isLoadingRoles && selectedPermit && !isSelectedInScope) {
      setSelectedPermit(null);
      setSelectedPermitNo('');
    }
  }, [isLoadingRoles, selectedPermit, isSelectedInScope]);

  useEffect(() => {
    if (isLoadingRoles && (!user?.roleScopes || user.roleScopes.length === 0)) {
      return;
    }
    if (!isUserAdmin && areaOperatorScope.plants.length > 0 && !areaOperatorScope.plants.includes(plant)) {
      return;
    }
    setOffset(0);
    void loadPermits(0, filterStatus, pageSize, searchQuery, dateFrom, dateTo, plant);
    void loadPlantSummary(plant, undefined, dateFrom, dateTo);
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [plant, areaOperatorScope.scopeKey, isUserAdmin, isLoadingRoles]);

  const selectedValidity = useMemo(
    () => getPermitValidityState(selectedPermit, nowMs),
    [selectedPermit, nowMs]
  );

  // Strictly filter permits by Area Operator's assigned Plant + Work Center
  const filteredPermits = useMemo(() => {
    return permits.filter(
      (p) =>
        isPermitInUserScope(p, areaOperatorScope, isUserAdmin) &&
        matchesValidityFilter(p, validityFilter, nowMs)
    );
  }, [permits, areaOperatorScope, isUserAdmin, validityFilter, nowMs]);

  // Checklist counts
  const checkedCount = [checkAreaClear, checkSimopsEvaluated, checkProcessDepressurized, checkEmergencyRoutes].filter(Boolean).length;
  const isChecklistComplete = checkedCount === 4;

  // Dynamic Area Operator Readiness Evaluation
  const areaClearanceReadiness = useMemo(() => {
    if (!selectedPermit) return null;

    const isPriorWorkflowComplete =
      selectedPermit.Status === 'ACCP' ||
      selectedPermit.Status === 'ISSU' ||
      selectedPermit.Status === 'ISSD' ||
      selectedPermit.Status === 'ACTV';

    const isPendingApprover = selectedPermit.Status === 'CRTD' || !selectedPermit.Status;
    const isPendingAcceptor = selectedPermit.Status === 'APPR';

    // Check gas if required
    const isGasReq =
      selectedPermit.PermitType === 'HOT' ||
      selectedPermit.PermitType === 'CONF' ||
      selectedPermit.PermitType === 'CSE' ||
      Boolean(selectedPermit.GasTestFreqHr && Number(selectedPermit.GasTestFreqHr) > 0);

    const gasTests = selectedPermit._GasTest || [];
    const hasGas = gasTests.length > 0;
    const latestGas = hasGas ? gasTests[gasTests.length - 1] : null;
    const isGasSafe =
      !isGasReq ||
      (hasGas &&
        Number(latestGas?.O2Pct || 0) >= 19.5 &&
        Number(latestGas?.O2Pct || 0) <= 23.5 &&
        Number(latestGas?.LelPct || 0) <= 5.0);

    // Isolation check
    const isIsoReq =
      selectedPermit.PermitType === 'ELEC' ||
      selectedPermit.PermitType === 'CONF' ||
      selectedPermit.PermitType === 'LINE' ||
      Boolean(selectedPermit.LotoRequired === 'X' || selectedPermit.IsolationRequired === 'X');

    const isolations = selectedPermit._Isolation || [];
    const hasIsolations = isolations.length > 0;
    const isIsolationVerified =
      !isIsoReq ||
      (hasIsolations &&
        isolations.every((iso) => !iso.Status || iso.Status === 'LOCK' || iso.Status === 'ACTV' || iso.Status === 'APPR'));

    const canClear =
      isReadyForClearance &&
      isChecklistComplete &&
      hasAreaOperatorAuthorization &&
      isGasSafe &&
      isIsolationVerified;

    return {
      isPriorWorkflowComplete,
      isPendingApprover,
      isPendingAcceptor,
      isGasReq,
      hasGas,
      isGasSafe,
      isIsoReq,
      hasIsolations,
      isIsolationVerified,
      isChecklistComplete,
      canClear,
      items: [
        {
          id: 'workflow',
          label: 'Prior Workflow Handover',
          status: isPermitRejected
            ? 'FAILED'
            : isPriorWorkflowComplete
            ? 'READY'
            : isPendingAcceptor
            ? 'PENDING_ACCEPTOR'
            : 'PENDING_APPROVER',
          message: isPermitRejected
            ? 'Permit was REJECTED during earlier workflow stages.'
            : isPriorWorkflowComplete
            ? 'Section K Field Acceptance completed (Status: ACCP). Ready for Area Operator clearance.'
            : isPendingAcceptor
            ? 'Permit approved by managers (Status: APPR). Awaiting Section K Field Acceptance by Site Supervisor.'
            : 'Permit created (Status: CRTD). Technical approvals and field acceptance must be completed first.'
        },
        {
          id: 'checklist',
          label: 'Area Operator Safeguards',
          status: isChecklistComplete ? 'READY' : 'PENDING',
          message: isChecklistComplete
            ? 'All 4 on-site verification safeguards confirmed.'
            : `${4 - checkedCount} of 4 site verification checkboxes pending confirmation.`
        },
        {
          id: 'gas',
          label: 'Atmospheric Gas Testing',
          status: !isGasReq ? 'NOT_APPLICABLE' : isGasSafe ? 'READY' : !hasGas ? 'PENDING' : 'FAILED',
          message: !isGasReq
            ? 'Atmospheric testing is not mandated for this category.'
            : !hasGas
            ? 'Initial Gas Test (Seq #1) has not been recorded yet.'
            : isGasSafe
            ? 'Atmospheric readings confirmed within safe limits.'
            : 'Atmospheric readings exceed permissible limits.'
        },
        {
          id: 'isolation',
          label: 'Process & Energy Isolation (LOTO)',
          status: !isIsoReq ? 'NOT_APPLICABLE' : isIsolationVerified ? 'READY' : 'PENDING',
          message: !isIsoReq
            ? 'LOTO / positive isolation certificate not required.'
            : isIsolationVerified
            ? 'Positive isolation & zero energy confirmed at boundary.'
            : 'Pending isolation confirmation on equipment boundary.'
        },
        {
          id: 'role',
          label: 'Area Operator Role Authorization',
          status: hasAreaOperatorAuthorization ? 'READY' : 'UNAUTHORIZED',
          message: hasAreaOperatorAuthorization
            ? `Authorized as ${isUserAdmin ? 'Administrator' : 'Permit Area Operator'}.`
            : `User (${user?.id || 'Unknown'}) does not have Area Operator (PTW_AREA_OPP) role.`
        }
      ]
    };
  }, [
    selectedPermit,
    isReadyForClearance,
    isPermitRejected,
    isChecklistComplete,
    checkedCount,
    hasAreaOperatorAuthorization,
    isUserAdmin,
    user?.id
  ]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans">
      {/* 1. Header Command Strip - Full Fluid Width */}
      <header className="sticky top-16 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-4 sm:px-6 lg:px-8 2xl:px-10 py-3.5 shadow-2xs">
        <div className="w-full flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors flex items-center justify-center border border-slate-200 shadow-2xs"
              title="Return to Launchpad"
            >
              <span className="material-symbols-outlined text-[20px]">arrow_back</span>
            </button>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-600 to-sky-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/20">
                <span className="material-symbols-outlined text-[24px]">engineering</span>
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-lg font-black tracking-tight text-slate-900 leading-tight">
                    Permit Area Operator Workspace
                  </h1>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200">
                    Area Operator Clearance
                  </span>
                </div>
                <p className="text-xs text-slate-500 font-medium">
                  Pre-Operational Site Verification, Process Boundary Isolation &amp; Area Clearance (SAP .completeAreaOperator / .rejectAreaOperator)
                </p>
              </div>
            </div>
          </div>

          {/* Plant Selector, SAP Connection Status & Reload */}
          <div className="flex items-center gap-2.5 self-end md:self-auto">
            {/* SAP Connection Pill */}
            <div
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold ${
                sapConnected
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  sapConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                }`}
              />
              <span className="font-mono text-[11px]">
                {sapConnected ? 'SAP Gateway: Connected' : 'SAP: Offline / VPN Req'}
              </span>
            </div>

            {/* User Role Authorization Indicator */}
            <div
              className={`hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold ${
                hasAreaOperatorAuthorization
                  ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">
                {hasAreaOperatorAuthorization ? 'verified_user' : 'shield_lock'}
              </span>
              <span className="font-mono text-[11px]">
                {hasAreaOperatorAuthorization
                  ? isUserAdmin
                    ? 'Role: PTW Admin'
                    : 'Role: Area Operator'
                  : 'Role: Read-Only Audit'}
              </span>
            </div>

            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono">
              <span className="material-symbols-outlined text-[16px] text-slate-400">factory</span>
              <span className="font-bold text-slate-700">Plant:</span>
              <select
                value={plant}
                disabled={!isUserAdmin && areaOperatorScope.plants.length <= 1}
                onChange={(e) => setPlant(e.target.value)}
                className="bg-transparent font-bold text-slate-900 outline-none cursor-pointer disabled:cursor-not-allowed"
              >
                {filterPlantOptionsForScope(
                  buildPlantOptions({ includeAll: true, currentWerks: plant }),
                  areaOperatorScope,
                  isUserAdmin
                ).map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {areaOperatorScope.workCenters.length > 0 ? (
                <span className="px-1.5 py-0.5 rounded bg-sky-100 text-[#006398] font-mono text-[10px] font-bold">
                  WC: {areaOperatorScope.workCenters.join(', ')}
                </span>
              ) : !isUserAdmin && !isLoadingRoles ? (
                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-mono text-[10px] font-bold">
                  WC: Unassigned
                </span>
              ) : null}
            </div>

            <button
              type="button"
              disabled={loadingList}
              onClick={() => {
                void loadPermits(offset, filterStatus, pageSize, searchQuery, dateFrom, dateTo, plant);
                void loadPlantSummary(plant, undefined, dateFrom, dateTo, true);
                if (selectedPermitNo) void loadPermitDetail(selectedPermitNo, permits, true);
              }}
              className="p-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600 transition active:scale-95 disabled:opacity-50 flex items-center justify-center cursor-pointer"
              title="Refresh SAP Queue"
            >
              <span className={`material-symbols-outlined text-[18px] ${loadingList ? 'animate-spin' : ''}`}>
                refresh
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* 2. Operational KPI Strip - Wide Fluid Grid */}
      <section className="bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 2xl:px-10 py-3.5">
        <div className="w-full grid grid-cols-2 md:grid-cols-4 gap-3.5">
          <button
            type="button"
            onClick={() => handleFilterChange('PENDING_CLEARANCE')}
            className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
              filterStatus === 'PENDING_CLEARANCE'
                ? 'bg-amber-50/90 border-amber-300 ring-2 ring-amber-400/25 shadow-xs'
                : 'bg-slate-50/70 border-slate-200/80 hover:bg-slate-100/70'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Awaiting Clearance
              </span>
              <span className="material-symbols-outlined text-[20px] text-amber-600">pending_actions</span>
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-black font-mono tabular-nums text-slate-900">{pendingCount}</span>
              <span className="text-[10px] font-mono text-amber-700 font-bold bg-amber-100/80 px-1.5 py-0.5 rounded">
                Status: ACCP
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleFilterChange('COMPLETED')}
            className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
              filterStatus === 'COMPLETED'
                ? 'bg-emerald-50/90 border-emerald-300 ring-2 ring-emerald-400/25 shadow-xs'
                : 'bg-slate-50/70 border-slate-200/80 hover:bg-slate-100/70'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Cleared / Active
              </span>
              <span className="material-symbols-outlined text-[20px] text-emerald-600">task_alt</span>
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-black font-mono tabular-nums text-slate-900">{completedCount}</span>
              <span className="text-[10px] font-mono text-emerald-700 font-bold bg-emerald-100/80 px-1.5 py-0.5 rounded">
                Status: ACTV
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleFilterChange('REJECTED')}
            className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
              filterStatus === 'REJECTED'
                ? 'bg-rose-50/90 border-rose-300 ring-2 ring-rose-400/25 shadow-xs'
                : 'bg-slate-50/70 border-slate-200/80 hover:bg-slate-100/70'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Operator Rejected
              </span>
              <span className="material-symbols-outlined text-[20px] text-rose-600">cancel</span>
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-black font-mono tabular-nums text-slate-900">{rejectedCount}</span>
              <span className="text-[10px] font-mono text-rose-700 font-bold bg-rose-100/80 px-1.5 py-0.5 rounded">
                REJT / CANC
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleFilterChange('ALL')}
            className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
              filterStatus === 'ALL'
                ? 'bg-indigo-50 border-indigo-500 ring-2 ring-indigo-500/20 shadow-xs'
                : 'bg-slate-50/70 border-slate-200/80 hover:bg-slate-100/70'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Total Site Register
              </span>
              <span className="material-symbols-outlined text-[20px] text-indigo-600">folder_open</span>
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-black font-mono tabular-nums text-slate-900">{totalPlantCount}</span>
              <span className="text-[10px] text-slate-500 font-medium">Live Register</span>
            </div>
          </button>
        </div>
      </section>

      {/* 3. Main Workspace - Responsive Balanced Fluid 12-Column Grid */}
      <main className="w-full px-4 sm:px-6 lg:px-8 2xl:px-10 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 flex-1">
        {/* Left Column: Permit Filter & Queue List */}
        <section
          className={`lg:col-span-4 xl:col-span-3 2xl:col-span-3 space-y-3.5 ${
            mobileView === 'detail' ? 'hidden lg:block' : 'block'
          }`}
        >
          {/* Search & Filter Bar */}
          <div className="bg-white p-3 rounded-2xl border border-slate-200/90 shadow-2xs space-y-2.5">
            <div className="relative">
              <span className="material-symbols-outlined absolute left-3 top-2.5 text-slate-400 text-[18px]">
                search
              </span>
              <input
                type="text"
                placeholder="Search permit #, equipment, area..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    setOffset(0);
                    void loadPermits(0, filterStatus, pageSize, searchQuery, dateFrom, dateTo, plant);
                  }
                }}
                className="w-full pl-9 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium placeholder:text-slate-400 focus:bg-white focus:border-indigo-600 focus:outline-none transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setOffset(0);
                    void loadPermits(0, filterStatus, pageSize, '', dateFrom, dateTo, plant);
                  }}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">close</span>
                </button>
              )}
            </div>

            {/* Creation Date Filter (Erdat) matching SAP OData V4 Erdat ge ... and Erdat le ... */}
            <div className="flex flex-col gap-1.5 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                <span className="flex items-center gap-1">
                  <span className="material-symbols-outlined text-[15px] text-indigo-700">calendar_month</span>
                  <span>Created:</span>
                </span>
                {datePreset !== 'ALL' && (
                  <span className="text-[10px] text-indigo-800 bg-indigo-50 px-2 py-0.5 rounded-full font-mono font-bold border border-indigo-200">
                    {dateFrom && dateTo ? `${dateFrom} → ${dateTo}` : datePreset}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1 text-[11px]">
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
                      className={`px-2 py-0.5 rounded-lg font-semibold transition cursor-pointer border ${
                        isSelected
                          ? 'bg-indigo-700 text-white border-indigo-700 shadow-2xs'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              {/* Custom Date Pickers */}
              <div className="flex items-center gap-1 text-[11px] bg-slate-50 border border-slate-200 rounded-xl px-2 py-1">
                <span className="text-[10px] uppercase font-bold text-slate-400">From:</span>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDatePreset('CUSTOM');
                    setDateFrom(val);
                    setOffset(0);
                    void loadPermits(0, filterStatus, pageSize, searchQuery, val, dateTo, plant);
                    void loadPlantSummary(plant, undefined, val, dateTo);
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
                    setOffset(0);
                    void loadPermits(0, filterStatus, pageSize, searchQuery, dateFrom, val, plant);
                    void loadPlantSummary(plant, undefined, dateFrom, val);
                  }}
                  className="text-slate-700 bg-transparent font-mono outline-hidden cursor-pointer"
                />
              </div>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-[11px] font-semibold text-slate-600">
              {(
                [
                  ['PENDING_CLEARANCE', `Awaiting (${pendingCount})`],
                  ['COMPLETED', `Active Clearance (${completedCount})`],
                  ['ALL', `Active Queue (${queueTotalCount})`]
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleFilterChange(key)}
                  className={`px-2.5 py-1 rounded-lg transition-colors shrink-0 ${
                    filterStatus === key
                      ? 'bg-indigo-600 text-white shadow-2xs font-bold'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 pt-0.5">
              <span className="text-[10px] font-mono uppercase text-slate-400 mr-1">Validity:</span>
              {([
                { id: 'ALL', label: 'All' },
                { id: 'VALID_ONLY', label: 'Hide Expired' },
                { id: 'EXPIRED_ONLY', label: 'Expired Only' }
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setValidityFilter(opt.id)}
                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border transition cursor-pointer ${
                    validityFilter === opt.id
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Permit Queue Card List */}
          <div className="space-y-2.5 max-h-[calc(100vh-270px)] overflow-y-auto pr-1">
            {loadingList ? (
              <div className="p-8 text-center bg-white rounded-2xl border border-slate-200 text-slate-400 text-xs flex flex-col items-center gap-2">
                <span className="material-symbols-outlined animate-spin text-[24px] text-indigo-600">
                  progress_activity
                </span>
                <span>Querying SAP OData V4 permits...</span>
              </div>
            ) : filteredPermits.length === 0 ? (
              <div className="p-8 text-center bg-white rounded-2xl border border-slate-200 text-slate-500 text-xs space-y-1">
                <span className="material-symbols-outlined text-[28px] text-slate-400">filter_alt_off</span>
                <p className="font-bold">No permits found</p>
                <p className="text-[11px] text-slate-400">
                  {filterStatus === 'PENDING_CLEARANCE'
                    ? 'No permits awaiting Area Operator sign-off.'
                    : 'Try clearing the search query or changing filter.'}
                </p>
              </div>
            ) : (
              filteredPermits.map((item) => {
                const isSelected = selectedPermitNo === item.Permit_No;
                const cat = getCategoryInfo(item.PermitType);
                return (
                  <div
                    key={item.Permit_No}
                    onClick={() => {
                      setSelectedPermitNo(item.Permit_No);
                      setMobileView('detail');
                    }}
                    className={`p-3.5 rounded-2xl border text-left cursor-pointer transition-all ${
                      isSelected
                        ? 'bg-indigo-50/70 border-indigo-500 ring-2 ring-indigo-500/20 shadow-xs'
                        : 'bg-white border-slate-200/80 hover:border-slate-300 hover:shadow-2xs'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-xs text-slate-900">
                          {item.Permit_No}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${cat.badgeClass}`}
                        >
                          {cat.code}
                        </span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                          item.Status === 'ACCP'
                            ? 'bg-amber-100 text-amber-800 border-amber-300'
                            : item.Status === 'ACTV'
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                            : item.Status === 'ISSU'
                            ? 'bg-teal-100 text-teal-800 border-teal-300'
                            : item.Status === 'APPR'
                            ? 'bg-sky-100 text-sky-800 border-sky-300'
                            : item.Status === 'REJT' || item.Status === 'CANC'
                            ? 'bg-rose-100 text-rose-800 border-rose-300'
                            : 'bg-slate-100 text-slate-700 border-slate-300'
                        }`}
                      >
                        {item.Status === 'ACCP' ? 'READY: ACCP' : item.Status === 'ACTV' ? 'ACTIVE: ACTV' : item.Status}
                      </span>
                    </div>

                    <p className="text-xs font-semibold text-slate-800 line-clamp-2 leading-relaxed">
                      {item.JobDesc || 'Standard maintenance activity'}
                    </p>

                    <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-400 font-mono">
                      <span>Area: {item.AreaLoc || '—'}</span>
                      <div className="flex items-center gap-1.5">
                        {!['REJT', 'CANC', 'CLSD', 'CLOS'].includes((item.Status || '').trim().toUpperCase()) && (
                          <PermitValidityBadge validity={getPermitValidityState(item, nowMs)} />
                        )}
                        <span>Resp: {item.SupvName || item.PersonResp || '—'}</span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Pagination Controls */}
          {totalCount > 0 && (
            <div className="p-3 bg-white rounded-2xl border border-slate-200/90 shadow-2xs flex flex-col gap-2.5 text-xs">
              <div className="flex items-center justify-between gap-2 flex-wrap text-slate-600 font-mono">
                <span className="text-[11px]">
                  Showing <span className="font-bold text-slate-900">{totalCount === 0 ? 0 : offset + 1}</span>–
                  <span className="font-bold text-slate-900">{Math.min(offset + permits.length, totalCount)}</span> of{' '}
                  <span className="font-bold text-indigo-600">{totalCount}</span>
                </span>

                <div className="flex items-center gap-1.5 text-[11px]">
                  <span className="text-slate-400">Size:</span>
                  <select
                    value={pageSize}
                    disabled={loadingList}
                    onChange={(e) => {
                      const newSize = Number(e.target.value);
                      setPageSize(newSize);
                      setOffset(0);
                      void loadPermits(0, filterStatus, newSize, searchQuery, dateFrom, dateTo, plant);
                    }}
                    className="bg-slate-50 border border-slate-200 rounded-lg px-1.5 py-0.5 text-[11px] font-mono font-bold text-slate-700 focus:outline-none focus:border-indigo-600 cursor-pointer"
                  >
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-100">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={offset === 0 || loadingList}
                    onClick={() => void loadPermits(0, filterStatus, pageSize, searchQuery, dateFrom, dateTo, plant)}
                    title="First Page"
                    className="p-1 bg-white border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-white transition cursor-pointer disabled:cursor-not-allowed"
                  >
                    <span className="material-symbols-outlined text-[15px]">first_page</span>
                  </button>

                  <button
                    type="button"
                    disabled={offset === 0 || loadingList}
                    onClick={() => void loadPermits(Math.max(0, offset - pageSize), filterStatus, pageSize, searchQuery, dateFrom, dateTo, plant)}
                    title="Previous Page"
                    className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-white font-medium transition cursor-pointer disabled:cursor-not-allowed flex items-center gap-0.5"
                  >
                    <span className="material-symbols-outlined text-[14px]">chevron_left</span>
                    <span className="text-[11px]">Prev</span>
                  </button>
                </div>

                <span className="text-[11px] font-mono font-semibold text-slate-600">
                  Page {Math.floor(offset / pageSize) + 1} of {Math.max(1, Math.ceil(totalCount / pageSize))}
                </span>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={offset + pageSize >= totalCount || loadingList || permits.length === 0}
                    onClick={() => void loadPermits(offset + pageSize, filterStatus, pageSize, searchQuery, dateFrom, dateTo, plant)}
                    title="Next Page"
                    className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-white font-medium transition cursor-pointer disabled:cursor-not-allowed flex items-center gap-0.5"
                  >
                    <span className="text-[11px]">Next</span>
                    <span className="material-symbols-outlined text-[14px]">chevron_right</span>
                  </button>

                  <button
                    type="button"
                    disabled={offset + pageSize >= totalCount || loadingList || permits.length === 0}
                    onClick={() => {
                      const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
                      void loadPermits((totalPages - 1) * pageSize, filterStatus, pageSize, searchQuery, dateFrom, dateTo, plant);
                    }}
                    title="Last Page"
                    className="p-1 bg-white border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-white transition cursor-pointer disabled:cursor-not-allowed"
                  >
                    <span className="material-symbols-outlined text-[15px]">last_page</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Right Column: Permit Detail & Area Operator Action Panel */}
        <section
          className={`lg:col-span-8 xl:col-span-9 2xl:col-span-9 space-y-5 ${
            mobileView === 'queue' ? 'hidden lg:block' : 'block'
          }`}
        >
          {/* Mobile Back to Queue Toggle */}
          <div className="lg:hidden flex items-center justify-between pb-2 border-b border-slate-200">
            <button
              type="button"
              onClick={() => setMobileView('queue')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
            >
              <span className="material-symbols-outlined text-[16px]">arrow_back</span>
              <span>Back to Queue</span>
            </button>
            <span className="font-mono text-xs font-bold text-slate-700">{selectedPermitNo}</span>
          </div>

          {!selectedPermit ? (
            <div className="p-16 text-center bg-white rounded-3xl border border-slate-200 text-slate-400 space-y-3">
              <span className="material-symbols-outlined text-[54px] text-slate-300">engineering</span>
              <p className="font-bold text-base text-slate-700">Select a permit from the queue</p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Choose a permit on the left to verify local plant boundaries, review SIMOPS, and execute Area Operator clearance.
              </p>
            </div>
          ) : (
            <>
              {/* Optional Degraded Sync Warning Banner */}
              {detailSyncWarning && (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex items-center justify-between gap-3 text-xs text-amber-900">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-amber-600 text-[18px]">cloud_off</span>
                    <span>{detailSyncWarning}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadPermitDetail(selectedPermit.Permit_No, permits, true)}
                    className="px-3 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold font-mono text-[11px] transition shrink-0"
                  >
                    Retry Live Load
                  </button>
                </div>
              )}

              {/* Dossier Header Card */}
              <div className="bg-white p-5 sm:p-6 rounded-3xl border border-slate-200/90 shadow-2xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono font-black text-2xl text-indigo-900">
                      {selectedPermit.Permit_No}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(selectedPermit.Permit_No)}
                      className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition"
                      title="Copy Permit Number"
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        {copiedPermit === selectedPermit.Permit_No ? 'check' : 'content_copy'}
                      </span>
                    </button>
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-mono font-bold border ${categoryInfo.badgeClass}`}
                    >
                      {categoryInfo.label} ({categoryInfo.code})
                    </span>
                    {loadingDetail && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[11px] font-mono">
                        <span className="material-symbols-outlined text-[14px] animate-spin">sync</span>
                        <span>Syncing live SAP details...</span>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-mono font-bold border ${
                        selectedPermit.Status === 'ACCP'
                          ? 'bg-amber-50 text-amber-800 border-amber-300'
                          : selectedPermit.Status === 'ACTV'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          : selectedPermit.Status === 'ISSU'
                          ? 'bg-teal-50 text-teal-800 border-teal-300'
                          : selectedPermit.Status === 'APPR'
                          ? 'bg-sky-50 text-sky-800 border-sky-300'
                          : selectedPermit.Status === 'REJT' || selectedPermit.Status === 'CANC'
                          ? 'bg-rose-50 text-rose-800 border-rose-300'
                          : 'bg-slate-50 text-slate-700 border-slate-300'
                      }`}
                    >
                      Status: {selectedPermit.Status}
                    </span>
                  </div>
                </div>

                {/* Job Description Banner */}
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">
                    Job Description &amp; Technical Scope:
                  </span>
                  <p className="text-sm font-semibold text-slate-900 leading-relaxed">
                    {selectedPermit.JobDesc || 'No job description provided'}
                  </p>
                </div>

                {/* Metadata Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                    <span className="text-[10px] font-mono text-slate-400 block">Plant / Area:</span>
                    <span className="font-bold text-slate-800">{selectedPermit.Werks} / {selectedPermit.AreaLoc || '—'}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                    <span className="text-[10px] font-mono text-slate-400 block">Supervisor:</span>
                    <span className="font-bold text-slate-800">{selectedPermit.SupvName || selectedPermit.PersonResp || '—'}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                    <span className="text-[10px] font-mono text-slate-400 block">Shift / Band:</span>
                    <span className="font-bold text-slate-800">{selectedPermit.Shift || 'GENERAL'} ({permitTimeBand.shortLabel})</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                    <span className="text-[10px] font-mono text-slate-400 block">Validity Window:</span>
                    <span className="font-bold text-slate-800 font-mono text-[11px]">
                      {selectedPermit.ValidFromD || '—'} → {selectedPermit.ValidToD || '—'}
                    </span>
                  </div>
                </div>

                {/* Dossier Tabs Navigation */}
                <div className="flex items-center gap-1.5 border-b border-slate-100 pt-2 text-xs font-semibold overflow-x-auto">
                  {(
                    [
                      ['clearance', 'Area Operator Clearance', 'verified'],
                      ['overview', 'Scope & Crew', 'group'],
                      ['hazards', 'Hazards & Risk', 'warning'],
                      ['isolation', 'Isolation & LOTO', 'lock'],
                      ['gas', 'Gas Tests', 'science'],
                      ['approvals', 'Approval Chain', 'history_edu']
                    ] as const
                  ).map(([tabKey, tabLabel, tabIcon]) => (
                    <button
                      key={tabKey}
                      type="button"
                      onClick={() => setDossierTab(tabKey)}
                      className={`px-3.5 py-2.5 border-b-2 flex items-center gap-1.5 transition-colors shrink-0 ${
                        dossierTab === tabKey
                          ? 'border-indigo-600 text-indigo-800 font-bold'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[16px]">{tabIcon}</span>
                      <span>{tabLabel}</span>
                    </button>
                  ))}
                </div>

                {/* Tab 1: Area Operator Clearance (Primary Action Panel) */}
                {dossierTab === 'clearance' && (
                  <div className="space-y-4 pt-1">
                    {/* Status Alert Banner */}
                    <div
                      className={`p-4 rounded-2xl border flex items-center justify-between gap-3 ${
                        isPermitRejected
                          ? 'bg-rose-50 border-rose-200 text-rose-900'
                          : isPermitActive
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : isReadyForClearance
                          ? 'bg-indigo-50 border-indigo-200 text-indigo-950'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <span className="material-symbols-outlined text-[24px]">
                          {isPermitRejected ? 'cancel' : isPermitActive ? 'task_alt' : 'engineering'}
                        </span>
                        <div>
                          <p className="font-bold text-xs uppercase tracking-wide">
                            {isPermitRejected
                              ? 'Permit Status: Rejected'
                              : isPermitActive
                              ? 'Permit Status: Active (ACTV) in Field'
                              : isReadyForClearance
                              ? `Permit Status: ${selectedPermit.Status} — Ready for Area Operator Sign-off`
                              : `Permit Status: ${selectedPermit.Status} — Awaiting Prior Steps`}
                          </p>
                          <p className="text-[11px] opacity-80">
                            {isPermitActive
                              ? 'Area operator clearance completed. Permit is ACTIVE (ACTV) in field for maintenance work.'
                              : isPermitRejected
                              ? 'Permit has been rejected. Work must not proceed.'
                              : isReadyForClearance
                              ? 'Permit accepted under Section K (ACCP). Verify local boundaries, isolation, and execute .completeAreaOperator to activate (ACTV).'
                              : 'Permit requires Section K Acceptor sign-off (ACCP) before Area Operator can grant field clearance.'}
                          </p>
                        </div>
                      </div>

                      <span className="px-3 py-1 rounded-full text-xs font-mono font-bold bg-white/80 border border-current">
                        SAP: {selectedPermit.Status}
                      </span>
                    </div>

                    {/* Area Operator Statement */}
                    <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 text-indigo-950 space-y-2">
                      <div className="flex items-center gap-2 font-bold text-xs text-indigo-900">
                        <span className="material-symbols-outlined text-[18px] text-indigo-700">security</span>
                        <span>Area Operator Pre-Operational Field Undertaking</span>
                      </div>
                      <p className="text-xs leading-relaxed text-indigo-900/90 italic font-medium">
                        &ldquo;I have inspected the physical area and surrounding process boundaries. The equipment is isolated, lines depressurized/drained as required, and adjacent live plant units are alerted. Safe to proceed with maintenance under Area Operator clearance.&rdquo;
                      </p>
                    </div>

                    {/* Interactive Area Operator Safeguards Checklist */}
                    <div className="space-y-2">
                      <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block">
                        Area Operator Site Verification Checklist:
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                        <label
                          className={`p-3 rounded-xl border flex items-center gap-2.5 cursor-pointer transition ${
                            checkAreaClear
                              ? 'bg-indigo-50/50 border-indigo-300 text-indigo-950 font-medium'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checkAreaClear}
                            onChange={(e) => setCheckAreaClear(e.target.checked)}
                            className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                          />
                          <span>1. Physical equipment and surrounding work area verified clear</span>
                        </label>

                        <label
                          className={`p-3 rounded-xl border flex items-center gap-2.5 cursor-pointer transition ${
                            checkSimopsEvaluated
                              ? 'bg-indigo-50/50 border-indigo-300 text-indigo-950 font-medium'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checkSimopsEvaluated}
                            onChange={(e) => setCheckSimopsEvaluated(e.target.checked)}
                            className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                          />
                          <span>2. SIMOPS evaluated; no conflicting adjacent operations</span>
                        </label>

                        <label
                          className={`p-3 rounded-xl border flex items-center gap-2.5 cursor-pointer transition ${
                            checkProcessDepressurized
                              ? 'bg-indigo-50/50 border-indigo-300 text-indigo-950 font-medium'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checkProcessDepressurized}
                            onChange={(e) => setCheckProcessDepressurized(e.target.checked)}
                            className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                          />
                          <span>3. Process lines depressurized, drained &amp; zero-energy confirmed</span>
                        </label>

                        <label
                          className={`p-3 rounded-xl border flex items-center gap-2.5 cursor-pointer transition ${
                            checkEmergencyRoutes
                              ? 'bg-indigo-50/50 border-indigo-300 text-indigo-950 font-medium'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checkEmergencyRoutes}
                            onChange={(e) => setCheckEmergencyRoutes(e.target.checked)}
                            className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                          />
                          <span>4. Emergency response routes, safety showers &amp; exits unobstructed</span>
                        </label>
                      </div>
                    </div>

                    {/* Safety & Prerequisite Readiness Panel */}
                    {areaClearanceReadiness && (
                      <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                            <span className="material-symbols-outlined text-[18px] text-indigo-700">fact_check</span>
                            <span>Area Safe Clearance Readiness</span>
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                              areaClearanceReadiness.canClear
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                : 'bg-amber-50 text-amber-800 border-amber-300'
                            }`}
                          >
                            {areaClearanceReadiness.canClear ? 'READY FOR CLEARANCE' : 'ACTION / CLEARANCE REQUIRED'}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                          {areaClearanceReadiness.items.map((item) => {
                            const isReady =
                              item.status === 'READY' ||
                              item.status === 'NOT_APPLICABLE' ||
                              item.status === 'COMPLETED';
                            const isFailed = item.status === 'FAILED';
                            const isUnauth = item.status === 'UNAUTHORIZED';

                            return (
                              <div
                                key={item.id}
                                className={`p-2.5 rounded-xl border flex items-start gap-2 ${
                                  isReady
                                    ? 'bg-emerald-50/40 border-emerald-200/80 text-emerald-950'
                                    : isFailed
                                    ? 'bg-rose-50/60 border-rose-200 text-rose-950'
                                    : isUnauth
                                    ? 'bg-purple-50/60 border-purple-200 text-purple-950'
                                    : 'bg-amber-50/60 border-amber-200 text-amber-950'
                                }`}
                              >
                                <span
                                  className={`material-symbols-outlined text-[17px] mt-0.5 shrink-0 ${
                                    isReady
                                      ? 'text-emerald-600'
                                      : isFailed
                                      ? 'text-rose-600'
                                      : isUnauth
                                      ? 'text-purple-600'
                                      : 'text-amber-600'
                                  }`}
                                >
                                  {isReady ? 'check_circle' : isFailed ? 'cancel' : isUnauth ? 'shield_lock' : 'pending'}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="font-bold text-[11px] flex items-center justify-between">
                                    <span>{item.label}</span>
                                    <span className="font-mono text-[9px] uppercase px-1 rounded bg-white/70 border border-current/20">
                                      {item.status}
                                    </span>
                                  </div>
                                  <p className="text-[10px] leading-relaxed opacity-90 mt-0.5">{item.message}</p>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Role Guidance Notice when user lacks Area Operator role */}
                    {/* Role Guidance Notice when user lacks area operator role in SAP /UserRole */}
                    {!hasAreaOperatorAuthorization && (
                      <div className="p-4 rounded-2xl bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-300 text-amber-950 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="material-symbols-outlined text-amber-700 text-[20px]">shield_lock</span>
                            <span className="font-bold text-xs uppercase tracking-wide">
                              Viewing in Read-Only Inspection Mode
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void refreshRoles()}
                            disabled={isLoadingRoles}
                            className="text-[11px] font-bold text-amber-900 bg-amber-200/60 hover:bg-amber-200 px-2 py-0.5 rounded-lg border border-amber-300 flex items-center gap-1 transition cursor-pointer"
                            title="Re-verify authorizations in SAP /UserRole"
                          >
                            <span className={`material-symbols-outlined text-[14px] ${isLoadingRoles ? 'animate-spin' : ''}`}>sync</span>
                            <span>{isLoadingRoles ? 'Checking...' : 'Check /UserRole'}</span>
                          </button>
                        </div>
                        <p className="text-xs text-amber-900 leading-relaxed">
                          Your current SAP account (<strong>{user?.id || 'Unknown'}</strong>) active roles in <code className="font-bold text-amber-950 bg-white/90 px-1 py-0.5 rounded border border-amber-200">SAP /UserRole</code>:{' '}
                          <code className="font-mono bg-white/80 px-1 py-0.5 rounded border border-amber-200 font-bold">
                            {userDisplayRoles.join(', ') || 'No PTW Roles Assigned'}
                          </code>
                          .
                        </p>
                        <p className="text-[11px] text-amber-800 leading-relaxed">
                          Area Operator Clearance requires <strong>PTW_AREA_OPP</strong> / <strong>PTW_AOPR</strong> / <strong>PTW_AREA_OWNER</strong> or{' '}
                          <strong>PTW_ADMIN</strong> authorization in the SAP <code>/UserRole</code> table. You can inspect all permit documentation, boundary isolations and checklists,
                          but field clearance submission is restricted.
                        </p>
                      </div>
                    )}

                    {/* Approvals Pending Block Alert */}
                    {selectedPermit.Status === 'CRTD' && (
                      <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 space-y-1.5">
                        <div className="flex items-center gap-2">
                          <span className="material-symbols-outlined text-amber-700 text-[20px]">hourglass_top</span>
                          <span className="font-bold text-xs uppercase tracking-wide">
                            Awaiting Managerial Approvals (Status: CRTD)
                          </span>
                        </div>
                        <p className="text-xs text-amber-900 leading-relaxed">
                          This permit is currently under technical and safety review by authorized Approvers. Under GFL PTW procedures,{' '}
                          <strong>Area Operator clearance can only be granted after Approver sign-off (Status: APPR) and Section K Acceptor handover (Status: ACCP)</strong>.
                        </p>
                        <div className="flex items-center gap-2 pt-0.5 text-[11px] font-mono text-amber-800">
                          <span className="material-symbols-outlined text-[15px]">info</span>
                          <span>Track approval progress in the Approvals tab above.</span>
                        </div>
                      </div>
                    )}

                    {/* Field Acceptance Pending Alert */}
                    {selectedPermit.Status === 'APPR' && (
                      <div className="p-4 rounded-2xl bg-sky-50 border border-sky-300 text-sky-950 space-y-1.5">
                        <div className="flex items-center gap-2">
                          <span className="material-symbols-outlined text-sky-700 text-[20px]">pending_actions</span>
                          <span className="font-bold text-xs uppercase tracking-wide">
                            Awaiting Section K Field Acceptance (Status: APPR)
                          </span>
                        </div>
                        <p className="text-xs text-sky-900 leading-relaxed">
                          Technical approvals are complete. The Site Supervisor / Permit Acceptor must execute{' '}
                          <strong>Section K Field Acceptance (Status: ACCP)</strong> before Area Operator can grant pre-operational clearance.
                        </p>
                      </div>
                    )}

                    {/* Execution Action Box */}
                    {isPermitRejected ? (
                      <div className="p-6 rounded-2xl bg-rose-50 border border-rose-200 text-center space-y-2">
                        <span className="material-symbols-outlined text-[36px] text-rose-600">cancel</span>
                        <h4 className="font-bold text-rose-950 text-sm">Permit Rejected</h4>
                        <p className="text-xs text-rose-700 max-w-md mx-auto">
                          This permit has been rejected in SAP. Area operator clearance cannot be granted.
                        </p>
                      </div>
                    ) : isPermitActive ? (
                      <div className="p-6 rounded-2xl bg-emerald-50 border border-emerald-200 text-center space-y-2">
                        <span className="material-symbols-outlined text-[36px] text-emerald-600">task_alt</span>
                        <h4 className="font-bold text-emerald-950 text-sm">
                          Permit Active (ACTV) — Area Clearance Completed
                        </h4>
                        <p className="text-xs text-emerald-700 max-w-md mx-auto">
                          This permit has been verified on-field by the Area Operator and is Active (ACTV) in SAP. Maintenance work is authorized to proceed on site.
                        </p>
                      </div>
                    ) : (
                      <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-700">
                            Area Operator Remarks (SAP Payload: <code className="font-mono text-indigo-700">Comments</code>):
                          </span>
                          <span className="text-[11px] text-slate-400">Click preset chip to autofill</span>
                        </div>

                        {/* Preset Remarks Chips */}
                        <div className="flex flex-wrap gap-1.5">
                          {PRESET_OPERATOR_COMMENTS.map((chip, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setOperatorComments(chip)}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white hover:bg-slate-200 border border-slate-200 text-slate-700 transition active:scale-95 text-left"
                            >
                              {chip.slice(0, 48)}...
                            </button>
                          ))}
                        </div>

                        <textarea
                          rows={3}
                          value={operatorComments}
                          onChange={(e) => setOperatorComments(e.target.value)}
                          placeholder="Provide Area Operator verification remarks, process boundary notes, or equipment release status..."
                          className="w-full p-3 rounded-xl border border-slate-200 focus:border-indigo-600 focus:outline-none text-xs font-medium bg-white"
                        />

                        {/* Checklist Incomplete Helper Notice */}
                        {!isChecklistComplete && (
                          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2">
                            <span className="material-symbols-outlined text-amber-600 text-[18px]">rule</span>
                            <span>
                              <strong>Action Required:</strong> Check all 4 mandatory site verification items above to enable clearance ({checkedCount}/4 verified).
                            </span>
                          </div>
                        )}

                        <PermitValidityBanner validity={selectedValidity} blockedActionLabel="Area Clearance & Activation" />

                        {/* Dual Action Execution Grid */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                          <button
                            type="button"
                            disabled={
                              submitting ||
                              selectedValidity.isExpired ||
                              !isReadyForClearance ||
                              !isChecklistComplete ||
                              !hasAreaOperatorAuthorization ||
                              !isSelectedInScope ||
                              Boolean(areaClearanceReadiness && !areaClearanceReadiness.isGasSafe)
                            }
                            onClick={handleCompleteAreaOperator}
                            className="py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-md shadow-indigo-600/20 transition active:scale-[0.99] disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                            title={
                              selectedValidity.isExpired
                                ? `Permit validity ended (${selectedValidity.validToLabel}). Field activation is locked.`
                                : !isReadyForClearance
                                ? `Permit is in status ${selectedPermit.Status}. Section K Field Acceptance (ACCP) must be completed before clearance.`
                                : !hasAreaOperatorAuthorization
                                ? `Area Operator role required. Current roles: ${userRoles.join(', ') || 'None'}`
                                : !isChecklistComplete
                                ? `All 4 site verification checkboxes must be checked (${checkedCount}/4 confirmed)`
                                : 'Accept / Complete Area Clearance (.completeAreaOperator)'
                            }
                          >
                            {submitting ? (
                              <>
                                <span className="material-symbols-outlined text-[16px] animate-spin">progress_activity</span>
                                <span>Submitting to SAP...</span>
                              </>
                            ) : selectedValidity.isExpired ? (
                              <>
                                <span className="material-symbols-outlined text-[18px]">event_busy</span>
                                <span>Validity Ended (Locked)</span>
                              </>
                            ) : !isReadyForClearance ? (
                              <>
                                <span className="material-symbols-outlined text-[18px]">hourglass_top</span>
                                <span>Awaiting Prior Steps ({selectedPermit.Status})</span>
                              </>
                            ) : !hasAreaOperatorAuthorization ? (
                              <>
                                <span className="material-symbols-outlined text-[18px]">lock</span>
                                <span>Area Operator Role Required</span>
                              </>
                            ) : !isChecklistComplete ? (
                              <>
                                <span className="material-symbols-outlined text-[18px]">rule</span>
                                <span>Checklist Incomplete ({checkedCount}/4)</span>
                              </>
                            ) : (
                              <>
                                <span className="material-symbols-outlined text-[18px]">verified</span>
                                <span>Accept / Complete (.completeAreaOperator)</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={
                              submitting ||
                              selectedValidity.isExpired ||
                              !hasAreaOperatorAuthorization ||
                              !isSelectedInScope
                            }
                            onClick={() => setShowRejectModal(true)}
                            className="py-3 px-4 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-bold text-xs transition active:scale-[0.99] disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                            title={
                              selectedValidity.isExpired
                                ? `Permit validity ended (${selectedValidity.validToLabel}). Rejection is locked.`
                                : !hasAreaOperatorAuthorization
                                ? 'Area Operator authorization required to reject permits'
                                : 'Reject Permit (.rejectAreaOperator)'
                            }
                          >
                            <span className="material-symbols-outlined text-[18px]">cancel</span>
                            <span>Reject Permit (.rejectAreaOperator)</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Tab 2: Scope & Crew */}
                {dossierTab === 'overview' && (
                  <div className="space-y-4 pt-1 text-xs">
                    <div className="space-y-2">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        Authorized Crew Roster ({selectedPermit._Worker?.length || 0} Workers):
                      </span>
                      {!selectedPermit._Worker || selectedPermit._Worker.length === 0 ? (
                        <p className="p-6 bg-slate-50 rounded-2xl text-slate-400 text-center border border-slate-200/80">
                          No workers registered in crew roster.
                        </p>
                      ) : (
                        <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-mono text-[10px]">
                              <tr>
                                <th className="p-2.5">Worker Name</th>
                                <th className="p-2.5">Emp ID</th>
                                <th className="p-2.5">Category</th>
                                <th className="p-2.5">Agency / Contractor</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {selectedPermit._Worker.map((w, idx) => (
                                <tr key={idx} className="hover:bg-slate-50 font-medium">
                                  <td className="p-2.5 font-bold text-slate-900">{w.WorkerName}</td>
                                  <td className="p-2.5 font-mono text-slate-600">{w.EmpId || '—'}</td>
                                  <td className="p-2.5">
                                    <span
                                      className={`px-2 py-0.5 rounded-full font-mono text-[9px] ${
                                        w.WorkerTypeCode === 'EMP'
                                          ? 'bg-blue-100 text-blue-800'
                                          : 'bg-slate-100 text-slate-700'
                                      }`}
                                    >
                                      {w.WorkerTypeCode === 'EMP' ? 'Company' : 'Contractor'}
                                    </span>
                                  </td>
                                  <td className="p-2.5 text-slate-600">{w.ContractorName || '—'}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Tab 3: Hazards & Risk */}
                {dossierTab === 'hazards' && (
                  <div className="space-y-4 pt-1 text-xs">
                    {riskInfo && (
                      <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-between">
                        <div>
                          <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider block">
                            5×5 Risk Assessment Score
                          </span>
                          <span className="text-xl font-black font-mono text-amber-950">
                            Score: {riskInfo.score} · {riskInfo.level}
                          </span>
                        </div>
                        <span className="px-3 py-1 rounded-full text-xs font-mono font-bold bg-white text-amber-900 border border-amber-300">
                          Severity {riskInfo.s} × Likelihood {riskInfo.l}
                        </span>
                      </div>
                    )}

                    <div className="space-y-2">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        Identified Hazards &amp; Safeguards:
                      </span>
                      {!selectedPermit._HazardControl || selectedPermit._HazardControl.length === 0 ? (
                        <p className="p-6 bg-slate-50 rounded-2xl text-slate-400 text-center border border-slate-200/80">
                          No hazard controls specified in dossier.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                          {selectedPermit._HazardControl.map((h, idx) => (
                            <div key={idx} className="p-3 bg-slate-50 rounded-xl border border-slate-200/80 space-y-1">
                              <span className="font-bold text-slate-800 block">{h.HazardDesc || h.HazardCode}</span>
                              <p className="text-[11px] text-slate-600">{h.ControlDesc || 'Required safety control'}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Tab 4: Isolation & LOTO */}
                {dossierTab === 'isolation' && (
                  <div className="space-y-4 pt-1 text-xs">
                    {(() => {
                      const isoCerts = resolveLinkedIsolations(selectedPermit);
                      if (isoCerts.length === 0) {
                        return (
                          <div className="p-8 text-center bg-slate-50 rounded-2xl border border-slate-200/80 text-slate-400 space-y-1">
                            <span className="material-symbols-outlined text-[32px] text-slate-300">lock_open</span>
                            <p className="font-bold text-slate-600">No physical isolation points registered</p>
                            <p className="text-[11px]">This permit may not require positive lockout/tagout.</p>
                          </div>
                        );
                      }
                      return (
                        <div className="space-y-2.5">
                          {isoCerts.map((iso, idx) => (
                            <div key={iso.IsolationNo || idx} className="p-3.5 bg-slate-50 rounded-xl border border-slate-200/80 space-y-2.5">
                              <div className="flex items-center justify-between">
                                <div>
                                  <span className="font-bold text-slate-900 block">Certificate: {iso.IsolationNo}</span>
                                  <span className="text-[11px] text-slate-500 font-mono">
                                    Requested By: {iso.RequestedBy || '—'} · Points: {iso._Item?.length || 0}
                                  </span>
                                </div>
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-white border border-slate-300">
                                  {iso.Status || 'CRTD'}
                                </span>
                              </div>
                              <CertificateActions
                                certificate={iso}
                                user={user}
                                onUpdated={() => {
                                  void loadPermitDetail(selectedPermit.Permit_No, permits, true);
                                  void loadPlantSummary(plant, undefined, dateFrom, dateTo, true);
                                }}
                              />
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Tab 5: Gas Tests */}
                {dossierTab === 'gas' && (
                  <div className="space-y-4 pt-1 text-xs">
                    {!selectedPermit._GasTest || selectedPermit._GasTest.length === 0 ? (
                      <div className="p-8 text-center bg-slate-50 rounded-2xl border border-slate-200/80 text-slate-400 space-y-1">
                        <span className="material-symbols-outlined text-[32px] text-slate-300">science</span>
                        <p className="font-bold text-slate-600">No atmospheric gas test records</p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {selectedPermit._GasTest.map((g, idx) => (
                          <div key={idx} className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-2">
                            <div className="flex items-center justify-between text-[11px] font-mono">
                              <span className="font-bold text-slate-700">Test #{g.TestSeq || idx + 1}</span>
                              <span className="text-slate-500">{g.TestDate} {g.TestTime}</span>
                            </div>
                            <div className="grid grid-cols-4 gap-2 text-center text-[11px]">
                              <div className="p-2 rounded-xl bg-white border border-slate-200">
                                <span className="text-[9px] text-slate-400 block">O2 (19.5-23.5%)</span>
                                <span className="font-bold text-slate-900">{g.O2Pct}%</span>
                              </div>
                              <div className="p-2 rounded-xl bg-white border border-slate-200">
                                <span className="text-[9px] text-slate-400 block">LEL (&lt;5%)</span>
                                <span className="font-bold text-slate-900">{g.LelPct}%</span>
                              </div>
                              <div className="p-2 rounded-xl bg-white border border-slate-200">
                                <span className="text-[9px] text-slate-400 block">CO2 (&lt;5000ppm)</span>
                                <span className="font-bold text-slate-900">{g.CoVal} ppm</span>
                              </div>
                              <div className="p-2 rounded-xl bg-white border border-slate-200">
                                <span className="text-[9px] text-slate-400 block">H2S (&lt;10ppm)</span>
                                <span className="font-bold text-slate-900">{g.H2sVal} ppm</span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Tab 6: Approvals */}
                {dossierTab === 'approvals' && (
                  <div className="space-y-4 pt-1 text-xs">
                    {!selectedPermit._Approval || selectedPermit._Approval.length === 0 ? (
                      <div className="p-8 text-center bg-slate-50 rounded-2xl border border-slate-200/80 text-slate-400 space-y-1">
                        <span className="material-symbols-outlined text-[32px] text-slate-300">history_edu</span>
                        <p className="font-bold text-slate-600">No approval history available</p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {[...selectedPermit._Approval].sort((a, b) => {
                          const timeA = `${(a.ActionDate || '').trim().slice(0, 10)} ${(a.ActionTime || '').trim()}`.trim();
                          const timeB = `${(b.ActionDate || '').trim().slice(0, 10)} ${(b.ActionTime || '').trim()}`.trim();
                          if (timeA && timeB && timeA !== timeB) return timeB.localeCompare(timeA);
                          if (timeA && !timeB) return -1;
                          if (!timeA && timeB) return 1;
                          return (Number(b.CycleNo) || 1) - (Number(a.CycleNo) || 1);
                        }).map((app, idx) => {
                          const norm = (app.Action || '').toUpperCase().trim();
                          const actionLabel = norm === 'AP' || norm === 'APPROVED' ? 'APPROVED' : norm === 'RJ' || norm === 'REJECTED' ? 'REJECTED' : norm === 'VR' || norm === 'VERIFIED' ? 'VERIFIED' : norm === 'CL' || norm === 'CLOSED' || norm === 'CLSD' ? 'CLOSED' : app.Action || 'SIGNED';
                          return (
                            <div key={idx} className="p-3.5 bg-slate-50 rounded-xl border border-slate-200/80 flex items-center justify-between">
                              <div>
                                <span className="font-bold text-slate-900 block">{app.RoleId || app.Stage}</span>
                                <span className="text-[11px] text-slate-500 font-mono">Signatory: {app.SignedBy || '—'}</span>
                              </div>
                              <div className="text-right">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${norm === 'CL' || norm === 'CLOSED' || norm === 'CLSD' ? 'bg-teal-50 text-teal-800 border-teal-300' : 'bg-white border-slate-300'}`}>
                                  {actionLabel}
                                </span>
                                <span className="block text-[10px] text-slate-400 font-mono mt-0.5">{app.ActionDate ? `${app.ActionDate} ${app.ActionTime || ''}`.trim() : '—'}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </main>

      {/* Rejection Modal for Area Operator */}
      {showRejectModal && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 top-0 left-0 right-0 bottom-0 z-[100] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-md animate-in fade-in duration-150 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRejectModal(false);
          }}
        >
          <div
            className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-xl border border-slate-200 space-y-4 my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center">
                  <span className="material-symbols-outlined text-[24px]">gavel</span>
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-slate-900">
                    Reject Permit {selectedPermitNo}
                  </h3>
                  <p className="text-xs text-slate-500">
                    SAP RAP Action: <code className="font-mono text-rose-700">.rejectAreaOperator</code>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowRejectModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Area Safety Concerns:
                </label>
                <div className="space-y-1.5">
                  {PRESET_REJECT_REASONS.map((r) => (
                    <label
                      key={r}
                      className={`p-2.5 rounded-xl border flex items-center gap-2 cursor-pointer transition ${
                        rejectReason === r
                          ? 'bg-rose-50 border-rose-300 text-rose-950 font-bold'
                          : 'bg-slate-50/60 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <input
                        type="radio"
                        name="areaOperatorRejectionReason"
                        checked={rejectReason === r}
                        onChange={() => {
                          setRejectReason(r);
                          setRejectCustomComments(r);
                        }}
                        className="text-rose-600 focus:ring-rose-500"
                      />
                      <span>{r}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Detailed Reason (Payload: <code className="font-mono text-rose-700">Reason</code>):
                </label>
                <textarea
                  rows={3}
                  value={rejectCustomComments}
                  onChange={(e) => setRejectCustomComments(e.target.value)}
                  placeholder="Explain why Area Operator clearance cannot be granted..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 focus:border-rose-600 focus:outline-none text-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowRejectModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-bold text-xs text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submitting || !rejectCustomComments.trim()}
                  onClick={handleRejectAreaOperator}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-xs transition disabled:opacity-50 flex items-center gap-1.5"
                >
                  {submitting ? (
                    <>
                      <span className="material-symbols-outlined text-[16px] animate-spin">progress_activity</span>
                      <span>Rejecting in SAP...</span>
                    </>
                  ) : (
                    <>
                      <span className="material-symbols-outlined text-[16px]">cancel</span>
                      <span>Confirm Operator Rejection</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default PermitAreaOperatorWorkspace;
