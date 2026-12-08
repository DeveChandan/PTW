import React, { useState, useEffect, useMemo, useCallback } from 'react';
import type { SapUser } from '../../core/auth/sapAuthContext';
import type {
  PermitDeepInsertResponse,
  PermitInfoRecord,
  ShiftRenewalRecord
} from '../../core/types/ptw.types';
import { sitePermitApi } from '../../core/api/modules/sitePermit.api';
import { buildPlantOptions, getDefaultPlantFilter } from '../../core/ptw/plants';
import {
  PermitValidityBadge,
  useLiveNowMs
} from '../../shared/components/PermitValidityBadge';
import { useUserPtwRoles } from '../../shared/hooks/useUserPtwRoles';
import {
  resolveWorkspaceScope,
  getScopedWorkCentersForPlant,
  isPermitInUserScope,
  filterPlantOptionsForScope
} from '../../core/auth/ptwAccess';
import { toast } from '../../shared/context/ToastContext';
import { getPermitValidityState } from '../../core/ptw/siteProcedure';
import { getCategoryInfo } from './PermitAreaOperatorWorkspace';
import { ShiftRenewalModal } from '../permits/ShiftRenewalModal';

interface ShiftHandoverWorkspaceProps {
  user: SapUser | null;
  onBack: () => void;
  initialPermitNo?: string;
}

type SignerTab = 'ISSUER' | 'AREA_OP';
type HandoverQueueFilter = 'ALL' | 'MY_PENDING' | 'HO_PENDING' | 'HO_DONE';
type MobileView = 'queue' | 'detail';

function formatDateTimeLabel(dateStr?: string | null, timeStr?: string | null): string {
  const d = (dateStr || '').trim();
  const t = (timeStr || '').trim();
  if (!d) return '—';
  return t ? `${d} ${t.slice(0, 5)} IST` : d;
}

function formatHandoverTimestamp(raw?: string | null): string {
  if (!raw || !raw.trim()) return '';
  const trimmed = raw.trim();
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    const d = new Date(parsed);
    const istMs = d.getTime() + 330 * 60000;
    const ist = new Date(istMs);
    const datePart = ist.toISOString().slice(0, 10);
    const timePart = ist.toISOString().slice(11, 19);
    return `${datePart} ${timePart} IST`;
  }
  return trimmed;
}

function getHandoverState(row: ShiftRenewalRecord | null | undefined) {
  const issuerSigned = Boolean(row?.IssuerSignedAt && String(row.IssuerSignedAt).trim());
  const areaOpSigned = Boolean(row?.AreaOpSignedAt && String(row.AreaOpSignedAt).trim());
  const statusUpper = (row?.Status || '').trim().toUpperCase();
  const isComplete = statusUpper === 'HO_DONE' || (issuerSigned && areaOpSigned);
  const isPending = Boolean(row) && !isComplete;
  return {
    issuerSigned,
    areaOpSigned,
    isComplete,
    isPending,
    hasRow: Boolean(row)
  };
}

