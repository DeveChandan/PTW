import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { SapUser } from '../../core/auth/sapAuthContext';
import type { ChkRecord, PermitDeepInsertResponse, PermitInfoRecord, WorkerRecord } from '../../core/types/ptw.types';
import { sitePermitApi, type PlantPermitSummary } from '../../core/api/modules/sitePermit.api';
import { permitApproverApi } from '../../core/api/modules/permitApprover.api';
import { checklistApi, toSapChecklistPermitType } from '../../core/api/modules/checklist.api';
import type { ChecklistAnswer, ChecklistAnswerType, SapChecklistItem } from '../../core/types/checklist.types';
import { PERMIT_CATEGORIES, getPermitValidityState } from '../../core/ptw/siteProcedure';
import {
  PermitValidityBadge,
  PermitValidityBanner,
  useLiveNowMs,
  matchesValidityFilter,
  type ValidityQueueFilter
} from '../../shared/components/PermitValidityBadge';
import { PermitChecklistModal } from '../permits/PermitChecklistModal';
import { PermitTypeIcon } from '../../shared/components/PermitTypeIcon';
import { buildPlantOptions, getDefaultPlantFilter } from '../../core/ptw/plants';
import { toast } from '../../shared/context/ToastContext';
import { getMaxHazardRisk } from '../permits/RiskMatrix5x5Section';
import { getTimeBand } from '../../core/ptw/approvalMatrix';
import { useUserPtwRoles } from '../../shared/hooks/useUserPtwRoles';
import {
  CREW_LEDGER_ROW_COUNT,
  buildCrewLedgerSlots,
  extractWorkersFromSlots,
  parsePastedCrewLines,
  type CrewLedgerSlot
} from '../permits/crewLedgerUtils';
import { sanitizePhoneNumber, validatePhoneNumber } from '../../core/utils/phoneValidation';
import {
  resolveWorkspaceScope,
  getScopedWorkCentersForPlant,
  isPermitInUserScope,
  filterPlantOptionsForScope
} from '../../core/auth/ptwAccess';

interface PermitAcceptorWorkspaceProps {
  user: SapUser | null;
  onBack: () => void;
  initialPermitNo?: string;
}

type FilterStatus = 'PENDING_ACCEPTANCE' | 'ALL' | 'ACCEPTED' | 'REJECTED';
type DatePreset = 'THIS_MONTH' | 'LAST_WEEK' | 'TODAY' | 'LAST_30_DAYS' | 'ALL' | 'CUSTOM';
type DossierTab = 'clearance' | 'overview' | 'hazards' | 'gas' | 'approvals';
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

const PRESET_ACCEPT_COMMENTS = [
  'I have read the precautions and safety measures mentioned herein and agree to abide by the same. The safeguards have been implemented. Toolbox talk given to persons working/impacted.',
  'Site precautions verified on field. Toolbox talk conducted with contractor crew. Mandatory PPE inspected.',
  'Physical isolation verified at equipment. Atmosphere checked and work safeguards confirmed.',
  'Toolbox safety briefing completed with executing crew. Authorized to proceed under Section K.'
];

const PRESET_REJECT_REASONS = [
  'Toolbox talk could not be conducted / contractor crew not assembled',
  'Discrepancy between permit scope and actual site work conditions',
  'Physical safeguards or mandatory PPE items not available on site',
  'Positive isolation points / LOTO tags not verified at equipment boundary',
  'Gas test results or local ventilation inadequate for safe execution',
  'SIMOPS conflict with adjacent maintenance activity or adverse weather'
];

