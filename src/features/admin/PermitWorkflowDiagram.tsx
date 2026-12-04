import React, { useEffect, useMemo, useRef, useState } from 'react';
import { sitePermitApi } from '../../core/api/modules/sitePermit.api';
import { auditLogApi } from '../../core/api/modules/auditLog.api';
import type { AuditLogRecord, PermitDeepInsertResponse, PermitInfoRecord } from '../../core/types/ptw.types';
import { buildPlantOptions } from '../../core/ptw/plants';
import {
  buildPermitWorkflowSummary,
  type WorkflowNode,
  type WorkflowNodeStatus
} from './permitWorkflowGraph';

type DatePreset = 'TODAY' | 'LAST_7_DAYS' | 'THIS_MONTH' | 'LAST_30_DAYS' | 'ALL' | 'CUSTOM';

const STATUS_BADGE_STYLE: Record<
  WorkflowNodeStatus,
  {
    card: string;
    iconBg: string;
    pill: string;
    pillLabel: string;
    connector: string;
    dot: string;
  }
> = {
  completed: {
    card: 'bg-emerald-50/70 border-emerald-300 shadow-xs',
    iconBg: 'bg-emerald-600 text-white',
    pill: 'bg-emerald-100 text-emerald-800 border-emerald-300',
    pillLabel: 'Completed',
    connector: 'text-emerald-500',
    dot: 'bg-emerald-500'
  },
  current: {
    card: 'bg-sky-50 border-[#006398] ring-2 ring-[#006398]/25 shadow-md',
    iconBg: 'bg-[#006398] text-white',
    pill: 'bg-amber-100 text-amber-900 border-amber-300',
    pillLabel: 'Current Step',
    connector: 'text-[#006398]',
    dot: 'bg-[#006398] animate-pulse'
  },
  rejected: {
    card: 'bg-rose-50 border-rose-400 ring-2 ring-rose-500/20 shadow-md',
    iconBg: 'bg-rose-600 text-white',
    pill: 'bg-rose-100 text-rose-800 border-rose-300',
    pillLabel: 'Rejected',
    connector: 'text-rose-400',
    dot: 'bg-rose-500'
  },
  skipped: {
    card: 'bg-slate-50/60 border-dashed border-slate-300 opacity-75',
    iconBg: 'bg-slate-200 text-slate-500',
    pill: 'bg-slate-100 text-slate-500 border-slate-200',
    pillLabel: 'Skipped',
    connector: 'text-slate-300',
    dot: 'bg-slate-300'
  },
  pending: {
    card: 'bg-white border-slate-200',
    iconBg: 'bg-slate-100 text-slate-500',
    pill: 'bg-slate-100 text-slate-600 border-slate-200',
    pillLabel: 'Pending',
    connector: 'text-slate-300',
    dot: 'bg-slate-300'
  }
};