export const ShiftHandoverWorkspace: React.FC<ShiftHandoverWorkspaceProps> = ({
  user,
  onBack,
  initialPermitNo
}) => {
  const {
    roles: liveRoles,
    roleScopes: liveRoleScopes,
    isUserAdmin,
    hasAreaOperatorRole
  } = useUserPtwRoles(user);
  const canSignIssuer = isUserAdmin || liveRoles.includes('PTW_ISSU') || liveRoles.includes('PTW_ISSUER');
  const canSignAreaOp = isUserAdmin || hasAreaOperatorRole || liveRoles.includes('PTW_AREA_OPP');

  const availableTabs = useMemo<SignerTab[]>(() => {
    const tabs: SignerTab[] = [];
    if (canSignIssuer) tabs.push('ISSUER');
    if (canSignAreaOp) tabs.push('AREA_OP');
    return tabs.length > 0 ? tabs : ['ISSUER'];
  }, [canSignIssuer, canSignAreaOp]);

  const [activeTab, setActiveTab] = useState<SignerTab>(() =>
    canSignIssuer ? 'ISSUER' : 'AREA_OP'
  );

  useEffect(() => {
    if (!availableTabs.includes(activeTab)) {
      setActiveTab(availableTabs[0]);
    }
  }, [availableTabs, activeTab]);

  const roleScope = useMemo(
    () =>
      resolveWorkspaceScope(
        user ? { ...user, roleScopes: liveRoleScopes } : null,
        ['PTW_ISSU', 'PTW_ISSUER', 'PTW_AREA_OPP', 'PTW_AREA_OWNER', 'PTW_AOPR', 'PTW_ADMIN'],
        isUserAdmin
      ),
    [user, liveRoleScopes, isUserAdmin]
  );

  const [plant, setPlant] = useState<string>(() => {
    const def = getDefaultPlantFilter(user?.plant);
    if (roleScope.isScoped && roleScope.plants.length > 0 && !roleScope.plants.includes(def)) {
      return roleScope.plants[0];
    }
    return def;
  });
  const [searchQuery, setSearchQuery] = useState<string>(initialPermitNo || '');
  const [queueFilter, setQueueFilter] = useState<HandoverQueueFilter>('ALL');
  const [mobileView, setMobileView] = useState<MobileView>(initialPermitNo ? 'detail' : 'queue');
  const nowMs = useLiveNowMs();

  const [permits, setPermits] = useState<PermitInfoRecord[]>([]);
  const [loadingList, setLoadingList] = useState<boolean>(false);
  const [selectedPermitNo, setSelectedPermitNo] = useState<string>(initialPermitNo || '');
  const [selectedPermit, setSelectedPermit] = useState<PermitDeepInsertResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);

  const [handoverByPermit, setHandoverByPermit] = useState<Record<string, ShiftRenewalRecord | null>>({});
  const [loadingHandover, setLoadingHandover] = useState<boolean>(false);
  const [signingRole, setSigningRole] = useState<SignerTab | null>(null);
  const [showRenewalModal, setShowRenewalModal] = useState<boolean>(false);

  const scopedPlants = useMemo(() => {
    const all = buildPlantOptions({ includeAll: true, currentWerks: plant });
    return filterPlantOptionsForScope(all, roleScope, isUserAdmin);
  }, [plant, roleScope, isUserAdmin]);

  const activeWorkCenters = useMemo(
    () => getScopedWorkCentersForPlant(roleScope, plant) || [],
    [roleScope, plant]
  );

  const fetchActivePermits = useCallback(async () => {
    setLoadingList(true);
    try {
      const targetPlant = plant === 'ALL' ? '' : plant;
      const list = await sitePermitApi.list({
        status: 'ACTV',
        plant: targetPlant,
        top: 200
      });
      const actvOnly = list.filter((p) => (p.Status || '').trim().toUpperCase() === 'ACTV');
      setPermits(actvOnly);

      const checkNowMs = Date.now();
      const validScoped = actvOnly.filter(
        (p) =>
          isPermitInUserScope(p, roleScope, isUserAdmin) &&
          !getPermitValidityState(p, checkNowMs).isExpired
      );
      const slice = validScoped.slice(0, 30);
      const entries = await Promise.all(
        slice.map(async (p) => {
          try {
            const ho = await sitePermitApi.getLatestShiftHandover(p.Permit_No);
            return [p.Permit_No, ho] as const;
          } catch {
            return [p.Permit_No, null] as const;
          }
        })
      );
      setHandoverByPermit((prev) => {
        const next = { ...prev };
        for (const [pNo, ho] of entries) {
          next[pNo] = ho;
        }
        return next;
      });
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load active permits for shift handover.');
    } finally {
      setLoadingList(false);
    }
  }, [plant, roleScope, isUserAdmin]);

  useEffect(() => {
    fetchActivePermits();
  }, [fetchActivePermits]);

  const refreshSelectedPermit = useCallback(async (permitNo: string) => {
    if (!permitNo) {
      setSelectedPermit(null);
      return;
    }
    setLoadingDetail(true);
    setLoadingHandover(true);
    try {
      const [detail, handover] = await Promise.all([
        sitePermitApi.read(permitNo),
        sitePermitApi.getLatestShiftHandover(permitNo)
      ]);
      setSelectedPermit(detail);
      setHandoverByPermit((prev) => ({ ...prev, [permitNo]: handover }));
    } catch (err: any) {
      toast.error(err?.message || `Failed to load permit ${permitNo}.`);
    } finally {
      setLoadingDetail(false);
      setLoadingHandover(false);
    }
  }, []);

  useEffect(() => {
    if (selectedPermitNo) {
      refreshSelectedPermit(selectedPermitNo);
    } else {
      setSelectedPermit(null);
    }
  }, [selectedPermitNo, refreshSelectedPermit]);

  // Only show currently valid (non-expired) ACTV permits in the user's Plant + Work Center scope
  const scopedPermits = useMemo(() => {
    return permits.filter((p) => {
      if ((p.Status || '').trim().toUpperCase() !== 'ACTV') return false;
      if (plant !== 'ALL' && p.Werks !== plant) return false;
      if (!isPermitInUserScope(p, roleScope, isUserAdmin)) return false;
      if (getPermitValidityState(p, nowMs).isExpired) return false;
      return true;
    });
  }, [permits, plant, roleScope, isUserAdmin, nowMs]);

  const hiddenExpiredCount = useMemo(() => {
    return permits.filter((p) => {
      if ((p.Status || '').trim().toUpperCase() !== 'ACTV') return false;
      if (plant !== 'ALL' && p.Werks !== plant) return false;
      if (!isPermitInUserScope(p, roleScope, isUserAdmin)) return false;
      return getPermitValidityState(p, nowMs).isExpired;
    }).length;
  }, [permits, plant, roleScope, isUserAdmin, nowMs]);

  const filteredPermits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedPermits.filter((p) => {
      if (q) {
        const hay = `${p.Permit_No} ${p.JobDesc || ''} ${p.AreaLoc || ''} ${p.Equnr || ''} ${p.Aufnr || ''} ${p.Arbpl || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const hoState = getHandoverState(handoverByPermit[p.Permit_No]);
      if (queueFilter === 'HO_PENDING') return hoState.isPending;
      if (queueFilter === 'HO_DONE') return hoState.isComplete;
      if (queueFilter === 'MY_PENDING') {
        if (hoState.isComplete) return false;
        return activeTab === 'ISSUER' ? !hoState.issuerSigned : !hoState.areaOpSigned;
      }
      return true;
    });
  }, [scopedPermits, searchQuery, queueFilter, handoverByPermit, activeTab]);

  // Keep selection synced to valid filtered permits (never keep an expired permit selected)
  useEffect(() => {
    if (filteredPermits.length === 0) {
      if (selectedPermitNo) setSelectedPermitNo('');
      return;
    }
    if (!selectedPermitNo || !filteredPermits.some((p) => p.Permit_No === selectedPermitNo)) {
      setSelectedPermitNo(filteredPermits[0].Permit_No);
    }
  }, [filteredPermits, selectedPermitNo]);

  const currentHandover = selectedPermitNo ? handoverByPermit[selectedPermitNo] ?? null : null;
  const currentHoState = getHandoverState(currentHandover);

  const handleSignHandover = async (role: SignerTab) => {
    if (!selectedPermitNo) return;
    setSigningRole(role);
    try {
      const updated = await sitePermitApi.signShiftHandover(selectedPermitNo, role);
      setHandoverByPermit((prev) => ({ ...prev, [selectedPermitNo]: updated }));
      const roleLabel = role === 'ISSUER' ? 'Permit Issuer' : 'Area Operator';
      const nextState = getHandoverState(updated);
      if (nextState.isComplete) {
        toast.success(`Shift handover signed as ${roleLabel}. Handover complete for ${selectedPermitNo}.`);
      } else {
        toast.success(`Shift handover signed as ${roleLabel} for ${selectedPermitNo}.`);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to record shift handover signature.');
    } finally {
      setSigningRole(null);
    }
  };

  const counts = useMemo(() => {
    let hoPending = 0;
    let hoDone = 0;
    let myPending = 0;
    for (const p of scopedPermits) {
      const s = getHandoverState(handoverByPermit[p.Permit_No]);
      if (s.isComplete) hoDone += 1;
      else if (s.isPending) hoPending += 1;
      const mySigned = activeTab === 'ISSUER' ? s.issuerSigned : s.areaOpSigned;
      if (!s.isComplete && !mySigned) myPending += 1;
    }
    return {
      total: scopedPermits.length,
      hoPending,
      hoDone,
      myPending
    };
  }, [scopedPermits, handoverByPermit, activeTab]);

  const activeCategory = selectedPermit ? getCategoryInfo(selectedPermit.PermitType) : null;
  const selectedValidity = selectedPermit ? getPermitValidityState(selectedPermit, nowMs) : null;

  return (
    <div className="w-full px-3 sm:px-6 lg:px-8 py-4 space-y-4">
      {/* Top Command Banner */}
      <div className="bg-white/95 backdrop-blur border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={onBack}
            className="mt-0.5 p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600 transition-colors shrink-0"
            title="Back to Launchpad"
          >
            <span className="material-symbols-outlined text-[18px]">arrow_back</span>
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-cyan-50 text-cyan-800 border border-cyan-200">
                <span className="material-symbols-outlined text-[14px]">sync</span>
                SHIFT HANDOVER
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                VALID ACTV PERMITS ONLY
              </span>
              {roleScope.isScoped && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-100 text-slate-700 border border-slate-200">
                  Plant: {plant} {activeWorkCenters.length > 0 ? `• WC: ${activeWorkCenters.join(', ')}` : ''}
                </span>
              )}
              {hiddenExpiredCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-100 text-slate-500 border border-slate-200">
                  {hiddenExpiredCount} validity-ended hidden
                </span>
              )}
            </div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 mt-1">
              Shift Handover &amp; Active Permit Renewal Console
            </h1>
            <p className="text-xs text-slate-500">
              Sign shift handover for currently valid active permits in your Plant &amp; Work Center, or extend permit shift validity (Issuer / Admin).
            </p>
          </div>
        </div>

        {/* Role Tabs + Refresh */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200">
            {availableTabs.includes('ISSUER') && (
              <button
                type="button"
                onClick={() => setActiveTab('ISSUER')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                  activeTab === 'ISSUER'
                    ? 'bg-white text-[#006398] shadow-sm border border-slate-200/80'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="material-symbols-outlined text-[15px]">assignment_turned_in</span>
                <span>Issuer Handover</span>
              </button>
            )}
            {availableTabs.includes('AREA_OP') && (
              <button
                type="button"
                onClick={() => setActiveTab('AREA_OP')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                  activeTab === 'AREA_OP'
                    ? 'bg-white text-indigo-700 shadow-sm border border-slate-200/80'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="material-symbols-outlined text-[15px]">verified</span>
                <span>Area Operator Handover</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={fetchActivePermits}
            disabled={loadingList}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1.5 disabled:opacity-50"
          >
            <span className={`material-symbols-outlined text-[16px] ${loadingList ? 'animate-spin' : ''}`}>refresh</span>
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Filters & Search Bar */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-3.5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'ALL' as const, label: `All Active (${counts.total})` },
            { id: 'MY_PENDING' as const, label: `Needs My Sign (${counts.myPending})` },
            { id: 'HO_PENDING' as const, label: `HO_PENDING (${counts.hoPending})` },
            { id: 'HO_DONE' as const, label: `Handover Complete (${counts.hoDone})` }
          ].map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setQueueFilter(pill.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                queueFilter === pill.id
                  ? 'bg-[#006398] text-white border-[#006398] shadow-xs'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:flex-initial">
            <span className="material-symbols-outlined text-[16px] text-slate-400 absolute left-3 top-1/2 -translate-y-1/2">search</span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search permit, area, equipment..."
              className="pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#006398]/20 w-full sm:w-64"
            />
          </div>
          <select
            value={plant}
            onChange={(e) => setPlant(e.target.value)}
            aria-label="Filter by Plant"
            className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs bg-slate-50 font-semibold text-slate-700"
          >
            {scopedPlants.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main 2-Pane Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Queue */}
        <div className={`lg:col-span-4 bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden ${mobileView === 'detail' ? 'hidden lg:block' : ''}`}>
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
            <span className="text-xs font-bold text-slate-700">
              Valid Active Permits ({filteredPermits.length})
            </span>
            <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-white border border-slate-200 text-slate-600">
              {activeTab === 'ISSUER' ? 'ISSUER' : 'AREA_OP'}
            </span>
          </div>

          {loadingList ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading active permits...</div>
          ) : filteredPermits.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-1">
              <p className="font-semibold text-slate-700">No valid active permits found</p>
              <p>Only active (`ACTV`) permits within their validity window in your Plant &amp; Work Center appear here.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[70vh] overflow-y-auto">
              {filteredPermits.map((p) => {
                const isSelected = p.Permit_No === selectedPermitNo;
                const ho = handoverByPermit[p.Permit_No];
                const hoState = getHandoverState(ho);
                const cat = getCategoryInfo(p.PermitType);
                const validity = getPermitValidityState(p, nowMs);
                return (
                  <button
                    key={p.Permit_No}
                    type="button"
                    onClick={() => {
                      setSelectedPermitNo(p.Permit_No);
                      setMobileView('detail');
                    }}
                    className={`w-full text-left p-3.5 transition-colors hover:bg-slate-50 ${
                      isSelected ? 'bg-sky-50/80 border-l-4 border-l-[#006398]' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-bold text-xs text-slate-900">{p.Permit_No}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${cat.badgeClass}`}>
                          {cat.label}
                        </span>
                      </div>
                      {hoState.isComplete ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                          <span className="material-symbols-outlined text-[12px]">check_circle</span>
                          Handover complete
                        </span>
                      ) : hoState.isPending ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                          <span className="material-symbols-outlined text-[12px]">pending</span>
                          HO_PENDING
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                          Awaiting Handover
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-medium text-slate-800 mt-1 line-clamp-1">
                      {p.JobDesc || 'No description'}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 font-mono">
                      <span>{p.Werks || '—'}</span>
                      <span>•</span>
                      <span>WC: {p.Arbpl || '—'}</span>
                      <span>•</span>
                      <span>{p.AreaLoc || '—'}</span>
                      <PermitValidityBadge validity={validity} />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Detail & Shift Handover Action Panel */}
        <div className={`lg:col-span-8 space-y-4 ${mobileView === 'queue' ? 'hidden lg:block' : ''}`}>
          {mobileView === 'detail' && (
            <button
              type="button"
              onClick={() => setMobileView('queue')}
              className="lg:hidden inline-flex items-center gap-1.5 text-xs font-bold text-[#006398]"
            >
              <span className="material-symbols-outlined text-[16px]">arrow_back</span>
              <span>Back to Active Permits</span>
            </button>
          )}

          {!selectedPermitNo ? (
            <div className="bg-white border border-slate-200/90 rounded-2xl p-12 text-center text-xs text-slate-500 shadow-sm">
              Select a valid active permit from the queue to inspect details, sign shift handover, or renew shift validity.
            </div>
          ) : loadingDetail && !selectedPermit ? (
            <div className="bg-white border border-slate-200/90 rounded-2xl p-12 text-center text-xs text-slate-500 shadow-sm">
              Loading permit {selectedPermitNo}...
            </div>
          ) : (
            <>
              {/* Shift Handover & Renewal Action Card */}
              <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-sm space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-base font-bold text-slate-900 font-mono">
                        Permit {selectedPermitNo}
                      </h2>
                      {currentHandover?.RenewalNo && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                          Handover #{currentHandover.RenewalNo}
                        </span>
                      )}
                      {currentHoState.isComplete ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <span className="material-symbols-outlined text-[14px]">check_circle</span>
                          Handover complete
                        </span>
                      ) : currentHoState.isPending ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                          <span className="material-symbols-outlined text-[14px]">pending</span>
                          HO_PENDING
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                          No handover signed yet
                        </span>
                      )}
                      {selectedValidity && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-sky-50 text-sky-800 border border-sky-200">
                          <span className="material-symbols-outlined text-[13px]">schedule</span>
                          {selectedValidity.label}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      SAP records your logged-in user ID and signing timestamp on the current shift handover row.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canSignIssuer && selectedPermit && (
                      <button
                        type="button"
                        onClick={() => setShowRenewalModal(true)}
                        className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
                      >
                        <span className="material-symbols-outlined text-[15px]">update</span>
                        <span>Renew Shift</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => refreshSelectedPermit(selectedPermitNo)}
                      disabled={loadingHandover}
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 flex items-center gap-1 disabled:opacity-50"
                    >
                      <span className={`material-symbols-outlined text-[14px] ${loadingHandover ? 'animate-spin' : ''}`}>sync</span>
                      <span>Refresh Status</span>
                    </button>
                  </div>
                </div>

                {/* Role Signature Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {/* Issuer Card */}
                  <div className={`rounded-xl border p-4 space-y-3 transition-colors ${
                    currentHoState.issuerSigned
                      ? 'bg-emerald-50/50 border-emerald-200'
                      : activeTab === 'ISSUER'
                        ? 'bg-sky-50/50 border-sky-200 ring-1 ring-sky-500/10'
                        : 'bg-slate-50/60 border-slate-200'
                  }`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[16px] text-[#006398]">assignment_turned_in</span>
                        <span>Permit Issuer</span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-white border border-slate-200 text-slate-600">
                          ISSUER
                        </span>
                      </span>
                      {currentHoState.issuerSigned ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                          Signed
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800">
                          Pending
                        </span>
                      )}
                    </div>

                    <div className="text-xs space-y-1 font-mono text-slate-700 bg-white/80 rounded-lg p-2.5 border border-slate-200/70">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-400">Signed By</span>
                        <span className="font-bold text-slate-900">{currentHandover?.IssuerSignedBy || '—'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-400">Signed At</span>
                        <span>{formatHandoverTimestamp(currentHandover?.IssuerSignedAt) || '—'}</span>
                      </div>
                    </div>

                    {activeTab === 'ISSUER' && canSignIssuer && (
                      <button
                        type="button"
                        disabled={currentHoState.issuerSigned || signingRole !== null || loadingHandover}
                        onClick={() => handleSignHandover('ISSUER')}
                        className="w-full py-2.5 px-3 rounded-xl text-xs font-bold bg-[#006398] hover:bg-[#004f7a] text-white transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <span className="material-symbols-outlined text-[16px]">draw</span>
                        <span>
                          {signingRole === 'ISSUER'
                            ? 'Signing...'
                            : currentHoState.issuerSigned
                              ? 'Issuer Signed'
                              : 'Sign Shift Handover'}
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Area Operator Card */}
                  <div className={`rounded-xl border p-4 space-y-3 transition-colors ${
                    currentHoState.areaOpSigned
                      ? 'bg-emerald-50/50 border-emerald-200'
                      : activeTab === 'AREA_OP'
                        ? 'bg-indigo-50/50 border-indigo-200 ring-1 ring-indigo-500/10'
                        : 'bg-slate-50/60 border-slate-200'
                  }`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[16px] text-indigo-700">verified</span>
                        <span>Area Operator</span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-white border border-slate-200 text-slate-600">
                          AREA_OP
                        </span>
                      </span>
                      {currentHoState.areaOpSigned ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                          Signed
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800">
                          Pending
                        </span>
                      )}
                    </div>

                    <div className="text-xs space-y-1 font-mono text-slate-700 bg-white/80 rounded-lg p-2.5 border border-slate-200/70">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-400">Signed By</span>
                        <span className="font-bold text-slate-900">{currentHandover?.AreaOpSignedBy || '—'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-400">Signed At</span>
                        <span>{formatHandoverTimestamp(currentHandover?.AreaOpSignedAt) || '—'}</span>
                      </div>
                    </div>

                    {activeTab === 'AREA_OP' && canSignAreaOp && (
                      <button
                        type="button"
                        disabled={currentHoState.areaOpSigned || signingRole !== null || loadingHandover}
                        onClick={() => handleSignHandover('AREA_OP')}
                        className="w-full py-2.5 px-3 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <span className="material-symbols-outlined text-[16px]">draw</span>
                        <span>
                          {signingRole === 'AREA_OP'
                            ? 'Signing...'
                            : currentHoState.areaOpSigned
                              ? 'Area Operator Signed'
                              : 'Sign Shift Handover'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Active Permit Context Card */}
              {selectedPermit && (
                <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-sm space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <h3 className="text-sm font-bold text-slate-900">Active Permit Summary</h3>
                    {activeCategory && (
                      <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${activeCategory.badgeClass}`}>
                        {activeCategory.label}
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200/80 rounded-xl p-3">
                    {selectedPermit.JobDesc || 'No job description provided.'}
                  </p>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <div className="text-[10px] font-mono uppercase text-slate-400">Plant / Work Center</div>
                      <div className="font-semibold text-slate-800">{selectedPermit.Werks || '—'} / {selectedPermit.Arbpl || '—'}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-mono uppercase text-slate-400">Area / Location</div>
                      <div className="font-semibold text-slate-800">{selectedPermit.AreaLoc || '—'}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-mono uppercase text-slate-400">Equipment / Order</div>
                      <div className="font-mono text-slate-800">{selectedPermit.Equnr || '—'} / {selectedPermit.Aufnr || '—'}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-mono uppercase text-slate-400">Current Shift</div>
                      <div className="font-mono text-slate-800">{selectedPermit.Shift || '—'}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-mono uppercase text-slate-400">Valid From (IST)</div>
                      <div className="font-mono text-slate-800">{formatDateTimeLabel(selectedPermit.ValidFromD, selectedPermit.ValidFromT)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-mono uppercase text-slate-400">Valid To (IST)</div>
                      <div className="font-mono text-slate-800">{formatDateTimeLabel(selectedPermit.ValidToD, selectedPermit.ValidToT)}</div>
                    </div>
                  </div>
                </div>
              )}

              {/* Shift Handovers & Permit Renewals (Separated) */}
              {selectedPermit && (() => {
                const allRows = selectedPermit._ShiftRenewal || [];
                const isHo = (s?: string | null) => ['HO_PENDING', 'HO_DONE'].includes((s || '').trim().toUpperCase());
                const hoRows = allRows.filter((r) => isHo(r.Status));
                const renRows = allRows.filter((r) => !isHo(r.Status));
                return (
                  <div className="grid grid-cols-1 gap-4">
                    {/* Shift Handovers */}
                    <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-sm space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900">Shift Handover History</h3>
                          <p className="text-[11px] text-slate-500">Issuer &amp; Area Operator shift handover sign-offs (`HO_PENDING` / `HO_DONE`).</p>
                        </div>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-cyan-50 text-cyan-800 border border-cyan-200">
                          {hoRows.length} Handovers
                        </span>
                      </div>

                      {hoRows.length === 0 ? (
                        <p className="text-xs text-slate-400 py-1">No shift handovers recorded yet.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-mono text-[10px]">
                                <th className="p-2.5">Handover #</th>
                                <th className="p-2.5">Shift</th>
                                <th className="p-2.5">Issuer Signed</th>
                                <th className="p-2.5">Area Operator Signed</th>
                                <th className="p-2.5">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {hoRows.map((r, i) => {
                                const done = (r.Status || '').trim().toUpperCase() === 'HO_DONE';
                                return (
                                  <tr key={r.RenewalNo || i} className="hover:bg-slate-50">
                                    <td className="p-2.5 font-mono text-slate-500">{r.RenewalNo || i + 1}</td>
                                    <td className="p-2.5 font-mono">
                                      {r.PreviousShift || '—'} → <span className="font-bold">{r.NewShift || '—'}</span>
                                    </td>
                                    <td className="p-2.5 font-mono text-[11px] text-slate-700">
                                      <div className="font-semibold text-slate-900">{r.IssuerSignedBy || '—'}</div>
                                      {r.IssuerSignedAt && <div className="text-[10px] text-slate-500">{formatHandoverTimestamp(r.IssuerSignedAt)}</div>}
                                    </td>
                                    <td className="p-2.5 font-mono text-[11px] text-slate-700">
                                      <div className="font-semibold text-slate-900">{r.AreaOpSignedBy || '—'}</div>
                                      {r.AreaOpSignedAt && <div className="text-[10px] text-slate-500">{formatHandoverTimestamp(r.AreaOpSignedAt)}</div>}
                                    </td>
                                    <td className="p-2.5">
                                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                                        done ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'
                                      }`}>
                                        {done ? 'HO_DONE' : r.Status || 'HO_PENDING'}
                                      </span>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {/* Permit Renewals */}
                    <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-sm space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900">Permit Renewal History (Validity Extensions)</h3>
                          <p className="text-[11px] text-slate-500">Extended shift validity periods (`RENEWED`).</p>
                        </div>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                          {renRows.length} Renewals
                        </span>
                      </div>

                      {renRows.length === 0 ? (
                        <p className="text-xs text-slate-400 py-1">No permit validity renewals recorded yet.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-mono text-[10px]">
                                <th className="p-2.5">Renewal #</th>
                                <th className="p-2.5">Shift Transition</th>
                                <th className="p-2.5">Previous → New Validity (IST)</th>
                                <th className="p-2.5">Requested By</th>
                                <th className="p-2.5">Status</th>
                                <th className="p-2.5">Reason</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {renRows.map((r, i) => (
                                <tr key={r.RenewalNo || i} className="hover:bg-slate-50">
                                  <td className="p-2.5 font-mono text-slate-500">{r.RenewalNo || i + 1}</td>
                                  <td className="p-2.5 font-mono">
                                    {r.PreviousShift || '—'} → <span className="font-bold">{r.NewShift || '—'}</span>
                                  </td>
                                  <td className="p-2.5 font-mono text-indigo-800">
                                    <span className="text-slate-400">{r.PreviousValidToD || '—'} {r.PreviousValidToT || ''}</span>
                                    <span className="mx-1 text-slate-400">→</span>
                                    <span>{r.NewValidToD ? `${r.NewValidToD} ${r.NewValidToT || ''}` : '—'}</span>
                                  </td>
                                  <td className="p-2.5 font-mono text-slate-700">{r.RequestedBy || '—'}</td>
                                  <td className="p-2.5">
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                                      {r.Status || 'RENEWED'}
                                    </span>
                                  </td>
                                  <td className="p-2.5 text-slate-600">{r.Reason || '—'}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </>
          )}
        </div>
      </div>

      {/* Shift Renewal Modal (Issuer / Admin) */}
      {selectedPermit && (
        <ShiftRenewalModal
          isOpen={showRenewalModal}
          permit={selectedPermit}
          onClose={() => setShowRenewalModal(false)}
          onRenewed={async () => {
            await Promise.all([
              refreshSelectedPermit(selectedPermit.Permit_No),
              fetchActivePermits()
            ]);
          }}
        />
      )}
    </div>
  );
};

export default ShiftHandoverWorkspace;