export const PermitAcceptorWorkspace: React.FC<PermitAcceptorWorkspaceProps> = ({
  user,
  onBack,
  initialPermitNo
}) => {
  const [plant, setPlant] = useState<string>(getDefaultPlantFilter(user?.plant));
  const [searchQuery, setSearchQuery] = useState<string>(initialPermitNo || '');
  const [filterStatus, setFilterStatus] = useState<FilterStatus>('PENDING_ACCEPTANCE');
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

  // Acceptor Action Form State
  const [acceptComments, setAcceptComments] = useState<string>(PRESET_ACCEPT_COMMENTS[0]);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [copiedPermit, setCopiedPermit] = useState<string | null>(null);

  // Section K Verification Checkboxes
  const [checkSafetyControls, setCheckSafetyControls] = useState<boolean>(true);
  const [checkTbtCompleted, setCheckTbtCompleted] = useState<boolean>(true);
  const [checkPpeVerified, setCheckPpeVerified] = useState<boolean>(true);
  const [checkCrewRoster, setCheckCrewRoster] = useState<boolean>(true);

  // Permit-Type Checklist (_CHK) & Crew Ledger (_Worker) State
  const [chkQuestions, setChkQuestions] = useState<Array<SapChecklistItem & { _sapType: string }>>([]);
  const [loadingChkQuestions, setLoadingChkQuestions] = useState<boolean>(false);
  const [chkDraft, setChkDraft] = useState<Record<string, { answer: string; remarks: string }>>({});
  const [savingChk, setSavingChk] = useState<boolean>(false);
  const [activeChecklistSapType, setActiveChecklistSapType] = useState<string>('');
  const [isChecklistModalOpen, setIsChecklistModalOpen] = useState<boolean>(false);

  const [crewSlots, setCrewSlots] = useState<CrewLedgerSlot[]>(() => buildCrewLedgerSlots([], 'EMP', 'G'));
  const [showCrewPasteBox, setShowCrewPasteBox] = useState<boolean>(false);
  const [crewPasteText, setCrewPasteText] = useState<string>('');
  const [savingWorker, setSavingWorker] = useState<boolean>(false);

  // Rejection Modal State
  const [showRejectModal, setShowRejectModal] = useState<boolean>(false);
  const [rejectReason, setRejectReason] = useState<string>('');
  const [rejectCustomComments, setRejectCustomComments] = useState<string>('');

  const abortControllerRef = useRef<AbortController | null>(null);

  // Scroll to top and reset 14-row crew input sheet on view/permit changes
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
  }, [selectedPermitNo, dossierTab, mobileView]);

  useEffect(() => {
    setCrewSlots(buildCrewLedgerSlots([], 'EMP', selectedPermit?.Shift || 'G'));
    setShowCrewPasteBox(false);
    setCrewPasteText('');
  }, [selectedPermitNo]);

  // Sync default Shift on empty/untouched crew rows once selectedPermit detail loads from SAP
  useEffect(() => {
    const permitShift = (selectedPermit?.Shift || '').trim();
    if (!permitShift) return;
    setCrewSlots((prev) => {
      const hasAnyTypedInput = prev.some(
        (s) =>
          s.WorkerName.trim().length > 0 ||
          s.PhoneNo.trim().length > 0 ||
          s.EmpId.trim().length > 0 ||
          s.ContractorName.trim().length > 0
      );
      if (hasAnyTypedInput) return prev;
      return prev.map((s) => ({ ...s, Shift: permitShift }));
    });
  }, [selectedPermit?.Permit_No, selectedPermit?.Shift]);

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
    if (!isUserAdmin && acceptorScope.pairs.length === 0) {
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
        isUserAdmin ? undefined : getScopedWorkCentersForPlant(acceptorScope, targetPlant)
      );
      if (!signal?.aborted) {
        setPlantSummary(summary);
      }
    } catch (err) {
      console.warn('[PermitAcceptorWorkspace] Could not load plant summary:', err);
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
    if (!isUserAdmin && acceptorScope.pairs.length === 0) {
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
      let sapStatus = 'ACCEPTOR_QUEUE';
      if (targetStatus === 'PENDING_ACCEPTANCE') sapStatus = 'APPR';
      else if (targetStatus === 'ACCEPTED') sapStatus = 'ACCEPTED_ACTIVE';
      else if (targetStatus === 'REJECTED') sapStatus = 'REJT';
      else if (targetStatus === 'ALL') sapStatus = 'ACCEPTOR_QUEUE';

      const data = await sitePermitApi.list({
        plant: targetPlant === 'ALL' ? '' : targetPlant,
        workCenter: isUserAdmin ? undefined : getScopedWorkCentersForPlant(acceptorScope, targetPlant),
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
      const scopedData = data.filter((p) => isPermitInUserScope(p, acceptorScope, isUserAdmin));
      setPermits(scopedData);
      setTotalCount(
        acceptorScope.isScoped || (!isUserAdmin && acceptorScope.plants.length > 0)
          ? scopedData.length
          : (typeof data.totalCount === 'number' ? data.totalCount : scopedData.length)
      );
      setOffset(targetOffset);
      setSapConnected(true);

      // Auto-select initial or first in-scope permit if none selected
      if (!selectedPermitNo && scopedData.length > 0) {
        const preferred = scopedData.find((p) => p.Status === 'APPR') || scopedData[0];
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
      if (!isPermitInUserScope(detail, acceptorScope, isUserAdmin)) {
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
      // Ensure we still have basic permit data if detail query failed completely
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

  // Sync _CHK questions & draft answers whenever selectedPermit changes
  useEffect(() => {
    if (!selectedPermit) {
      setChkQuestions([]);
      setChkDraft({});
      return;
    }

    const rawTypes = [
      selectedPermit.PermitType,
      ...((selectedPermit._WorkType || []).map((w) => w.WorkType))
    ].filter(Boolean);
    const sapTypes = Array.from(new Set(rawTypes.map((t) => toSapChecklistPermitType(t))));

    const existingMap: Record<string, { answer: string; remarks: string }> = {};
    (selectedPermit._CHK || []).forEach((row) => {
      const sapT = toSapChecklistPermitType(row.PermitType || selectedPermit.PermitType || '');
      const key = `${sapT}::${String(row.QuestionnaireId || '').trim()}`;
      existingMap[key] = {
        answer: (row.Answer || '').trim().toUpperCase(),
        remarks: row.Remarks || ''
      };
    });
    setChkDraft(existingMap);

    let cancelled = false;
    setLoadingChkQuestions(true);
    Promise.all(
      sapTypes.map(async (sapType) => {
        try {
          const items = await checklistApi.fetchChecklist(sapType);
          return items.map((item) => ({ ...item, _sapType: sapType }));
        } catch {
          return [];
        }
      })
    )
      .then((groups) => {
        if (cancelled) return;
        const merged: Array<SapChecklistItem & { _sapType: string }> = [];
        const seen = new Set<string>();
        groups.flat().forEach((q) => {
          const k = `${q._sapType}::${q.QuestionaireId}`;
          if (!seen.has(k)) {
            seen.add(k);
            merged.push(q);
          }
        });
        setChkQuestions(merged);
      })
      .finally(() => {
        if (!cancelled) setLoadingChkQuestions(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedPermit?.Permit_No, selectedPermit?.PermitType, selectedPermit?._WorkType?.length, selectedPermit?._CHK?.length]);

  // Copy permit helper
  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedPermit(text);
    setTimeout(() => setCopiedPermit(null), 2000);
    toast.info(`Permit ${text} copied to clipboard`, { title: 'Copied' });
  };

  const buildChecklistPayload = (): ChkRecord[] => {
    if (!selectedPermit) return [];
    const items: ChkRecord[] = [];
    chkQuestions.forEach((q) => {
      const key = `${q._sapType}::${q.QuestionaireId}`;
      const entry = chkDraft[key];
      if (entry?.answer) {
        items.push({
          PermitNo: selectedPermit.Permit_No,
          QuestionnaireId: String(q.QuestionaireId).trim().slice(0, 6),
          PermitType: q._sapType.slice(0, 10),
          Answer: entry.answer.trim().slice(0, 3).toUpperCase(),
          Remarks: (entry.remarks || '').trim().slice(0, 255)
        });
      }
    });
    return items;
  };

  const handleSaveChecklistModal = async (answers: ChecklistAnswer[]) => {
    if (!selectedPermit || !activeChecklistSapType) return;
    const nextDraft = { ...chkDraft };
    answers.forEach((ans) => {
      const key = `${activeChecklistSapType}::${ans.questionaireId}`;
      nextDraft[key] = {
        answer: ans.response || '',
        remarks: ans.remarks || ''
      };
    });
    setChkDraft(nextDraft);
    setIsChecklistModalOpen(false);

    if (!isReadyForAcceptance || !hasAcceptorAuthorization) return;

    const toSave: ChkRecord[] = [];
    answers.forEach((ans) => {
      if (ans.response) {
        toSave.push({
          PermitNo: selectedPermit.Permit_No,
          QuestionnaireId: String(ans.questionaireId).trim().slice(0, 6),
          PermitType: activeChecklistSapType.slice(0, 10),
          Answer: ans.response.trim().slice(0, 3).toUpperCase(),
          Remarks: (ans.remarks || '').trim().slice(0, 255)
        });
      }
    });

    if (toSave.length === 0) return;

    setSavingChk(true);
    try {
      const saved = await permitApproverApi.savePermitChecklist(
        selectedPermit.Permit_No,
        toSave
      );
      setSelectedPermit((prev) => {
        if (!prev) return prev;
        const savedKeys = new Set(saved.map((s) => `${s.PermitType}::${s.QuestionnaireId}`));
        const kept = (prev._CHK || []).filter(
          (existing) => !savedKeys.has(`${existing.PermitType}::${existing.QuestionnaireId}`)
        );
        return { ...prev, _CHK: [...kept, ...saved] };
      });
      const catLabel =
        PERMIT_CATEGORIES.find(
          (c) => c.sapCode === activeChecklistSapType || c.code === activeChecklistSapType
        )?.label || activeChecklistSapType;
      const answeredCount = answers.filter((a) => a.response).length;
      toast.success(
        `${catLabel} checklist (_CHK) saved to SAP: ${answeredCount} of ${answers.length} answered.`,
        { title: 'Checklist Saved' }
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save checklist to SAP', {
        title: 'Checklist Save Failed'
      });
    } finally {
      setSavingChk(false);
    }
  };

  const filledCrewSlotsCount = useMemo(
    () => crewSlots.filter((s) => s.WorkerName.trim().length > 0).length,
    [crewSlots]
  );

  const handleUpdateCrewSlot = (slotIdx: number, patch: Partial<CrewLedgerSlot>) => {
    setCrewSlots((prev) => prev.map((s, i) => (i === slotIdx ? { ...s, ...patch } : s)));
  };

  const handleClearCrewSlot = (slotIdx: number) => {
    const defaultShift = selectedPermit?.Shift || 'G';
    setCrewSlots((prev) =>
      prev.map((s, i) =>
        i === slotIdx
          ? {
              ...s,
              WorkerName: '',
              PhoneNo: '',
              EmpId: '',
              ContractorId: '',
              ContractorName: '',
              Shift: defaultShift
            }
          : s
      )
    );
  };

  const handleSetAllCrewType = (typeCode: 'EMP' | 'CONT') => {
    setCrewSlots((prev) => prev.map((s) => ({ ...s, WorkerTypeCode: typeCode })));
    toast.info(`All ${CREW_LEDGER_ROW_COUNT} input rows set to ${typeCode}.`);
  };

  const handleClearAllCrew = () => {
    setCrewSlots(buildCrewLedgerSlots([], 'EMP', selectedPermit?.Shift || 'G'));
    toast.info(`Cleared all ${CREW_LEDGER_ROW_COUNT} crew ledger input rows.`);
  };

  const handleApplyCrewPaste = () => {
    const parsed = parsePastedCrewLines(crewPasteText, 'EMP', selectedPermit?.Shift || 'G');
    if (parsed.length === 0) {
      toast.warning('Paste at least one worker name (one per line).', { title: 'Nothing to Paste' });
      return;
    }
    setCrewSlots((prev) => {
      const next = prev.map((s) => ({ ...s }));
      let pasteIdx = 0;
      for (let i = 0; i < next.length && pasteIdx < parsed.length; i++) {
        if (!next[i].WorkerName.trim()) {
          next[i] = { ...next[i], ...parsed[pasteIdx++] };
        }
      }
      return next;
    });
    setCrewPasteText('');
    setShowCrewPasteBox(false);
    toast.success(`Populated ${parsed.length} crew row(s) into the ledger sheet.`);
  };

  const validatePendingCrewSlots = (): WorkerRecord[] | null => {
    if (!selectedPermit) return null;
    for (const slot of crewSlots) {
      const hasName = slot.WorkerName.trim().length > 0;
      const hasOtherData =
        slot.PhoneNo.trim().length > 0 ||
        slot.EmpId.trim().length > 0 ||
        slot.ContractorName.trim().length > 0;

      if (!hasName && hasOtherData) {
        toast.warning(`Row #${slot.slotNo}: Enter Worker Full Name or clear the row.`, {
          title: 'Incomplete Row'
        });
        return null;
      }
      if (hasName && slot.PhoneNo.trim()) {
        const phoneCheck = validatePhoneNumber(slot.PhoneNo, false);
        if (!phoneCheck.isValid) {
          toast.warning(`Row #${slot.slotNo} (${slot.WorkerName}): ${phoneCheck.error}`, {
            title: 'Invalid Phone Number'
          });
          return null;
        }
      }
      if (hasName && slot.WorkerTypeCode === 'CONT' && !slot.ContractorName.trim()) {
        toast.warning(`Row #${slot.slotNo} (${slot.WorkerName}): Contractor Company is mandatory for CONT workers.`, {
          title: 'Missing Contractor'
        });
        return null;
      }
    }
    return extractWorkersFromSlots(crewSlots, selectedPermit.Shift || 'G');
  };

  const savePendingCrewSlots = async (toCreate: WorkerRecord[]): Promise<boolean> => {
    if (!selectedPermit || toCreate.length === 0) return true;

    const existingWorkers = selectedPermit._Worker || [];
    let nextItemNum = existingWorkers.reduce((max, w) => {
      const n = Number.parseInt(String(w.ItemNo || '0'), 10);
      return Number.isFinite(n) && n > max ? n : max;
    }, 0);

    setSavingWorker(true);
    const createdList: WorkerRecord[] = [];
    try {
      for (const worker of toCreate) {
        nextItemNum += 1;
        const created = await permitApproverApi.addPermitWorker(selectedPermit.Permit_No, {
          ItemNo: String(nextItemNum),
          WorkerTypeCode: worker.WorkerTypeCode,
          WorkerName: worker.WorkerName,
          PhoneNo: worker.PhoneNo,
          ContractorId: worker.ContractorId || '',
          ContractorName: worker.ContractorName || '',
          EmpId: worker.EmpId || '',
          Shift: worker.Shift || selectedPermit.Shift || ''
        });
        createdList.push(created);
      }

      const updatedWorkers = [...existingWorkers, ...createdList];
      setSelectedPermit((prev) =>
        prev
          ? {
              ...prev,
              _Worker: updatedWorkers,
              PersonsQty: updatedWorkers.length
            }
          : prev
      );
      setCrewSlots(buildCrewLedgerSlots([], 'EMP', selectedPermit.Shift || 'G'));
      return true;
    } catch (err) {
      if (createdList.length > 0) {
        const updatedWorkers = [...existingWorkers, ...createdList];
        setSelectedPermit((prev) =>
          prev
            ? {
                ...prev,
                _Worker: updatedWorkers,
                PersonsQty: updatedWorkers.length
              }
            : prev
        );
      }
      toast.error(err instanceof Error ? err.message : 'Failed to save crew workers in SAP', {
        title: 'Save Crew Failed'
      });
      return false;
    } finally {
      setSavingWorker(false);
    }
  };

  const handleDeleteWorker = async (worker: WorkerRecord) => {
    if (!selectedPermit) return;
    if (getPermitValidityState(selectedPermit).isExpired) {
      toast.warning(
        `Permit ${selectedPermit.Permit_No} validity has ended. Crew Ledger cannot be modified.`,
        { title: 'Validity Ended' }
      );
      return;
    }
    setSavingWorker(true);
    try {
      await permitApproverApi.deletePermitWorker(selectedPermit.Permit_No, worker.ItemNo);
      const updatedWorkers = (selectedPermit._Worker || []).filter(
        (w) => w.ItemNo !== worker.ItemNo
      );
      setSelectedPermit((prev) =>
        prev
          ? {
              ...prev,
              _Worker: updatedWorkers,
              PersonsQty: updatedWorkers.length
            }
          : prev
      );
      toast.info(`Removed ${worker.WorkerName} from Crew Ledger.`, { title: 'Worker Removed' });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to remove worker in SAP', {
        title: 'Remove Worker Failed'
      });
    } finally {
      setSavingWorker(false);
    }
  };

  // Handle Accept Permit Submission via SAP RAP Bound Action: acceptPermit
  const handleAcceptPermit = async () => {
    if (!selectedPermit || loadingDetail || detailSyncWarning) return;

    if (getPermitValidityState(selectedPermit).isExpired) {
      toast.warning(
        `Permit ${selectedPermit.Permit_No} validity has ended (${selectedPermit.ValidToD || ''} ${selectedPermit.ValidToT || ''}). Field acceptance is locked; you can reject/return it.`,
        { title: 'Validity Ended' }
      );
      return;
    }

    if (!isPermitInUserScope(selectedPermit, acceptorScope, isUserAdmin)) {
      toast.warning(
        `Permit ${selectedPermit.Permit_No} (${selectedPermit.Werks || '—'} / ${selectedPermit.Arbpl || '—'}) is outside your assigned Plant & Work Center scope.`,
        { title: 'Scope Restricted' }
      );
      return;
    }

    if (!checkSafetyControls || !checkTbtCompleted || !checkPpeVerified) {
      toast.warning('Please confirm all Section K safety verification checkboxes before accepting.', {
        title: 'Safeguard Checklist Required'
      });
      return;
    }

    if (chkQuestions.length > 0) {
      const unanswered = chkQuestions.filter((q) => {
        const key = `${q._sapType}::${q.QuestionaireId}`;
        return !chkDraft[key]?.answer;
      });
      if (unanswered.length > 0) {
        toast.warning(
          `Please complete all ${chkQuestions.length} permit-type checklist question(s) (${unanswered.length} remaining) before accepting.`,
          { title: 'Permit-Type Checklist Incomplete' }
        );
        return;
      }
    }

    const pendingCrewToSave = validatePendingCrewSlots();
    if (pendingCrewToSave === null) {
      return;
    }

    if ((selectedPermit._Worker || []).length === 0 && pendingCrewToSave.length === 0) {
      toast.warning('Please add at least one worker to the Crew Ledger (_Worker) before accepting.', {
        title: 'Crew Ledger Empty'
      });
      return;
    }

    const finalComments = acceptComments.trim();
    if (!finalComments) {
      toast.warning('Please provide acceptance remarks or confirm toolbox briefing.', {
        title: 'Comments Required'
      });
      return;
    }

    setSubmitting(true);
    try {
      // 1. Save any pending 14-row Crew Ledger entries via POST /PermitInfo(Permit_No='...')/_Worker before .acceptPermit
      if (pendingCrewToSave.length > 0) {
        const crewSaved = await savePendingCrewSlots(pendingCrewToSave);
        if (!crewSaved) {
          return;
        }
      }

      // 2. Save any unsaved _CHK responses via POST /PermitInfo(Permit_No='...')/_CHK before .acceptPermit
      if (chkQuestions.length > 0) {
        const existingChkSet = new Set(
          (selectedPermit._CHK || []).map((r) => `${r.PermitType}::${String(r.QuestionnaireId).trim()}`)
        );
        const unsavedChk = buildChecklistPayload().filter(
          (item) => !existingChkSet.has(`${item.PermitType}::${item.QuestionnaireId}`)
        );
        if (unsavedChk.length > 0) {
          const saved = await permitApproverApi.savePermitChecklist(
            selectedPermit.Permit_No,
            unsavedChk
          );
          setSelectedPermit((prev) =>
            prev ? { ...prev, _CHK: [...(prev._CHK || []), ...saved] } : prev
          );
        }
      }

      // Dedicated SAP RAP Bound Action:
      // POST /Approval/com.sap.gateway.srvd_a2x.zptw_services.v0001.acceptPermit
      // Payload: { PermitNo: string, Comments: string }
      await permitApproverApi.executeAcceptPermitAction({
        permitNo: selectedPermit.Permit_No,
        comments: finalComments,
        plant: selectedPermit.Werks || acceptorScope.plant || plant,
        workCenter: selectedPermit.Arbpl || acceptorScope.workCenter
      });

      toast.success(
        `Permit ${selectedPermit.Permit_No} ACCEPTED (ACCP) via SAP .acceptPermit action! Safeguards and toolbox talk confirmed.`,
        { title: 'Permit Accepted' }
      );

      // Immediate UI update
      setSelectedPermit((prev) => (prev ? { ...prev, Status: 'ACCP' } : prev));
      setPermits((prev) =>
        prev.map((p) => (p.Permit_No === selectedPermit.Permit_No ? { ...p, Status: 'ACCP' } : p))
      );

      // Force-refresh detail, list and summary bypassing all TTL caches
      await loadPermitDetail(selectedPermit.Permit_No, permits, true);
      void loadPermits(offset, filterStatus, pageSize, searchQuery, dateFrom, dateTo, plant);
      void loadPlantSummary(plant, undefined, dateFrom, dateTo, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit permit acceptance to SAP', {
        title: 'Acceptance Failed'
      });
    } finally {
      setSubmitting(false);
    }
  };

  // Handle Reject Permit Submission via SAP RAP Bound Action: rejectAcceptor
  const handleRejectAcceptor = async () => {
    if (!selectedPermit || loadingDetail || detailSyncWarning) return;

    if (getPermitValidityState(selectedPermit).isExpired) {
      toast.warning(
        `Permit ${selectedPermit.Permit_No} validity has ended (${selectedPermit.ValidToD || ''} ${selectedPermit.ValidToT || ''}). Rejection is locked.`,
        { title: 'Validity Ended' }
      );
      return;
    }

    if (!isPermitInUserScope(selectedPermit, acceptorScope, isUserAdmin)) {
      toast.warning(
        `Permit ${selectedPermit.Permit_No} (${selectedPermit.Werks || '—'} / ${selectedPermit.Arbpl || '—'}) is outside your assigned Plant & Work Center scope.`,
        { title: 'Scope Restricted' }
      );
      return;
    }

    const finalReason = (rejectCustomComments || rejectReason).trim();
    if (!finalReason) {
      toast.warning('Please provide safety reason / justification for rejecting acceptance.', {
        title: 'Rejection Reason Required'
      });
      return;
    }

    setSubmitting(true);
    try {
      // Dedicated SAP RAP Bound Action:
      // POST /Approval/com.sap.gateway.srvd_a2x.zptw_services.v0001.rejectAcceptor
      // Payload: { PermitNo: string, Reason: string }
      await permitApproverApi.executeRejectAcceptorAction({
        permitNo: selectedPermit.Permit_No,
        reason: finalReason,
        plant: selectedPermit.Werks || acceptorScope.plant || plant,
        workCenter: selectedPermit.Arbpl || acceptorScope.workCenter
      });

      toast.success(
        `Permit ${selectedPermit.Permit_No} REJECTED by Acceptor via SAP .rejectAcceptor action`,
        { title: 'Permit Rejected by Acceptor' }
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
        title: 'Acceptor Rejection Failed'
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
    if (plantSummary?.approved !== undefined) return plantSummary.approved;
    return permits.filter((p) => p.Status === 'APPR').length;
  }, [plantSummary, permits]);

  const acceptedCount = useMemo(() => {
    if (plantSummary) {
      return (plantSummary.accepted || 0) + (plantSummary.active || 0);
    }
    return permits.filter((p) => p.Status === 'ACCP' || p.Status === 'ISSU' || p.Status === 'ACTV').length;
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
      // Acceptor queue: APPR + ACCP + ISSU + REJT (all permits relevant to Acceptor, excluding CLSD/CLOS/CANC)
      return (sc.APPR || 0) + (sc.ACCP || 0) + (sc.ISSU || 0) + (sc.REJT || 0);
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

  const isPermitAccepted = useMemo(() => {
    if (!selectedPermit) return false;
    return (
      selectedPermit.Status === 'ACCP' ||
      selectedPermit.Status === 'ISSU' ||
      selectedPermit.Status === 'ACTV' ||
      selectedPermit.Status === 'CLSD'
    );
  }, [selectedPermit]);

  const isReadyForAcceptance = useMemo(() => {
    if (!selectedPermit) return false;
    return selectedPermit.Status === 'APPR';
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
    hasAcceptorRole: hasAcceptorAuthorization,
    refreshRoles
  } = useUserPtwRoles(user);

  // User Work Center scope from SAP /UserRole (Admins or blank WORKCENTER see all)
  const acceptorScope = useMemo(() => {
    const hasExplicitAcceptorScope = liveRoleScopes.some((s) => {
      const r = s.role.trim().toUpperCase();
      return r === 'PTW_ACCP' || r === 'ZPTW_ACCP' || r === 'PTW_ACCEPTOR' || r === 'ZPTW_ACCEPTOR';
    });
    const targetRoles = hasExplicitAcceptorScope
      ? ['PTW_ACCP', 'PTW_ACCEPTOR']
      : ['PTW_ACCP', 'PTW_ACCEPTOR', 'PTW_ISSUER', 'PTW_ISSU', 'PTW_HOLDER', 'PTW_HOLD', 'PTW_SAFE', 'PTW_SAFETY_OFFICER'];
    return resolveWorkspaceScope(user ? { ...user, roleScopes: liveRoleScopes } : null, targetRoles, isUserAdmin);
  }, [user, liveRoleScopes, isUserAdmin]);

  useEffect(() => {
    if (!isUserAdmin && acceptorScope.plants.length > 0 && !acceptorScope.plants.includes(plant)) {
      setPlant(acceptorScope.plant);
    }
  }, [isUserAdmin, acceptorScope.plant, acceptorScope.plants, plant]);

  const isSelectedInScope = useMemo(
    () => isPermitInUserScope(selectedPermit, acceptorScope, isUserAdmin),
    [selectedPermit, acceptorScope, isUserAdmin]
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
    if (!isUserAdmin && acceptorScope.plants.length > 0 && !acceptorScope.plants.includes(plant)) {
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
  }, [plant, acceptorScope.scopeKey, isUserAdmin, isLoadingRoles]);

  const selectedValidity = useMemo(
    () => getPermitValidityState(selectedPermit, nowMs),
    [selectedPermit, nowMs]
  );

  // Strictly filter permits by Acceptor's assigned Plant + Work Center
  const filteredPermits = useMemo(() => {
    return permits.filter(
      (p) =>
        isPermitInUserScope(p, acceptorScope, isUserAdmin) &&
        matchesValidityFilter(p, validityFilter, nowMs)
    );
  }, [permits, acceptorScope, isUserAdmin, validityFilter, nowMs]);

  // Checklist counts
  const checkedCount = [checkSafetyControls, checkTbtCompleted, checkPpeVerified, checkCrewRoster].filter(Boolean).length;
  const isChecklistComplete = checkedCount === 4;

  const chkAnsweredCount = useMemo(() => {
    return chkQuestions.filter((q) => Boolean(chkDraft[`${q._sapType}::${q.QuestionaireId}`]?.answer)).length;
  }, [chkQuestions, chkDraft]);

  const isPermitTypeChecklistComplete = useMemo(() => {
    if (loadingChkQuestions) return false;
    return chkQuestions.length === 0 || chkAnsweredCount === chkQuestions.length;
  }, [loadingChkQuestions, chkQuestions.length, chkAnsweredCount]);

  const hasCrewWorkers = useMemo(() => {
    return (selectedPermit?._Worker || []).length > 0 || filledCrewSlotsCount > 0;
  }, [selectedPermit?._Worker, filledCrewSlotsCount]);

  // Dynamic Readiness Evaluation
  const acceptorReadiness = useMemo(() => {
    if (!selectedPermit) return null;

    const isApprComplete =
      selectedPermit.Status === 'APPR' ||
      selectedPermit.Status === 'ACCP' ||
      selectedPermit.Status === 'ISSU' ||
      selectedPermit.Status === 'ACTV';
    const isPendingApprover = selectedPermit.Status === 'CRTD' || !selectedPermit.Status;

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

    return {
      isApprComplete,
      isPendingApprover,
      isGasReq,
      hasGas,
      isGasSafe,
      isChecklistComplete,
      isPermitTypeChecklistComplete,
      hasCrewWorkers,
      canAccept:
        isReadyForAcceptance &&
        isChecklistComplete &&
        isPermitTypeChecklistComplete &&
        hasCrewWorkers &&
        hasAcceptorAuthorization &&
        isGasSafe,
      items: [
        {
          id: 'approvals',
          label: 'Managerial Approvals',
          status: isPermitRejected ? 'FAILED' : isApprComplete ? 'READY' : 'PENDING',
          message: isPermitRejected
            ? 'Permit was REJECTED during approval review.'
            : isApprComplete
            ? 'Permit is fully approved (Status: APPR). Authorized for field acceptance.'
            : 'Managerial approvals are incomplete (Status: CRTD). Approvers must sign off first.'
        },
        {
          id: 'permit-type-checklist',
          label: 'Permit-Type Checklist (_CHK)',
          status: loadingChkQuestions
            ? 'PENDING'
            : chkQuestions.length === 0
            ? 'NOT_APPLICABLE'
            : isPermitTypeChecklistComplete
            ? 'READY'
            : 'PENDING',
          message: loadingChkQuestions
            ? 'Loading permit-type checklist questions...'
            : chkQuestions.length === 0
            ? 'No separate permit-type checklist required.'
            : isPermitTypeChecklistComplete
            ? `All ${chkQuestions.length} permit-type checklist questions answered.`
            : `${chkAnsweredCount}/${chkQuestions.length} permit-type checklist questions answered. Complete all before accepting.`
        },
        {
          id: 'crew-ledger',
          label: 'Crew Ledger (_Worker)',
          status: hasCrewWorkers ? 'READY' : 'PENDING',
          message: hasCrewWorkers
            ? `${(selectedPermit._Worker || []).length} worker(s) registered in Crew Ledger.`
            : 'Add at least 1 worker to Crew Ledger (_Worker) before accepting.'
        },
        {
          id: 'checklist',
          label: 'Section K Site Safeguards',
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
          id: 'role',
          label: 'Acceptor Role Authorization',
          status: hasAcceptorAuthorization ? 'READY' : 'UNAUTHORIZED',
          message: hasAcceptorAuthorization
            ? `Authorized as ${isUserAdmin ? 'Administrator' : 'Permit Acceptor'}.`
            : `User (${user?.id || 'Unknown'}) does not have Permit Acceptor (PTW_ACCP) role.`
        }
      ]
    };
  }, [selectedPermit, isReadyForAcceptance, isPermitRejected, isChecklistComplete, checkedCount, hasAcceptorAuthorization, isUserAdmin, user?.id]);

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
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-teal-600 to-emerald-600 text-white flex items-center justify-center shadow-md shadow-teal-600/20">
                <span className="material-symbols-outlined text-[24px]">verified_user</span>
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-lg font-black tracking-tight text-slate-900 leading-tight">
                    Permit Acceptor Workspace
                  </h1>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black uppercase tracking-wider bg-teal-50 text-teal-700 border border-teal-200">
                    Section K Clearance
                  </span>
                </div>
                <p className="text-xs text-slate-500 font-medium">
                  Toolbox Talk, Site Safeguards &amp; Operational Acceptance (SAP .acceptPermit / .rejectAcceptor)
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

            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono">
              <span className="material-symbols-outlined text-[16px] text-slate-400">factory</span>
              <span className="font-bold text-slate-700">Plant:</span>
              <select
                value={plant}
                disabled={!isUserAdmin && acceptorScope.plants.length <= 1}
                onChange={(e) => setPlant(e.target.value)}
                className="bg-transparent font-bold text-slate-900 outline-none cursor-pointer disabled:cursor-not-allowed"
              >
                {filterPlantOptionsForScope(
                  buildPlantOptions({ includeAll: true, currentWerks: plant }),
                  acceptorScope,
                  isUserAdmin
                ).map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {acceptorScope.workCenters.length > 0 ? (
                <span className="px-1.5 py-0.5 rounded bg-sky-100 text-[#006398] font-mono text-[10px] font-bold">
                  WC: {acceptorScope.workCenters.join(', ')}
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
            onClick={() => handleFilterChange('PENDING_ACCEPTANCE')}
            className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
              filterStatus === 'PENDING_ACCEPTANCE'
                ? 'bg-amber-50/90 border-amber-300 ring-2 ring-amber-400/25 shadow-xs'
                : 'bg-slate-50/70 border-slate-200/80 hover:bg-slate-100/70'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Awaiting Acceptance
              </span>
              <span className="material-symbols-outlined text-[20px] text-amber-600">pending_actions</span>
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-black font-mono tabular-nums text-slate-900">{pendingCount}</span>
              <span className="text-[10px] font-mono text-amber-700 font-bold bg-amber-100/80 px-1.5 py-0.5 rounded">
                Status: APPR
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleFilterChange('ACCEPTED')}
            className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
              filterStatus === 'ACCEPTED'
                ? 'bg-emerald-50/90 border-emerald-300 ring-2 ring-emerald-400/25 shadow-xs'
                : 'bg-slate-50/70 border-slate-200/80 hover:bg-slate-100/70'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Accepted (ACCP) / Active
              </span>
              <span className="material-symbols-outlined text-[20px] text-emerald-600">task_alt</span>
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-black font-mono tabular-nums text-slate-900">{acceptedCount}</span>
              <span className="text-[10px] font-mono text-emerald-700 font-bold bg-emerald-100/80 px-1.5 py-0.5 rounded">
                Status: ACCP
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
                Rejected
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
                ? 'bg-[#006398]/10 border-[#006398] ring-2 ring-[#006398]/20 shadow-xs'
                : 'bg-slate-50/70 border-slate-200/80 hover:bg-slate-100/70'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Total Permits
              </span>
              <span className="material-symbols-outlined text-[20px] text-[#006398]">folder_open</span>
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
                placeholder="Search permit #, scope, supervisor..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    setOffset(0);
                    void loadPermits(0, filterStatus, pageSize, searchQuery, dateFrom, dateTo, plant);
                  }
                }}
                className="w-full pl-9 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium placeholder:text-slate-400 focus:bg-white focus:border-teal-600 focus:outline-none transition-colors"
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
                  <span className="material-symbols-outlined text-[15px] text-teal-700">calendar_month</span>
                  <span>Created:</span>
                </span>
                {datePreset !== 'ALL' && (
                  <span className="text-[10px] text-teal-800 bg-teal-50 px-2 py-0.5 rounded-full font-mono font-bold border border-teal-200">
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
                          ? 'bg-teal-700 text-white border-teal-700 shadow-2xs'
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
                  ['PENDING_ACCEPTANCE', `Awaiting (${pendingCount})`],
                  ['ACCEPTED', `Accepted (${acceptedCount})`],
                  ['ALL', `Active Queue (${queueTotalCount})`]
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleFilterChange(key)}
                  className={`px-2.5 py-1 rounded-lg transition-colors shrink-0 ${
                    filterStatus === key
                      ? 'bg-teal-700 text-white shadow-2xs font-bold'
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
                      ? 'bg-teal-700 text-white border-teal-700'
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
                <span className="material-symbols-outlined animate-spin text-[24px] text-teal-600">
                  progress_activity
                </span>
                <span>Querying SAP OData V4 permits...</span>
              </div>
            ) : filteredPermits.length === 0 ? (
              <div className="p-8 text-center bg-white rounded-2xl border border-slate-200 text-slate-500 text-xs space-y-1">
                <span className="material-symbols-outlined text-[28px] text-slate-400">filter_alt_off</span>
                <p className="font-bold">No permits found</p>
                <p className="text-[11px] text-slate-400">
                  {filterStatus === 'PENDING_ACCEPTANCE'
                    ? 'No permits currently in APPR status awaiting acceptor sign-off.'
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
                        ? 'bg-teal-50/70 border-teal-500 ring-2 ring-teal-500/20 shadow-xs'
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
                          item.Status === 'APPR'
                            ? 'bg-amber-100 text-amber-800 border-amber-300'
                            : item.Status === 'ACCP'
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                            : item.Status === 'ISSU' || item.Status === 'ACTV'
                            ? 'bg-teal-100 text-teal-800 border-teal-300'
                            : item.Status === 'REJT' || item.Status === 'CANC'
                            ? 'bg-rose-100 text-rose-800 border-rose-300'
                            : 'bg-slate-100 text-slate-700 border-slate-300'
                        }`}
                      >
                        {item.Status === 'APPR' ? 'READY: APPR' : item.Status === 'ACCP' ? 'ACCEPTED: ACCP' : item.Status}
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
                  <span className="font-bold text-teal-700">{totalCount}</span>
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
                    className="bg-slate-50 border border-slate-200 rounded-lg px-1.5 py-0.5 text-[11px] font-mono font-bold text-slate-700 focus:outline-none focus:border-teal-600 cursor-pointer"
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

        {/* Right Column: Permit Detail & Acceptor Action Panel */}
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
              <span className="material-symbols-outlined text-[54px] text-slate-300">verified_user</span>
              <p className="font-bold text-base text-slate-700">Select a permit from the queue</p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Choose a permit on the left to review scope, verify site safeguards, and execute Section K acceptance.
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
                    <span className="font-mono font-black text-2xl text-teal-800">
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
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-teal-50 text-teal-700 text-[11px] font-mono">
                        <span className="material-symbols-outlined text-[14px] animate-spin">sync</span>
                        <span>Syncing live SAP details...</span>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-mono font-bold border ${
                        selectedPermit.Status === 'APPR'
                          ? 'bg-amber-50 text-amber-800 border-amber-300'
                          : selectedPermit.Status === 'ACCP'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          : selectedPermit.Status === 'ISSU' || selectedPermit.Status === 'ACTV'
                          ? 'bg-teal-50 text-teal-800 border-teal-300'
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
                      ['clearance', 'Section K: Clearance', 'verified'],
                      ['overview', 'Scope & Crew', 'group'],
                      ['hazards', 'Hazards & 5×5 Risk', 'warning'],
                      ['gas', 'Atmospheric Gas Test', 'science'],
                      ['approvals', 'Approval Chain', 'history_edu']
                    ] as const
                  ).map(([tabKey, tabLabel, tabIcon]) => (
                    <button
                      key={tabKey}
                      type="button"
                      onClick={() => setDossierTab(tabKey)}
                      className={`px-3.5 py-2.5 border-b-2 flex items-center gap-1.5 transition-colors shrink-0 ${
                        dossierTab === tabKey
                          ? 'border-teal-600 text-teal-800 font-bold'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[16px]">{tabIcon}</span>
                      <span>{tabLabel}</span>
                    </button>
                  ))}
                </div>

                {/* Tab 1: Section K Clearance (Primary Workspace for Acceptor) */}
                {dossierTab === 'clearance' && (
                  <div className="space-y-4 pt-1">
                    {/* Status Alert Banner */}
                    <div
                      className={`p-4 rounded-2xl border flex items-center justify-between gap-3 ${
                        isPermitRejected
                          ? 'bg-rose-50 border-rose-200 text-rose-900'
                          : isPermitAccepted
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : isReadyForAcceptance
                          ? 'bg-teal-50 border-teal-200 text-teal-950'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <span className="material-symbols-outlined text-[24px]">
                          {isPermitRejected ? 'cancel' : isPermitAccepted ? 'task_alt' : 'fact_check'}
                        </span>
                        <div>
                          <p className="font-bold text-xs uppercase tracking-wide">
                            {isPermitRejected
                              ? 'Permit Status: Rejected'
                              : isPermitAccepted
                              ? `Permit Status: ${selectedPermit.Status === 'ACCP' ? 'Accepted (ACCP)' : 'Active (ACTV)'}`
                              : isReadyForAcceptance
                              ? 'Permit Status: Approved (APPR) — Ready for Acceptor Sign-off'
                              : `Permit Status: ${selectedPermit.Status} — Awaiting Approver Clearance`}
                          </p>
                          <p className="text-[11px] opacity-80">
                            {isReadyForAcceptance
                              ? 'Perform Toolbox Talk, confirm safeguards below, and execute .acceptPermit to transition permit to ACCP.'
                              : isPermitAccepted
                              ? 'Operational handover complete. Permit is accepted (ACCP) and ready for Area Operator clearance.'
                              : isPermitRejected
                              ? 'Permit was rejected. Work must not proceed.'
                              : 'Permit requires Area Approver clearance (APPR) before Acceptor can take handover.'}
                          </p>
                        </div>
                      </div>

                      <span className="px-3 py-1 rounded-full text-xs font-mono font-bold bg-white/80 border border-current">
                        SAP: {selectedPermit.Status}
                      </span>
                    </div>

                    {/* Section K Undertaking Statement */}
                    <div className="p-4 rounded-2xl bg-teal-50/70 border border-teal-200 text-teal-950 space-y-2">
                      <div className="flex items-center gap-2 font-bold text-xs text-teal-900">
                        <span className="material-symbols-outlined text-[18px] text-teal-700">gavel</span>
                        <span>Official Section K: Permit Acceptor Undertaking Statement</span>
                      </div>
                      <p className="text-xs leading-relaxed text-teal-900/90 italic font-medium">
                        &ldquo;I have read the precautions and safety measures mentioned herein and I agree to abide by the same. The safeguards have been implemented. Tool box talk given to persons working/impacted (refer the list of work executors).&rdquo;
                      </p>
                    </div>

                    {/* Interactive Operational Safeguard Verification Checklist */}
                    <div className="space-y-2">
                      <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block">
                        Mandatory Site Verification Checklist:
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                        <label
                          className={`p-3 rounded-xl border flex items-center gap-2.5 cursor-pointer transition ${
                            checkSafetyControls
                              ? 'bg-teal-50/50 border-teal-300 text-teal-950 font-medium'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checkSafetyControls}
                            onChange={(e) => setCheckSafetyControls(e.target.checked)}
                            className="rounded text-teal-600 focus:ring-teal-500 w-4 h-4"
                          />
                          <span>1. Physical Safeguards &amp; Isolations verified on field</span>
                        </label>

                        <label
                          className={`p-3 rounded-xl border flex items-center gap-2.5 cursor-pointer transition ${
                            checkTbtCompleted
                              ? 'bg-teal-50/50 border-teal-300 text-teal-950 font-medium'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checkTbtCompleted}
                            onChange={(e) => setCheckTbtCompleted(e.target.checked)}
                            className="rounded text-teal-600 focus:ring-teal-500 w-4 h-4"
                          />
                          <span>2. Toolbox Talk (TBT) conducted with executing crew</span>
                        </label>

                        <label
                          className={`p-3 rounded-xl border flex items-center gap-2.5 cursor-pointer transition ${
                            checkPpeVerified
                              ? 'bg-teal-50/50 border-teal-300 text-teal-950 font-medium'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checkPpeVerified}
                            onChange={(e) => setCheckPpeVerified(e.target.checked)}
                            className="rounded text-teal-600 focus:ring-teal-500 w-4 h-4"
                          />
                          <span>3. Mandatory PPE verified and worn by all workers</span>
                        </label>

                        <label
                          className={`p-3 rounded-xl border flex items-center gap-2.5 cursor-pointer transition ${
                            checkCrewRoster
                              ? 'bg-teal-50/50 border-teal-300 text-teal-950 font-medium'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checkCrewRoster}
                            onChange={(e) => setCheckCrewRoster(e.target.checked)}
                            className="rounded text-teal-600 focus:ring-teal-500 w-4 h-4"
                          />
                          <span>4. Authorized crew roster matched with site personnel</span>
                        </label>
                      </div>
                    </div>

                    {/* Permit-Type Compliance Checklist (_CHK) */}
                    <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                            <span className="material-symbols-outlined text-[18px] text-[#006398]">checklist</span>
                            <span>Active Work Categories & Compliance Checklists (_CHK)</span>
                            {selectedPermit.Arbpl && (
                              <span className="px-2 py-0.5 rounded-md font-mono text-[10px] bg-slate-100 text-slate-700 border border-slate-200">
                                WC: {selectedPermit.Arbpl}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Open each work category checklist below to review and submit responses before accepting the permit.
                          </p>
                        </div>
                        {savingChk && (
                          <span className="text-[11px] font-mono text-[#006398] font-bold">
                            Saving to SAP...
                          </span>
                        )}
                      </div>

                      {loadingChkQuestions ? (
                        <div className="py-4 text-center text-xs text-slate-400 font-mono">
                          Loading permit-type checklist questions...
                        </div>
                      ) : chkQuestions.length === 0 ? (
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
                          No separate permit-type checklist questions configured for this category.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {Array.from(new Set(chkQuestions.map((q) => q._sapType))).map((sapType) => {
                            const itemsForType = chkQuestions.filter((q) => q._sapType === sapType);
                            const cat = PERMIT_CATEGORIES.find(
                              (c) =>
                                c.sapCode.toUpperCase() === sapType.toUpperCase() ||
                                c.code.toUpperCase() === sapType.toUpperCase()
                            );
                            const primarySap = toSapChecklistPermitType(selectedPermit.PermitType || '');
                            const isCatPrimary = sapType.toUpperCase() === primarySap.toUpperCase();
                            const total = itemsForType.length;
                            const answered = itemsForType.filter((q) => {
                              const key = `${sapType}::${q.QuestionaireId}`;
                              return Boolean(chkDraft[key]?.answer);
                            }).length;
                            const percent = total > 0 ? Math.round((answered / total) * 100) : 0;
                            const isComplete = total > 0 && answered === total;

                            return (
                              <div
                                key={sapType}
                                className={`p-3.5 rounded-xl border flex flex-col justify-between transition-all shadow-xs ${
                                  isComplete
                                    ? 'bg-emerald-50/70 border-emerald-300'
                                    : answered > 0
                                    ? 'bg-sky-50/60 border-sky-300'
                                    : 'bg-amber-50/60 border-amber-300'
                                }`}
                              >
                                <div>
                                  <div className="flex items-start justify-between gap-2 mb-2">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <div
                                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                          isComplete
                                            ? 'bg-emerald-600 text-white'
                                            : 'bg-[#006398] text-white'
                                        }`}
                                      >
                                        <PermitTypeIcon icon={cat?.icon} type={cat?.code || sapType} size={18} />
                                      </div>
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span className="font-bold text-xs text-slate-900 truncate">
                                            {cat?.label || sapType}
                                          </span>
                                          <span
                                            className={`px-1.5 py-0.2 rounded font-mono text-[9px] font-bold ${
                                              isCatPrimary
                                                ? 'bg-blue-100 text-[#006398]'
                                                : 'bg-slate-200 text-slate-700'
                                            }`}
                                          >
                                            {isCatPrimary ? 'PRIMARY' : 'ADDITIONAL'}
                                          </span>
                                        </div>
                                        <span className="font-mono text-[10px] text-slate-500 block truncate">
                                          SAP: {sapType}
                                        </span>
                                      </div>
                                    </div>

                                    {isComplete && (
                                      <span className="material-symbols-outlined text-[18px] text-emerald-600 shrink-0">
                                        check_circle
                                      </span>
                                    )}
                                  </div>

                                  <div className="space-y-1 my-2">
                                    <div className="flex items-center justify-between text-[11px] font-mono">
                                      <span className="text-slate-600 font-medium">
                                        {`${answered}/${total} questions`}
                                      </span>
                                      <span
                                        className={`font-bold ${
                                          isComplete ? 'text-emerald-700' : 'text-slate-700'
                                        }`}
                                      >
                                        {percent}%
                                      </span>
                                    </div>
                                    <div className="w-full bg-slate-200/80 rounded-full h-1.5 overflow-hidden">
                                      <div
                                        className={`h-1.5 rounded-full transition-all duration-300 ${
                                          isComplete ? 'bg-emerald-500' : 'bg-[#006398]'
                                        }`}
                                        style={{ width: `${percent}%` }}
                                      ></div>
                                    </div>
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveChecklistSapType(sapType);
                                    setIsChecklistModalOpen(true);
                                  }}
                                  className={`mt-2 w-full py-1.5 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                                    isComplete
                                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs'
                                      : 'bg-[#006398] hover:bg-[#004f7a] text-white shadow-2xs'
                                  }`}
                                >
                                  <span className="material-symbols-outlined text-[15px]">
                                    {isComplete ? 'fact_check' : 'assignment_turned_in'}
                                  </span>
                                  <span>
                                    {isReadyForAcceptance && hasAcceptorAuthorization
                                      ? isComplete
                                        ? 'Review Checklist'
                                        : 'Open Checklist'
                                      : 'View Checklist'}
                                  </span>
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Crew Ledger (_Worker) */}
                    <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                            <span className="material-symbols-outlined text-[18px] text-teal-700">groups</span>
                            <span>Crew Ledger (_Worker)</span>
                            <span className="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                              {(selectedPermit._Worker || []).length} Worker(s)
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Workers added here update SAP <code>_Worker</code> and automatically sync <code>PersonsQty</code>.
                          </p>
                        </div>
                      </div>

                      {(selectedPermit._Worker || []).length > 0 ? (
                        <div className="overflow-x-auto border border-slate-200 rounded-xl">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead className="bg-slate-50 text-[10px] font-mono text-slate-600 uppercase border-b border-slate-200">
                              <tr>
                                <th className="py-2 px-3">#</th>
                                <th className="py-2 px-3">Name</th>
                                <th className="py-2 px-3">Type</th>
                                <th className="py-2 px-3">Emp / Contractor</th>
                                <th className="py-2 px-3">Phone</th>
                                {!selectedValidity.isExpired && isReadyForAcceptance && hasAcceptorAuthorization && (
                                  <th className="py-2 px-3 text-right">Action</th>
                                )}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {(selectedPermit._Worker || []).map((w) => (
                                <tr key={`${w.ItemNo}-${w.WorkerName}`}>
                                  <td className="py-2 px-3 font-mono text-slate-500">{w.ItemNo}</td>
                                  <td className="py-2 px-3 font-semibold text-slate-800">{w.WorkerName}</td>
                                  <td className="py-2 px-3 font-mono text-[11px]">{w.WorkerTypeCode}</td>
                                  <td className="py-2 px-3 text-slate-600">
                                    {w.WorkerTypeCode === 'CONT' ? w.ContractorName || '—' : w.EmpId || '—'}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-slate-600">{w.PhoneNo || '—'}</td>
                                  {!selectedValidity.isExpired && isReadyForAcceptance && hasAcceptorAuthorization && (
                                    <td className="py-2 px-3 text-right">
                                      <button
                                        type="button"
                                        disabled={savingWorker}
                                        onClick={() => void handleDeleteWorker(w)}
                                        className="text-rose-600 hover:text-rose-800 text-[11px] font-mono font-bold cursor-pointer disabled:opacity-50"
                                      >
                                        Remove
                                      </button>
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-900">
                          No workers added yet. Add at least one worker below before accepting this permit.
                        </div>
                      )}

                      {!selectedValidity.isExpired && isReadyForAcceptance && hasAcceptorAuthorization && (
                        <div className="space-y-3 pt-2 border-t border-slate-100">
                          {/* 14-Row Crew Ledger Toolbar */}
                          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-2">
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-bold text-slate-800">
                                  14-Row Crew Input Sheet ({filledCrewSlotsCount} / {crewSlots.length} Filled)
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500">
                                Enter up to 14 workers directly in rows 1–14; they will be saved to SAP <code>_Worker</code> automatically when you click <strong>Accept Permit</strong>.
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleSetAllCrewType('EMP')}
                                className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-mono text-[10px] font-bold text-slate-700 cursor-pointer"
                              >
                                All EMP
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSetAllCrewType('CONT')}
                                className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-mono text-[10px] font-bold text-slate-700 cursor-pointer"
                              >
                                All CONT
                              </button>
                              <button
                                type="button"
                                onClick={() => setShowCrewPasteBox((v) => !v)}
                                className="px-2.5 py-1 rounded-lg border border-teal-300 bg-teal-50 hover:bg-teal-100 font-mono text-[10px] font-bold text-teal-800 flex items-center gap-1 cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[13px]">content_paste</span>
                                <span>Paste List</span>
                              </button>
                              {filledCrewSlotsCount > 0 && (
                                <button
                                  type="button"
                                  onClick={handleClearAllCrew}
                                  className="px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 font-mono text-[10px] font-bold text-rose-700 cursor-pointer"
                                >
                                  Clear All
                                </button>
                              )}
                            </div>
                          </div>

                          {showCrewPasteBox && (
                            <div className="p-3 bg-teal-50/50 border border-teal-200 rounded-xl space-y-2">
                              <div className="flex items-center justify-between">
                                <span className="text-[11px] font-bold text-teal-950">
                                  Bulk Paste Crew (1 worker per line: Name or Name, Phone, ID/Contractor)
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setShowCrewPasteBox(false)}
                                  className="text-[11px] text-slate-500 hover:text-slate-700 cursor-pointer"
                                >
                                  Close
                                </button>
                              </div>
                              <textarea
                                rows={3}
                                value={crewPasteText}
                                onChange={(e) => setCrewPasteText(e.target.value)}
                                placeholder={'RAMESH PATEL, 9876543210, EMP101\nSURESH KUMAR, 9876500001, EMP102'}
                                className="w-full rounded-lg border border-teal-200 bg-white p-2 font-mono text-xs"
                              />
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  onClick={handleApplyCrewPaste}
                                  className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-mono text-xs font-bold cursor-pointer"
                                >
                                  Fill Empty Rows
                                </button>
                              </div>
                            </div>
                          )}

                          {/* 14-Row Editable Crew Ledger Table */}
                          <div className="border border-slate-200 rounded-xl overflow-x-auto shadow-xs">
                            <table className="w-full text-left border-collapse text-xs font-sans">
                              <thead>
                                <tr className="bg-slate-50 border-b border-slate-200 text-slate-700 font-mono text-[10px] uppercase">
                                  <th className="py-2 px-2.5 w-10 text-center">#</th>
                                  <th className="py-2 px-2 w-32">Type</th>
                                  <th className="py-2 px-2 min-w-[170px]">Full Name *</th>
                                  <th className="py-2 px-2 min-w-[130px]">Phone (Optional)</th>
                                  <th className="py-2 px-2 min-w-[170px]">Emp ID / Contractor Co.</th>
                                  <th className="py-2 px-2 w-24">Shift</th>
                                  <th className="py-2 px-2 w-14 text-center">Clear</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {crewSlots.map((slot, idx) => {
                                  const isFilled = slot.WorkerName.trim().length > 0;
                                  const isCont = slot.WorkerTypeCode === 'CONT';
                                  const phoneStatus = slot.PhoneNo.trim()
                                    ? validatePhoneNumber(slot.PhoneNo, false)
                                    : null;
                                  return (
                                    <tr
                                      key={slot.slotNo}
                                      className={isFilled ? 'bg-teal-50/35 hover:bg-teal-50/60' : 'hover:bg-slate-50/70'}
                                    >
                                      <td className="py-1.5 px-2.5 text-center font-mono text-[11px] font-bold text-slate-400">
                                        {slot.slotNo}
                                      </td>
                                      <td className="py-1.5 px-2">
                                        <select
                                          aria-label={`Row ${slot.slotNo} worker type`}
                                          value={slot.WorkerTypeCode}
                                          onChange={(e) =>
                                            handleUpdateCrewSlot(idx, { WorkerTypeCode: e.target.value })
                                          }
                                          className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                                        >
                                          <option value="EMP">EMP</option>
                                          <option value="CONT">CONT</option>
                                        </select>
                                      </td>
                                      <td className="py-1.5 px-2">
                                        <input
                                          aria-label={`Row ${slot.slotNo} worker full name`}
                                          value={slot.WorkerName}
                                          onChange={(e) =>
                                            handleUpdateCrewSlot(idx, { WorkerName: e.target.value.toUpperCase() })
                                          }
                                          placeholder={`Worker ${slot.slotNo} Full Name`}
                                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs uppercase"
                                        />
                                      </td>
                                      <td className="py-1.5 px-2">
                                        <input
                                          type="tel"
                                          aria-label={`Row ${slot.slotNo} phone`}
                                          maxLength={20}
                                          value={slot.PhoneNo}
                                          onChange={(e) =>
                                            handleUpdateCrewSlot(idx, {
                                              PhoneNo: sanitizePhoneNumber(e.target.value, 20)
                                            })
                                          }
                                          placeholder="10-digit mobile"
                                          className={`w-full px-2.5 py-1.5 rounded-lg border bg-white font-mono text-xs ${
                                            phoneStatus && !phoneStatus.isValid
                                              ? 'border-rose-400 bg-rose-50/40'
                                              : 'border-slate-200'
                                          }`}
                                        />
                                      </td>
                                      <td className="py-1.5 px-2">
                                        {isCont ? (
                                          <input
                                            aria-label={`Row ${slot.slotNo} contractor company`}
                                            value={slot.ContractorName}
                                            onChange={(e) =>
                                              handleUpdateCrewSlot(idx, {
                                                ContractorName: e.target.value.toUpperCase()
                                              })
                                            }
                                            placeholder="Contractor Co. *"
                                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs uppercase"
                                          />
                                        ) : (
                                          <input
                                            aria-label={`Row ${slot.slotNo} employee id`}
                                            value={slot.EmpId}
                                            onChange={(e) =>
                                              handleUpdateCrewSlot(idx, { EmpId: e.target.value.toUpperCase() })
                                            }
                                            placeholder="Emp ID (Optional)"
                                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs uppercase"
                                          />
                                        )}
                                      </td>
                                      <td className="py-1.5 px-2">
                                        <input
                                          aria-label={`Row ${slot.slotNo} shift`}
                                          value={slot.Shift}
                                          onChange={(e) =>
                                            handleUpdateCrewSlot(idx, { Shift: e.target.value.toUpperCase() })
                                          }
                                          className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs text-center uppercase"
                                        />
                                      </td>
                                      <td className="py-1.5 px-2 text-center">
                                        <button
                                          type="button"
                                          onClick={() => handleClearCrewSlot(idx)}
                                          disabled={!isFilled && !slot.PhoneNo && !slot.EmpId && !slot.ContractorName}
                                          className="p-1 text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer"
                                          title={`Clear row ${slot.slotNo}`}
                                        >
                                          <span className="material-symbols-outlined text-[15px]">close</span>
                                        </button>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Safety & Prerequisite Readiness Panel */}
                    {acceptorReadiness && (
                      <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                            <span className="material-symbols-outlined text-[18px] text-teal-700">fact_check</span>
                            <span>Section K Field Acceptance Readiness</span>
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                              acceptorReadiness.canAccept
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                : 'bg-amber-50 text-amber-800 border-amber-300'
                            }`}
                          >
                            {acceptorReadiness.canAccept ? 'READY FOR ACCEPTANCE' : 'ACTION / CLEARANCE REQUIRED'}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                          {acceptorReadiness.items.map((item) => {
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

                    {/* Role Guidance Notice when user lacks acceptor role in SAP /UserRole */}
                    {!hasAcceptorAuthorization && (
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
                          Field Acceptance under Section K requires <strong>PTW_ACCP</strong> / <strong>PTW_ACCEPTOR</strong> or{' '}
                          <strong>PTW_ADMIN</strong> authorization in the SAP <code>/UserRole</code> table. You can inspect all permit documentation and checklists,
                          but field acceptance submission is restricted.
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
                          <strong>Section K Field Acceptance can only be executed once all required Approvers have authorized the permit (Status: APPR)</strong>.
                        </p>
                        <div className="flex items-center gap-2 pt-0.5 text-[11px] font-mono text-amber-800">
                          <span className="material-symbols-outlined text-[15px]">info</span>
                          <span>Track approval progress in the Approvals tab above.</span>
                        </div>
                      </div>
                    )}

                    {/* Digital Execution Box */}
                    {isPermitRejected ? (
                      <div className="p-6 rounded-2xl bg-rose-50 border border-rose-200 text-center space-y-2">
                        <span className="material-symbols-outlined text-[36px] text-rose-600">cancel</span>
                        <h4 className="font-bold text-rose-950 text-sm">Permit Rejected</h4>
                        <p className="text-xs text-rose-700 max-w-md mx-auto">
                          This permit has been marked as REJECTED in SAP. Field acceptance cannot be granted.
                        </p>
                      </div>
                    ) : isPermitAccepted ? (
                      <div className="p-6 rounded-2xl bg-emerald-50 border border-emerald-200 text-center space-y-2">
                        <span className="material-symbols-outlined text-[36px] text-emerald-600">task_alt</span>
                        <h4 className="font-bold text-emerald-950 text-sm">
                          Permit Accepted by Acceptor ({selectedPermit.Status})
                        </h4>
                        <p className="text-xs text-emerald-700 max-w-md mx-auto">
                          This permit has been accepted under Section K (Status: {selectedPermit.Status}). It is now available in the Area Operator Workspace for pre-operational site clearance.
                        </p>
                      </div>
                    ) : (
                      <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-700">
                            Acceptance Remarks (SAP Payload: <code className="font-mono text-teal-700">Comments</code>):
                          </span>
                          <span className="text-[11px] text-slate-400">Click preset chip to autofill</span>
                        </div>

                        {/* Preset Remarks Chips */}
                        <div className="flex flex-wrap gap-1.5">
                          {PRESET_ACCEPT_COMMENTS.map((chip, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setAcceptComments(chip)}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white hover:bg-slate-200 border border-slate-200 text-slate-700 transition active:scale-95 text-left"
                            >
                              {chip.slice(0, 48)}...
                            </button>
                          ))}
                        </div>

                        <textarea
                          rows={3}
                          value={acceptComments}
                          onChange={(e) => setAcceptComments(e.target.value)}
                          placeholder="State toolbox talk and safety verification details..."
                          className="w-full p-3 rounded-xl border border-slate-200 focus:border-teal-600 focus:outline-none text-xs font-medium bg-white"
                        />

                        {/* Checklist / Crew Incomplete Helper Notice */}
                        {(!isChecklistComplete || !isPermitTypeChecklistComplete || !hasCrewWorkers) && (
                          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2">
                            <span className="material-symbols-outlined text-amber-600 text-[18px]">rule</span>
                            <span>
                              <strong>Action Required:</strong>{' '}
                              {!isPermitTypeChecklistComplete
                                ? `Complete all permit-type checklist questions (${chkAnsweredCount}/${chkQuestions.length} answered).`
                                : !hasCrewWorkers
                                ? 'Add at least 1 worker in the Crew Ledger (_Worker) above.'
                                : `Check all 4 mandatory site verification items above to enable acceptance (${checkedCount}/4 verified).`}
                            </span>
                          </div>
                        )}

                        <PermitValidityBanner validity={selectedValidity} blockedActionLabel="Field Acceptance" />

                        {/* Dual Action Execution Grid */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                          <button
                            type="button"
                            disabled={
                              submitting ||
                              selectedValidity.isExpired ||
                              !isReadyForAcceptance ||
                              !isChecklistComplete ||
                              !isPermitTypeChecklistComplete ||
                              !hasCrewWorkers ||
                              !hasAcceptorAuthorization ||
                              !isSelectedInScope ||
                              Boolean(acceptorReadiness && !acceptorReadiness.isGasSafe)
                            }
                            onClick={handleAcceptPermit}
                            className="py-3 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs shadow-md shadow-teal-600/20 transition active:scale-[0.99] disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                            title={
                              selectedValidity.isExpired
                                ? `Permit validity ended (${selectedValidity.validToLabel}). Acceptance is locked.`
                                : !isReadyForAcceptance
                                ? `Permit is in status ${selectedPermit.Status}. Approvals must be complete (APPR) before acceptance.`
                                : !hasAcceptorAuthorization
                                ? `Permit Acceptor role required. Current roles: ${userRoles.join(', ') || 'None'}`
                                : !isPermitTypeChecklistComplete
                                ? `Complete all permit-type checklist questions (${chkAnsweredCount}/${chkQuestions.length})`
                                : !hasCrewWorkers
                                ? 'Add at least 1 worker in Crew Ledger (_Worker) before accepting'
                                : !isChecklistComplete
                                ? `All 4 site verification checkboxes must be checked (${checkedCount}/4 confirmed)`
                                : 'Accept Permit (.acceptPermit)'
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
                            ) : !isReadyForAcceptance ? (
                              <>
                                <span className="material-symbols-outlined text-[18px]">hourglass_top</span>
                                <span>Awaiting Approvals ({selectedPermit.Status})</span>
                              </>
                            ) : !hasAcceptorAuthorization ? (
                              <>
                                <span className="material-symbols-outlined text-[18px]">lock</span>
                                <span>Acceptor Role Required</span>
                              </>
                            ) : !isPermitTypeChecklistComplete ? (
                              <>
                                <span className="material-symbols-outlined text-[18px]">checklist</span>
                                <span>Complete Checklist ({chkAnsweredCount}/{chkQuestions.length})</span>
                              </>
                            ) : !hasCrewWorkers ? (
                              <>
                                <span className="material-symbols-outlined text-[18px]">groups</span>
                                <span>Add Crew Workers (0)</span>
                              </>
                            ) : !isChecklistComplete ? (
                              <>
                                <span className="material-symbols-outlined text-[18px]">rule</span>
                                <span>Checklist Incomplete ({checkedCount}/4)</span>
                              </>
                            ) : (
                              <>
                                <span className="material-symbols-outlined text-[18px]">verified</span>
                                <span>Accept Permit (.acceptPermit)</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={
                              submitting ||
                              selectedValidity.isExpired ||
                              !hasAcceptorAuthorization ||
                              !isSelectedInScope
                            }
                            onClick={() => setShowRejectModal(true)}
                            className="py-3 px-4 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-bold text-xs transition active:scale-[0.99] disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                            title={
                              selectedValidity.isExpired
                                ? `Permit validity ended (${selectedValidity.validToLabel}). Rejection is locked.`
                                : !hasAcceptorAuthorization
                                ? 'Permit Acceptor authorization required to reject permits'
                                : 'Reject Permit (.rejectAcceptor)'
                            }
                          >
                            <span className="material-symbols-outlined text-[18px]">cancel</span>
                            <span>Reject Permit (.rejectAcceptor)</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Tab 2: Scope & Crew */}
                {dossierTab === 'overview' && (
                  <div className="space-y-4 pt-1 text-xs">
                    {/* Authorized Crew Roster */}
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

                {/* Tab 3: Hazards & 5x5 Risk */}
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

                {/* Tab 4: Gas Tests */}
                {dossierTab === 'gas' && (
                  <div className="space-y-4 pt-1 text-xs">
                    {!selectedPermit._GasTest || selectedPermit._GasTest.length === 0 ? (
                      <div className="p-8 text-center bg-slate-50 rounded-2xl border border-slate-200/80 text-slate-400 space-y-1">
                        <span className="material-symbols-outlined text-[32px] text-slate-300">science</span>
                        <p className="font-bold text-slate-600">No atmospheric gas test records</p>
                        <p className="text-[11px]">Gas testing may not be mandatory for this permit category.</p>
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

                {/* Tab 5: Approvals */}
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

      {/* Rejection Modal for Acceptor */}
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
                    SAP RAP Action: <code className="font-mono text-rose-700">.rejectAcceptor</code>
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
                  Standard Safety Reasons:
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
                        name="acceptorRejectionReason"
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
                  placeholder="Explain why field acceptance cannot be granted..."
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
                  onClick={handleRejectAcceptor}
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
                      <span>Confirm Acceptor Rejection</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Permit-Type Compliance Checklist Modal */}
      <PermitChecklistModal
        isOpen={isChecklistModalOpen && Boolean(activeChecklistSapType)}
        permitType={activeChecklistSapType}
        permitTypeName={
          PERMIT_CATEGORIES.find(
            (c) =>
              c.sapCode.toUpperCase() === activeChecklistSapType.toUpperCase() ||
              c.code.toUpperCase() === activeChecklistSapType.toUpperCase()
          )?.label || activeChecklistSapType
        }
        items={chkQuestions.filter((q) => q._sapType === activeChecklistSapType)}
        initialAnswers={(() => {
          const map: Record<string, { response: ChecklistAnswerType; remarks: string }> = {};
          chkQuestions
            .filter((q) => q._sapType === activeChecklistSapType)
            .forEach((q) => {
              const entry = chkDraft[`${activeChecklistSapType}::${q.QuestionaireId}`];
              if (entry) {
                map[q.QuestionaireId] = {
                  response: (entry.answer as ChecklistAnswerType) || '',
                  remarks: entry.remarks || ''
                };
              }
            });
          return map;
        })()}
        onSave={handleSaveChecklistModal}
        onClose={() => setIsChecklistModalOpen(false)}
      />
    </div>
  );
};

export default PermitAcceptorWorkspace;