function getQueueStatusBadgeClass(status?: string): string {
  const s = (status || '').trim().toUpperCase();
  if (s === 'CLSD' || s === 'CLOS') return 'bg-slate-200 text-slate-800 border-slate-300';
  if (s === 'ACTV' || s === 'ISSU') return 'bg-emerald-100 text-emerald-800 border-emerald-300';
  if (s === 'ACCL' || s === 'AROP') return 'bg-teal-100 text-teal-800 border-teal-300';
  if (s === 'APPR' || s === 'ACCP') return 'bg-sky-100 text-[#006398] border-sky-300';
  if (s === 'INTD') return 'bg-amber-100 text-amber-800 border-amber-300';
  if (s === 'REJT' || s === 'REJC' || s === 'CANC') return 'bg-rose-100 text-rose-800 border-rose-300';
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function getDateRangeForPreset(preset: DatePreset): { from: string; to: string } {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  if (preset === 'TODAY') {
    const today = ymd(now);
    return { from: today, to: today };
  }
  if (preset === 'LAST_7_DAYS') {
    const past = new Date(now);
    past.setDate(past.getDate() - 7);
    return { from: ymd(past), to: ymd(now) };
  }
  if (preset === 'LAST_30_DAYS') {
    const past = new Date(now);
    past.setDate(past.getDate() - 30);
    return { from: ymd(past), to: ymd(now) };
  }
  if (preset === 'THIS_MONTH') {
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    return { from: ymd(first), to: ymd(now) };
  }
  return { from: '', to: '' };
}

export const PermitWorkflowDiagram: React.FC = () => {
  const initialRange = useMemo(() => getDateRangeForPreset('THIS_MONTH'), []);
  const [plant, setPlant] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [datePreset, setDatePreset] = useState<DatePreset>('THIS_MONTH');
  const [dateFrom, setDateFrom] = useState<string>(initialRange.from);
  const [dateTo, setDateTo] = useState<string>(initialRange.to);

  const [permits, setPermits] = useState<PermitInfoRecord[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [offset, setOffset] = useState<number>(0);
  const pageSize = 20;
  const [loadingList, setLoadingList] = useState<boolean>(false);

  const [selectedPermitNo, setSelectedPermitNo] = useState<string>('');
  const [selectedDetail, setSelectedDetail] = useState<PermitDeepInsertResponse | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);

  const loadPermits = async (
    targetOffset = offset,
    targetPlant = plant,
    targetStatus = statusFilter,
    targetSearch = searchTerm,
    targetFrom = dateFrom,
    targetTo = dateTo
  ) => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    setLoadingList(true);
    try {
      const list = await sitePermitApi.list({
        plant: targetPlant === 'ALL' ? '' : targetPlant,
        status: targetStatus === 'ALL' ? undefined : targetStatus,
        search: targetSearch.trim() || undefined,
        dateFrom: targetFrom || undefined,
        dateTo: targetTo || undefined,
        top: pageSize,
        skip: targetOffset,
        signal: controller.signal,
        expand: [], // Lightweight queue list: avoid redundant _WorkType expansion
        select: ['Permit_No', 'PermitType', 'Status', 'Werks', 'Arbpl', 'JobDesc', 'Erdat', 'Erzet', 'Ernam']
      });
      if (controller.signal.aborted) return;
      setPermits(list);
      setTotalCount(typeof list.totalCount === 'number' ? list.totalCount : list.length);
      setOffset(targetOffset);

      if (list.length > 0 && (!selectedPermitNo || !list.some((p) => p.Permit_No === selectedPermitNo))) {
        const firstNo = list[0].Permit_No;
        setSelectedPermitNo(firstNo);
        void loadPermitWorkflow(firstNo, false);
      } else if (list.length === 0) {
        setSelectedPermitNo('');
        setSelectedDetail(null);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError' && err?.name !== 'CanceledError') {
        console.warn('[PermitWorkflowDiagram] Failed to load permits:', err);
      }
    } finally {
      if (!controller.signal.aborted) setLoadingList(false);
    }
  };

  const loadPermitWorkflow = async (permitNo: string, forceRefresh = false) => {
    const cleanNo = permitNo.trim().toUpperCase();
    if (!cleanNo) return;
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    setLoadingDetail(true);
    setDetailError(null);
    setSelectedPermitNo(cleanNo);

    try {
      // Uses TTL caches by default; forceRefresh=true bypasses caches on explicit Refresh click
      const [detail, logs] = await Promise.all([
        sitePermitApi.read(cleanNo, controller.signal, forceRefresh),
        auditLogApi.getAuditLogs(cleanNo, controller.signal, forceRefresh).catch(() => [])
      ]);
      if (controller.signal.aborted) return;
      setSelectedDetail(detail);
      setAuditLogs(logs);
      setSelectedNodeId(null);
    } catch (err: any) {
      if (err?.name !== 'AbortError' && err?.name !== 'CanceledError') {
        setDetailError(err instanceof Error ? err.message : `Could not load permit ${cleanNo}`);
        setSelectedDetail(null);
      }
    } finally {
      if (!controller.signal.aborted) setLoadingDetail(false);
    }
  };

  // Reload whenever plant, status, or date range filters change
  useEffect(() => {
    void loadPermits(0, plant, statusFilter, searchTerm, dateFrom, dateTo);
    return () => {
      listAbortRef.current?.abort();
      detailAbortRef.current?.abort();
    };
  }, [plant, statusFilter, dateFrom, dateTo]);

  const workflow = useMemo(
    () => (selectedDetail ? buildPermitWorkflowSummary(selectedDetail, auditLogs) : null),
    [selectedDetail, auditLogs]
  );

  const activeNode: WorkflowNode | null = useMemo(() => {
    if (!workflow) return null;
    if (selectedNodeId) {
      const found = workflow.nodes.find((n) => n.id === selectedNodeId);
      if (found) return found;
    }
    return (
      workflow.nodes.find((n) => n.status === 'rejected') ||
      workflow.nodes.find((n) => n.status === 'current') ||
      workflow.nodes[workflow.nodes.length - 1] ||
      null
    );
  }, [workflow, selectedNodeId]);

  const handleApplyDatePreset = (preset: DatePreset) => {
    setDatePreset(preset);
    if (preset !== 'CUSTOM') {
      const { from, to } = getDateRangeForPreset(preset);
      setDateFrom(from);
      setDateTo(to);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchTerm.trim().toUpperCase();
    if (/^(PTW|0)\d+/i.test(q)) {
      void loadPermitWorkflow(q, false);
    }
    void loadPermits(0, plant, statusFilter, searchTerm, dateFrom, dateTo);
  };

  const handleResetFilters = () => {
    const def = getDateRangeForPreset('THIS_MONTH');
    setPlant('ALL');
    setStatusFilter('ALL');
    setSearchTerm('');
    setDatePreset('THIS_MONTH');
    setDateFrom(def.from);
    setDateTo(def.to);
    void loadPermits(0, 'ALL', 'ALL', '', def.from, def.to);
  };

  return (
    <div className="space-y-4">
      {/* Filter, Date Range & Direct Lookup Toolbar */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-xs space-y-3">
        <form onSubmit={handleSearchSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-4">
            <label className="block text-[11px] font-mono font-bold text-slate-600 uppercase mb-1">
              Permit # or Job Description
            </label>
            <div className="relative">
              <span className="material-symbols-outlined absolute left-3 top-2 text-slate-400 text-[18px]">
                search
              </span>
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="e.g. PTW0000121 or keyword..."
                className="w-full pl-9 pr-8 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    void loadPermits(0, plant, statusFilter, '', dateFrom, dateTo);
                  }}
                  className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  title="Clear search"
                >
                  <span className="material-symbols-outlined text-[16px]">close</span>
                </button>
              )}
            </div>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] font-mono font-bold text-slate-600 uppercase mb-1">
              Plant
            </label>
            <select
              value={plant}
              onChange={(e) => setPlant(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none"
            >
              {buildPlantOptions({ includeAll: true, currentWerks: plant }).map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] font-mono font-bold text-slate-600 uppercase mb-1">
              Status
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none"
            >
              <option value="ALL">All Statuses</option>
              <option value="INTD">INTD (Initiated)</option>
              <option value="CRTD">CRTD (Created)</option>
              <option value="APPR">APPR (Approved)</option>
              <option value="ACCP">ACCP (Accepted)</option>
              <option value="ACTV">ACTV (Active)</option>
              <option value="ACCL">ACCL (Acceptor Closed)</option>
              <option value="AROP">AROP (Area Cleared)</option>
              <option value="CLSD">CLSD (Closed)</option>
              <option value="REJT">REJT (Rejected)</option>
            </select>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] font-mono font-bold text-slate-600 uppercase mb-1">
              From Date
            </label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDatePreset('CUSTOM');
                setDateFrom(e.target.value);
              }}
              className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none"
            />
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] font-mono font-bold text-slate-600 uppercase mb-1">
              To Date
            </label>
            <div className="flex gap-1.5">
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDatePreset('CUSTOM');
                  setDateTo(e.target.value);
                }}
                className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-mono font-bold transition-colors cursor-pointer shrink-0"
                title="Inspect / Filter"
              >
                Go
              </button>
              <button
                type="button"
                onClick={() => {
                  void loadPermits(offset, plant, statusFilter, searchTerm, dateFrom, dateTo);
                  if (selectedPermitNo) void loadPermitWorkflow(selectedPermitNo, true);
                }}
                className="p-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer shrink-0"
                title="Force refresh live SAP data"
              >
                <span className={`material-symbols-outlined text-[18px] ${loadingList || loadingDetail ? 'animate-spin' : ''}`}>
                  refresh
                </span>
              </button>
            </div>
          </div>
        </form>

        {/* Quick Date Presets */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
            <span className="text-slate-500 font-bold mr-1 flex items-center gap-1">
              <span className="material-symbols-outlined text-[15px] text-rose-600">date_range</span>
              Created Date:
            </span>
            {(
              [
                { id: 'TODAY', label: 'Today' },
                { id: 'LAST_7_DAYS', label: 'Last 7 Days' },
                { id: 'THIS_MONTH', label: 'This Month' },
                { id: 'LAST_30_DAYS', label: 'Last 30 Days' },
                { id: 'ALL', label: 'All Dates' }
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleApplyDatePreset(p.id)}
                className={`px-2.5 py-1 rounded-lg font-bold transition-colors cursor-pointer ${
                  datePreset === p.id
                    ? 'bg-rose-600 text-white shadow-2xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleResetFilters}
            className="text-[11px] font-mono font-semibold text-slate-500 hover:text-rose-600 transition-colors cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      </div>

      {/* Main Split View: Permit Selector Queue + Visual Workflow Diagram */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Permit Queue with Pagination */}
        <div className="lg:col-span-4 xl:col-span-3 bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between">
            <span className="font-mono text-xs font-bold text-slate-700 uppercase">
              Permits ({totalCount})
            </span>
            {loadingList && (
              <span className="text-[11px] font-mono text-rose-600 animate-pulse">Syncing...</span>
            )}
          </div>
          <div className="max-h-[520px] overflow-y-auto divide-y divide-slate-100">
            {permits.length === 0 && !loadingList ? (
              <div className="p-8 text-center space-y-2">
                <span className="material-symbols-outlined text-[32px] text-slate-300">inbox</span>
                <p className="text-xs text-slate-500 font-mono">No permits match the selected date & filters.</p>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-mono font-bold cursor-pointer"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              permits.map((p) => {
                const active = p.Permit_No === selectedPermitNo;
                return (
                  <button
                    key={p.Permit_No}
                    type="button"
                    onClick={() => void loadPermitWorkflow(p.Permit_No, false)}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                      active ? 'bg-rose-50/80 border-l-4 border-l-rose-600' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-xs text-slate-900">{p.Permit_No}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${getQueueStatusBadgeClass(
                          p.Status
                        )}`}
                      >
                        {p.Status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 truncate mt-1">{p.JobDesc || 'No description'}</p>
                    <div className="flex items-center justify-between gap-2 mt-1.5 text-[10px] font-mono text-slate-400">
                      <span className="truncate">
                        {p.PermitType} · {p.Werks || '—'} / {p.Arbpl || '—'}
                      </span>
                      <span className="shrink-0">{p.Erdat || ''}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Queue Pagination */}
          {totalCount > pageSize && (
            <div className="px-3 py-2.5 border-t border-slate-100 bg-slate-50/80 flex items-center justify-between text-[11px] font-mono">
              <button
                type="button"
                disabled={offset === 0 || loadingList}
                onClick={() => void loadPermits(Math.max(0, offset - pageSize))}
                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <span className="text-slate-500">
                {offset + 1}–{Math.min(offset + permits.length, totalCount)} of {totalCount}
              </span>
              <button
                type="button"
                disabled={offset + pageSize >= totalCount || loadingList}
                onClick={() => void loadPermits(offset + pageSize)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          )}
        </div>

        {/* Right: Workflow Diagram & Step Inspector */}
        <div className="lg:col-span-8 xl:col-span-9 space-y-4">
          {loadingDetail ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center shadow-xs">
              <span className="material-symbols-outlined text-[32px] text-rose-600 animate-spin">
                progress_activity
              </span>
              <p className="mt-2 text-xs font-mono font-bold text-slate-600">
                Loading SAP lifecycle & audit timeline for {selectedPermitNo}...
              </p>
            </div>
          ) : detailError ? (
            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 text-center text-rose-800 text-xs font-mono">
              {detailError}
            </div>
          ) : !workflow ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-slate-400 text-xs font-mono">
              Select a permit on the left or enter a Permit # above to inspect its live workflow diagram.
            </div>
          ) : (
            <>
              {/* Summary Header, Progress Rail & Stepper */}
              <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="font-mono font-extrabold text-lg text-slate-900">
                        {workflow.permitNo}
                      </h2>
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-slate-100 text-slate-800 border border-slate-200">
                        {workflow.permitType}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-mono font-bold border ${getQueueStatusBadgeClass(
                          workflow.status
                        )}`}
                      >
                        {workflow.statusLabel} ({workflow.status})
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-mono mt-1">
                      Plant: <strong className="text-slate-800">{workflow.plant}</strong> · Work Center:{' '}
                      <strong className="text-slate-800">{workflow.workCenter}</strong> · Current Step:{' '}
                      <strong className="text-[#006398]">{workflow.currentStepTitle}</strong>
                      {workflow.waitMinutes > 0 && workflow.status !== 'CLSD' && workflow.status !== 'CLOS'
                        ? ` · Waiting ${workflow.waitMinutes}m`
                        : ''}
                    </p>
                  </div>

                  <div className="text-left sm:text-right font-mono">
                    <div className="text-xs font-bold text-slate-800">
                      {workflow.completedCount} / {workflow.applicableCount} Steps Completed
                    </div>
                    <div className="text-[11px] text-slate-500">{workflow.progressPercent}% Complete</div>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-500 ${
                      workflow.status === 'REJT' || workflow.status === 'CANC'
                        ? 'bg-rose-500'
                        : workflow.progressPercent === 100
                        ? 'bg-emerald-500'
                        : 'bg-[#006398]'
                    }`}
                    style={{ width: `${workflow.progressPercent}%` }}
                  />
                </div>

                {/* Compact Stepper Mini-Map */}
                <div className="flex items-center gap-1 overflow-x-auto pb-1">
                  {workflow.nodes.map((node, i) => {
                    const style = STATUS_BADGE_STYLE[node.status];
                    const isSelected = activeNode?.id === node.id;
                    return (
                      <React.Fragment key={node.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedNodeId(node.id)}
                          title={`${node.stepNo}. ${node.title} (${style.pillLabel})`}
                          className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold shrink-0 cursor-pointer transition-all ${
                            isSelected
                              ? 'border-rose-500 bg-rose-50 text-rose-900'
                              : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <span className={`w-2 h-2 rounded-full ${style.dot}`} />
                          <span>{node.stepNo}</span>
                        </button>
                        {i < workflow.nodes.length - 1 && (
                          <span className="text-slate-300 text-[10px] shrink-0">→</span>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>

              {/* Connected Workflow Flowchart */}
              <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <h3 className="font-mono text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[18px] text-rose-600">account_tree</span>
                    <span>End-to-End Permit Lifecycle Diagram</span>
                  </h3>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                    <span className="inline-flex items-center gap-1 text-emerald-700">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      Done
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#006398] font-bold">
                      <span className="w-2 h-2 rounded-full bg-[#006398] animate-pulse" />
                      Current
                    </span>
                    <span className="inline-flex items-center gap-1 text-rose-700">
                      <span className="w-2 h-2 rounded-full bg-rose-500" />
                      Rejected
                    </span>
                    <span className="inline-flex items-center gap-1 text-slate-500">
                      <span className="w-2 h-2 rounded-full bg-slate-300" />
                      Pending/Skipped
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {workflow.nodes.map((node, idx) => {
                    const style = STATUS_BADGE_STYLE[node.status];
                    const isSelected = activeNode?.id === node.id;
                    const hasNext = idx < workflow.nodes.length - 1;
                    return (
                      <div key={node.id} className="flex items-stretch gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedNodeId(node.id)}
                          className={`flex-1 text-left p-3.5 rounded-xl border transition-all cursor-pointer ${style.card} ${
                            isSelected ? 'ring-2 ring-rose-500/40' : 'hover:shadow-sm'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${style.iconBg}`}>
                                <span className="material-symbols-outlined text-[18px]">
                                  {node.status === 'completed'
                                    ? 'check'
                                    : node.status === 'rejected'
                                    ? 'close'
                                    : node.icon}
                                </span>
                              </div>
                              <div>
                                <div className="text-[10px] font-mono text-slate-400 font-bold">
                                  STEP {node.stepNo}
                                </div>
                                <div className="text-xs font-bold text-slate-900 leading-tight">
                                  {node.title}
                                </div>
                              </div>
                            </div>

                            <span className={`px-2 py-0.5 rounded-full border text-[10px] font-mono font-bold shrink-0 ${style.pill}`}>
                              {style.pillLabel}
                            </span>
                          </div>

                          <div className="mt-2.5 space-y-0.5 text-[11px] font-mono text-slate-600">
                            <div className="text-slate-500 truncate">{node.roleLabel}</div>
                            {node.actor && (
                              <div className="font-bold text-slate-800 truncate">
                                Actor: {node.actor}
                              </div>
                            )}
                            {node.timestamp && (
                              <div className="text-[10px] text-slate-500 truncate">
                                {node.timestamp}
                              </div>
                            )}
                            {node.detail && (
                              <div className="text-[10px] text-slate-600 truncate pt-0.5">
                                {node.detail}
                              </div>
                            )}
                          </div>
                        </button>

                        {hasNext && (
                          <div className={`hidden xl:flex items-center justify-center shrink-0 ${style.connector}`}>
                            <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Selected Step Detail Inspector */}
              {activeNode && (
                <div className="bg-slate-900 text-slate-100 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-mono">
                      <span className="text-rose-400 font-bold">STEP {activeNode.stepNo}</span>
                      <span className="text-slate-500">·</span>
                      <span className="font-bold text-white">{activeNode.title}</span>
                      <span className="text-slate-400">({activeNode.roleLabel})</span>
                    </div>
                    <p className="text-xs text-slate-300 font-sans">
                      {activeNode.detail || 'No additional remarks recorded.'}
                      {activeNode.comment ? ` — "${activeNode.comment}"` : ''}
                    </p>
                  </div>
                  <div className="text-left sm:text-right font-mono text-[11px] text-slate-300 shrink-0">
                    <div>{activeNode.actor ? `Signed/By: ${activeNode.actor}` : 'Awaiting Actor'}</div>
                    <div className="text-slate-400">{activeNode.timestamp || 'Timestamp Pending'}</div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
