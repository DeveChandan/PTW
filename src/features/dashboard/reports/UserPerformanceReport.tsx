import React, { useMemo, useState } from 'react';
import {
  computeUserCreatorPerformance,
  computeUserSignerPerformance,
  exportToCSV,
  formatDurationMinutes,
  getPermitTypeMeta,
  type ReportRecord,
  type UserPermitCreatorStats,
  type UserSignerPerformanceStats,
} from './reportConstants';

export interface UserPerformanceReportProps {
  records: ReportRecord[];
  onDrillDownUser?: (title: string, records: ReportRecord[]) => void;
}

type RoleMode = 'creators' | 'signers';
type CreatorSortKey = 'created' | 'highRisk' | 'rejectionRate' | 'avgApprovalTat' | 'userId';
type SignerSortKey = 'totalActions' | 'approved' | 'issued' | 'avgResponse' | 'userId';

/**
 * Displays SAP User ID-wise permit creation counts and role-based workflow performance analytics.
 */
export const UserPerformanceReport: React.FC<UserPerformanceReportProps> = ({
  records,
  onDrillDownUser,
}) => {
  const [roleMode, setRoleMode] = useState<RoleMode>('creators');
  const [searchQuery, setSearchQuery] = useState('');
  const [creatorSort, setCreatorSort] = useState<CreatorSortKey>('created');
  const [signerSort, setSignerSort] = useState<SignerSortKey>('totalActions');

  const creatorStats = useMemo(() => computeUserCreatorPerformance(records), [records]);
  const signerStats = useMemo(() => computeUserSignerPerformance(records), [records]);

  const totalPermits = useMemo(
    () => records.filter((r) => r.category === 'permit').length,
    [records]
  );

  const filteredCreators = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base = q
      ? creatorStats.filter(
          (u) =>
            u.userId.toLowerCase().includes(q) ||
            u.displayName.toLowerCase().includes(q) ||
            (u.topCategory && u.topCategory.toLowerCase().includes(q))
        )
      : creatorStats;

    return [...base].sort((a, b) => {
      switch (creatorSort) {
        case 'highRisk':
          return b.highRiskCount - a.highRiskCount || b.totalCreated - a.totalCreated;
        case 'rejectionRate':
          return b.rejectionRatePct - a.rejectionRatePct || b.rejectedCount - a.rejectedCount;
        case 'avgApprovalTat': {
          const aVal = a.avgApprovalTatMin ?? Number.MAX_SAFE_INTEGER;
          const bVal = b.avgApprovalTatMin ?? Number.MAX_SAFE_INTEGER;
          return aVal - bVal || b.totalCreated - a.totalCreated;
        }
        case 'userId':
          return a.userId.localeCompare(b.userId);
        case 'created':
        default:
          return b.totalCreated - a.totalCreated || b.highRiskCount - a.highRiskCount;
      }
    });
  }, [creatorStats, searchQuery, creatorSort]);

  const filteredSigners = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base = q
      ? signerStats.filter(
          (u) => u.userId.toLowerCase().includes(q) || u.displayName.toLowerCase().includes(q)
        )
      : signerStats;

    return [...base].sort((a, b) => {
      switch (signerSort) {
        case 'approved':
          return b.approvedCount - a.approvedCount || b.totalActions - a.totalActions;
        case 'issued':
          return b.issuedCount - a.issuedCount || b.totalActions - a.totalActions;
        case 'avgResponse': {
          const aVal = a.avgResponseMin ?? Number.MAX_SAFE_INTEGER;
          const bVal = b.avgResponseMin ?? Number.MAX_SAFE_INTEGER;
          return aVal - bVal || b.totalActions - a.totalActions;
        }
        case 'userId':
          return a.userId.localeCompare(b.userId);
        case 'totalActions':
        default:
          return b.totalActions - a.totalActions || b.approvedCount - a.approvedCount;
      }
    });
  }, [signerStats, searchQuery, signerSort]);

  const summary = useMemo(() => {
    const namedCreators = creatorStats.filter((c) => c.userId !== 'UNASSIGNED');
    const topCreator = namedCreators[0] || creatorStats[0] || null;
    const fastestApprovalCreator =
      [...namedCreators]
        .filter((c) => c.avgApprovalTatMin !== null)
        .sort((a, b) => (a.avgApprovalTatMin ?? 0) - (b.avgApprovalTatMin ?? 0))[0] || null;
    const highestRejectionUser =
      [...namedCreators]
        .filter((c) => c.rejectedCount > 0)
        .sort((a, b) => b.rejectionRatePct - a.rejectionRatePct || b.rejectedCount - a.rejectedCount)[0] || null;
    const totalSignOffs = signerStats.reduce((sum, s) => sum + s.totalActions, 0);

    return {
      activeCreatorCount: namedCreators.length,
      topCreator,
      fastestApprovalCreator,
      highestRejectionUser,
      activeSignerCount: signerStats.length,
      totalSignOffs,
    };
  }, [creatorStats, signerStats]);

  const handleExportCsv = () => {
    if (roleMode === 'creators') {
      const rows = filteredCreators.map((u: UserPermitCreatorStats) => [
        u.userId,
        u.displayName,
        u.totalCreated,
        `${u.sharePct}%`,
        u.highRiskCount,
        u.coldWorkCount,
        u.activeCount,
        u.pendingCount,
        u.closedCount,
        u.rejectedCount,
        `${u.rejectionRatePct}%`,
        u.overdueCount,
        u.avgApprovalTatMin !== null ? formatDurationMinutes(u.avgApprovalTatMin) : 'Unmeasured',
        u.avgTotalTatMin !== null ? formatDurationMinutes(u.avgTotalTatMin) : 'Unmeasured',
        u.compliancePct !== null ? `${u.compliancePct}%` : 'N/A',
        u.topCategory || '—',
        u.lastCreatedDate || '—',
      ]);
      exportToCSV(
        'user_permit_creation_performance.csv',
        [
          'User ID',
          'Display Name',
          'Permits Created',
          'Share %',
          'High Risk',
          'Cold Work',
          'Active',
          'Pending',
          'Closed',
          'Rejected',
          'Rejection %',
          'Overdue',
          'Avg Approval TAT',
          'Avg Total Cycle TAT',
          'LOTO/Gas Compliance',
          'Primary Work Type',
          'Last Created Date',
        ],
        rows
      );
      return;
    }

    const rows = filteredSigners.map((u: UserSignerPerformanceStats) => [
      u.userId,
      u.displayName,
      u.totalActions,
      u.verifiedCount,
      u.approvedCount,
      u.issuedCount,
      u.highRiskHandledCount,
      u.avgResponseMin !== null ? formatDurationMinutes(u.avgResponseMin) : 'Unmeasured',
    ]);
    exportToCSV(
      'user_signer_performance.csv',
      [
        'User ID',
        'Display Name',
        'Total Sign-offs',
        'Verified',
        'Approved',
        'Issued',
        'High Risk Permits Handled',
        'Avg Response Time',
      ],
      rows
    );
  };

  if (totalPermits === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white px-5 py-14 text-center">
        <span className="material-symbols-outlined text-[40px] text-slate-300 mb-2">group_off</span>
        <h3 className="text-base font-bold text-slate-800">No Permit Records in Selected Window</h3>
        <p className="mt-1 max-w-md text-xs sm:text-sm text-slate-500">
          Expand the date range or change the Plant filter above to analyze User ID creation counts and performance.
        </p>
      </div>
    );
  }

  const topChartRows = roleMode === 'creators' ? filteredCreators.slice(0, 8) : filteredSigners.slice(0, 8);
  const maxBarValue =
    roleMode === 'creators'
      ? Math.max(1, ...(topChartRows as UserPermitCreatorStats[]).map((r) => r.totalCreated))
      : Math.max(1, ...(topChartRows as UserSignerPerformanceStats[]).map((r) => r.totalActions));

  return (
    <section className="space-y-5">
      {/* 1. User Performance KPI Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>Active Creators</span>
            <span className="material-symbols-outlined text-[18px] text-[#006398]">group</span>
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-3xl font-display font-black text-slate-900">
              {summary.activeCreatorCount}
            </span>
            <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-sky-50 text-[#006398] border border-sky-200">
              {totalPermits} permits
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Unique SAP User IDs raising permits in this period
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>Top Permit Creator</span>
            <span className="material-symbols-outlined text-[18px] text-emerald-600">leaderboard</span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-xl font-mono font-black text-slate-900 truncate">
              {summary.topCreator ? summary.topCreator.userId : '—'}
            </span>
            {summary.topCreator && (
              <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 shrink-0">
                {summary.topCreator.totalCreated} ({summary.topCreator.sharePct}%)
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500 truncate">
            {summary.topCreator
              ? `${summary.topCreator.highRiskCount} high-risk · ${summary.topCreator.closedCount} closed`
              : 'No creator IDs tagged'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>Fastest Avg Approval</span>
            <span className="material-symbols-outlined text-[18px] text-amber-600">speed</span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-xl font-mono font-black text-slate-900 truncate">
              {summary.fastestApprovalCreator ? summary.fastestApprovalCreator.userId : 'Unmeasured'}
            </span>
            {summary.fastestApprovalCreator && summary.fastestApprovalCreator.avgApprovalTatMin !== null && (
              <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                {formatDurationMinutes(summary.fastestApprovalCreator.avgApprovalTatMin)}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {summary.fastestApprovalCreator
              ? `Measured across ${summary.fastestApprovalCreator.measuredApprovalCount} permit(s)`
              : 'Requires measured approval timestamps'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>Approvers &amp; Signers</span>
            <span className="material-symbols-outlined text-[18px] text-indigo-600">verified_user</span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-3xl font-display font-black text-slate-900">
              {summary.activeSignerCount}
            </span>
            <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200">
              {summary.totalSignOffs} sign-offs
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 truncate">
            {summary.highestRejectionUser
              ? `Highest rej: ${summary.highestRejectionUser.userId} (${summary.highestRejectionUser.rejectionRatePct}%)`
              : 'Verified, Approved & Issued signers'}
          </p>
        </div>
      </div>

      {/* 2. Role Switcher & Controls Bar */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-3.5 sm:p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {/* Role Switch */}
        <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200/80 self-start">
          <button
            type="button"
            onClick={() => setRoleMode('creators')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all inline-flex items-center gap-1.5 cursor-pointer ${
              roleMode === 'creators'
                ? 'bg-[#006398] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span className="material-symbols-outlined text-[15px]">edit_document</span>
            <span>Permit Creators ({creatorStats.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setRoleMode('signers')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all inline-flex items-center gap-1.5 cursor-pointer ${
              roleMode === 'signers'
                ? 'bg-[#006398] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span className="material-symbols-outlined text-[15px]">draw</span>
            <span>Approvers &amp; Signers ({signerStats.length})</span>
          </button>
        </div>

        {/* Search + Sort + Export */}
        <div className="flex flex-wrap items-center gap-2 flex-1 lg:justify-end">
          <div className="relative min-w-[200px] sm:min-w-[240px]">
            <span className="material-symbols-outlined text-[16px] text-slate-400 absolute left-2.5 top-2 pointer-events-none">
              person_search
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter User ID or name..."
              aria-label="Search user IDs"
              className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:bg-white focus:border-[#006398] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                title="Clear filter"
              >
                <span className="material-symbols-outlined text-[15px]">cancel</span>
              </button>
            )}
          </div>

          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
            <span className="text-[10px] font-bold uppercase text-slate-400">Sort:</span>
            {roleMode === 'creators' ? (
              <select
                value={creatorSort}
                onChange={(e) => setCreatorSort(e.target.value as CreatorSortKey)}
                className="bg-transparent font-semibold text-slate-800 text-xs focus:outline-none cursor-pointer"
              >
                <option value="created">Permits Created (High → Low)</option>
                <option value="highRisk">High Risk Count</option>
                <option value="rejectionRate">Rejection Rate %</option>
                <option value="avgApprovalTat">Fastest Avg Approval</option>
                <option value="userId">User ID (A → Z)</option>
              </select>
            ) : (
              <select
                value={signerSort}
                onChange={(e) => setSignerSort(e.target.value as SignerSortKey)}
                className="bg-transparent font-semibold text-slate-800 text-xs focus:outline-none cursor-pointer"
              >
                <option value="totalActions">Total Sign-offs (High → Low)</option>
                <option value="approved">Approved Count</option>
                <option value="issued">Issued Count</option>
                <option value="avgResponse">Fastest Response Time</option>
                <option value="userId">User ID (A → Z)</option>
              </select>
            )}
          </label>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#006398] hover:text-[#006398] hover:bg-sky-50/40 transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined text-[15px]">download</span>
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* 3. Visual Ranking Bar Chart (Top 8 User IDs) */}
      {topChartRows.length > 0 && (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {roleMode === 'creators'
                  ? 'User ID Permit Creation Volume (Top 8)'
                  : 'Approver & Signer Workload Ranking (Top 8)'}
              </h3>
              <p className="text-xs text-slate-500">
                Click any user bar or table row to inspect all underlying permits
              </p>
            </div>
            {roleMode === 'creators' && (
              <div className="flex items-center gap-3 text-[11px] font-mono text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" />
                  High Risk
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#006398] inline-block" />
                  Standard / Cold
                </span>
              </div>
            )}
          </div>

          <div className="space-y-2">
            {roleMode === 'creators'
              ? (topChartRows as UserPermitCreatorStats[]).map((u) => {
                  const totalWidthPct = Math.max(4, Math.round((u.totalCreated / maxBarValue) * 100));
                  const highRiskPct = u.totalCreated > 0 ? Math.round((u.highRiskCount / u.totalCreated) * 100) : 0;
                  return (
                    <button
                      key={u.userId}
                      type="button"
                      onClick={() => onDrillDownUser?.(`Permits Created by ${u.userId}`, u.records)}
                      className="w-full text-left group flex items-center gap-3 p-1.5 rounded-xl hover:bg-sky-50/50 transition-colors cursor-pointer"
                    >
                      <div className="w-32 sm:w-44 shrink-0 truncate">
                        <span className="font-mono font-bold text-xs text-slate-800 group-hover:text-[#006398]">
                          {u.userId}
                        </span>
                        {u.displayName !== u.userId && (
                          <span className="block text-[10px] text-slate-400 truncate">
                            {u.displayName}
                          </span>
                        )}
                      </div>
                      <div className="flex-1 h-5 bg-slate-100 rounded-full overflow-hidden p-0.5">
                        <div
                          className="h-full rounded-full overflow-hidden flex transition-all duration-300"
                          style={{ width: `${totalWidthPct}%` }}
                        >
                          {highRiskPct > 0 && (
                            <div
                              className="h-full bg-amber-500"
                              style={{ width: `${highRiskPct}%` }}
                              title={`${u.highRiskCount} High Risk`}
                            />
                          )}
                          <div
                            className="h-full bg-[#006398] flex-1"
                            title={`${u.totalCreated - u.highRiskCount} Standard`}
                          />
                        </div>
                      </div>
                      <div className="w-28 shrink-0 text-right font-mono text-xs">
                        <span className="font-bold text-slate-900">{u.totalCreated}</span>
                        <span className="text-slate-400 text-[11px] ml-1">({u.sharePct}%)</span>
                      </div>
                    </button>
                  );
                })
              : (topChartRows as UserSignerPerformanceStats[]).map((u) => {
                  const widthPct = Math.max(4, Math.round((u.totalActions / maxBarValue) * 100));
                  return (
                    <button
                      key={u.userId}
                      type="button"
                      onClick={() => onDrillDownUser?.(`Permits Signed by ${u.userId}`, u.records)}
                      className="w-full text-left group flex items-center gap-3 p-1.5 rounded-xl hover:bg-sky-50/50 transition-colors cursor-pointer"
                    >
                      <div className="w-32 sm:w-44 shrink-0 truncate">
                        <span className="font-mono font-bold text-xs text-slate-800 group-hover:text-[#006398]">
                          {u.userId}
                        </span>
                        {u.displayName !== u.userId && (
                          <span className="block text-[10px] text-slate-400 truncate">
                            {u.displayName}
                          </span>
                        )}
                      </div>
                      <div className="flex-1 h-5 bg-slate-100 rounded-full overflow-hidden p-0.5">
                        <div
                          className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                      <div className="w-36 shrink-0 text-right font-mono text-xs">
                        <span className="font-bold text-slate-900">{u.totalActions} actions</span>
                        <span className="text-slate-400 text-[10px] ml-1">
                          ({u.records.length} PTW)
                        </span>
                      </div>
                    </button>
                  );
                })}
          </div>
        </div>
      )}

      {/* 4. Detailed User Performance Table */}
      <div className="rounded-2xl border border-slate-200/90 bg-white shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          {roleMode === 'creators' ? (
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/90 font-mono text-[11px] text-slate-600">
                  <th className="py-3 px-3.5">User ID (Ernam)</th>
                  <th className="py-3 px-3 text-right">Created</th>
                  <th className="py-3 px-3 text-center">Risk Mix</th>
                  <th className="py-3 px-3 text-center">Active</th>
                  <th className="py-3 px-3 text-center">Pending</th>
                  <th className="py-3 px-3 text-center">Closed</th>
                  <th className="py-3 px-3 text-center">Rejected</th>
                  <th className="py-3 px-3 text-center">Overdue</th>
                  <th className="py-3 px-3 text-right">Avg Approval</th>
                  <th className="py-3 px-3 text-center">Prep Compliance</th>
                  <th className="py-3 px-3.5 text-right">Records</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCreators.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-10 text-center text-slate-400">
                      No matching User IDs found.
                    </td>
                  </tr>
                ) : (
                  filteredCreators.map((u) => {
                    const topMeta = u.topCategory ? getPermitTypeMeta(u.topCategory) : null;
                    return (
                      <tr
                        key={u.userId}
                        onClick={() => onDrillDownUser?.(`Permits Created by ${u.userId}`, u.records)}
                        className="hover:bg-sky-50/40 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-3.5">
                          <div className="flex items-center gap-2">
                            <span className="w-7 h-7 rounded-lg bg-[#006398]/10 text-[#006398] font-mono font-bold text-[11px] flex items-center justify-center shrink-0">
                              {u.userId.slice(0, 2)}
                            </span>
                            <div className="min-w-0">
                              <span className="font-mono font-bold text-slate-900 block">
                                {u.userId}
                              </span>
                              <span className="text-[10px] text-slate-400 block truncate max-w-[180px]">
                                {u.displayName !== u.userId ? u.displayName : u.lastCreatedDate ? `Last: ${u.lastCreatedDate}` : 'SAP User'}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono">
                          <span className="font-bold text-slate-900 text-sm">{u.totalCreated}</span>
                          <span className="block text-[10px] text-slate-400">{u.sharePct}% share</span>
                        </td>
                        <td className="py-3 px-3 text-center font-mono whitespace-nowrap">
                          {u.highRiskCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 font-bold text-[10px] mr-1">
                              {u.highRiskCount} HR
                            </span>
                          )}
                          {topMeta && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">
                              Top: {topMeta.code}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center font-mono font-bold text-emerald-700">
                          {u.activeCount}
                        </td>
                        <td className="py-3 px-3 text-center font-mono font-semibold text-indigo-700">
                          {u.pendingCount}
                        </td>
                        <td className="py-3 px-3 text-center font-mono text-slate-700">
                          {u.closedCount}
                        </td>
                        <td className="py-3 px-3 text-center font-mono whitespace-nowrap">
                          {u.rejectedCount > 0 ? (
                            <span className="px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-[10px]">
                              {u.rejectedCount} ({u.rejectionRatePct}%)
                            </span>
                          ) : (
                            <span className="text-slate-300">0</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center font-mono">
                          {u.overdueCount > 0 ? (
                            <span className="px-1.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-bold text-[10px]">
                              {u.overdueCount}
                            </span>
                          ) : (
                            <span className="text-slate-300">0</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                          {u.avgApprovalTatMin !== null ? (
                            <span className="font-semibold text-slate-800">
                              {formatDurationMinutes(u.avgApprovalTatMin)}
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400">Unmeasured</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center font-mono">
                          {u.compliancePct !== null ? (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                u.compliancePct >= 90
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : u.compliancePct >= 70
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {u.compliancePct}%
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400">N/A</span>
                          )}
                        </td>
                        <td className="py-3 px-3.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDrillDownUser?.(`Permits Created by ${u.userId}`, u.records);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-[#006398]/10 hover:bg-[#006398] text-[#006398] hover:text-white font-semibold text-[11px] transition-colors cursor-pointer"
                          >
                            View {u.totalCreated}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/90 font-mono text-[11px] text-slate-600">
                  <th className="py-3 px-3.5">User ID (Approver / Signer)</th>
                  <th className="py-3 px-3 text-right">Total Sign-offs</th>
                  <th className="py-3 px-3 text-center">Verified</th>
                  <th className="py-3 px-3 text-center">Approved</th>
                  <th className="py-3 px-3 text-center">Issued</th>
                  <th className="py-3 px-3 text-center">High-Risk Permits</th>
                  <th className="py-3 px-3 text-right">Avg Response Time</th>
                  <th className="py-3 px-3.5 text-right">Records</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSigners.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-400">
                      No signer sign-offs recorded in this period.
                    </td>
                  </tr>
                ) : (
                  filteredSigners.map((u) => (
                    <tr
                      key={u.userId}
                      onClick={() => onDrillDownUser?.(`Permits Signed by ${u.userId}`, u.records)}
                      className="hover:bg-sky-50/40 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-3.5">
                        <div className="flex items-center gap-2">
                          <span className="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-800 font-mono font-bold text-[11px] flex items-center justify-center shrink-0">
                            {u.userId.slice(0, 2)}
                          </span>
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-slate-900 block">
                              {u.userId}
                            </span>
                            {u.displayName !== u.userId && (
                              <span className="text-[10px] text-slate-400 block truncate max-w-[200px]">
                                {u.displayName}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 text-sm">
                        {u.totalActions}
                      </td>
                      <td className="py-3 px-3 text-center font-mono text-sky-700 font-semibold">
                        {u.verifiedCount}
                      </td>
                      <td className="py-3 px-3 text-center font-mono text-emerald-700 font-semibold">
                        {u.approvedCount}
                      </td>
                      <td className="py-3 px-3 text-center font-mono text-indigo-700 font-semibold">
                        {u.issuedCount}
                      </td>
                      <td className="py-3 px-3 text-center font-mono">
                        {u.highRiskHandledCount > 0 ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-[10px]">
                            {u.highRiskHandledCount}
                          </span>
                        ) : (
                          <span className="text-slate-300">0</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                        {u.avgResponseMin !== null ? (
                          <span className="font-semibold text-slate-800">
                            {formatDurationMinutes(u.avgResponseMin)}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400">Unmeasured</span>
                        )}
                      </td>
                      <td className="py-3 px-3.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDrillDownUser?.(`Permits Signed by ${u.userId}`, u.records);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#006398]/10 hover:bg-[#006398] text-[#006398] hover:text-white font-semibold text-[11px] transition-colors cursor-pointer"
                        >
                          View {u.records.length}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </section>
  );
};

export default UserPerformanceReport;
