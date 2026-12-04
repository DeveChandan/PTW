import React, { useEffect, useState } from 'react';
import { getPermitValidityState, type PermitValidityState } from '../../core/ptw/siteProcedure';

/**
 * Shared live clock hook (refreshes every 60s) so open approval/closure screens
 * immediately reflect when a permit's validity window ends.
 */
export function useLiveNowMs(intervalMs = 60_000): number {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return nowMs;
}

export type ValidityQueueFilter = 'ALL' | 'VALID_ONLY' | 'EXPIRED_ONLY';

export function matchesValidityFilter(
  permit: { ValidToD?: string | null; ValidToT?: string | null; Status?: string | null },
  filter: ValidityQueueFilter,
  nowMs: number
): boolean {
  if (filter === 'ALL') return true;
  const expired = getPermitValidityState(permit, nowMs).isExpired;
  return filter === 'EXPIRED_ONLY' ? expired : !expired;
}

export const PermitValidityBadge: React.FC<{
  validity: PermitValidityState;
  mode?: 'lock' | 'overdue';
}> = ({ validity, mode = 'lock' }) => {
  if (validity.severity === 'unknown' || validity.severity === 'valid') return null;

  if (validity.isExpired) {
    const isOverdue = mode === 'overdue';
    return (
      <span
        title={`Permit validity ended at ${validity.validToLabel}`}
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[9px] font-bold border ${
          isOverdue
            ? 'bg-amber-100 text-amber-900 border-amber-300'
            : 'bg-rose-100 text-rose-800 border-rose-300'
        }`}
      >
        <span className="material-symbols-outlined text-[11px]">
          {isOverdue ? 'schedule' : 'event_busy'}
        </span>
        <span>{isOverdue ? 'Overdue · Validity Ended' : 'Validity Ended'}</span>
      </span>
    );
  }

  return (
    <span
      title={`Permit validity ends at ${validity.validToLabel}`}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[9px] font-bold bg-amber-50 text-amber-800 border border-amber-200"
    >
      <span className="material-symbols-outlined text-[11px]">hourglass_bottom</span>
      <span>{validity.label}</span>
    </span>
  );
};

export const PermitValidityBanner: React.FC<{
  validity: PermitValidityState;
  mode?: 'lock' | 'overdue';
  blockedActionLabel?: string;
}> = ({ validity, mode = 'lock', blockedActionLabel = 'Approval / Activation' }) => {
  if (!validity.isExpired && !validity.isExpiringSoon) return null;

  if (validity.isExpired && mode === 'overdue') {
    return (
      <div
        role="status"
        className="p-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs flex items-start gap-2.5 shadow-2xs"
      >
        <span className="material-symbols-outlined text-amber-700 text-[18px] shrink-0 mt-0.5">
          warning
        </span>
        <div>
          <div className="font-bold flex flex-wrap items-center gap-2">
            <span>Overdue / Validity Ended</span>
            <span className="px-2 py-0.5 rounded-full bg-amber-200/80 text-amber-900 font-mono text-[10px]">
              {validity.label}
            </span>
          </div>
          <p className="text-[11px] text-amber-800 mt-0.5">
            Permit validity ended on <strong>{validity.validToLabel}</strong>. Closure remains enabled so this active permit can be safely handed over and closed out.
          </p>
        </div>
      </div>
    );
  }

  if (validity.isExpired) {
    return (
      <div
        role="alert"
        className="p-3 rounded-xl border border-rose-300 bg-rose-50 text-rose-950 text-xs flex items-start gap-2.5 shadow-2xs"
      >
        <span className="material-symbols-outlined text-rose-600 text-[18px] shrink-0 mt-0.5">
          event_busy
        </span>
        <div>
          <div className="font-bold flex flex-wrap items-center gap-2">
            <span>Permit Validity Ended — {blockedActionLabel} Locked</span>
            <span className="px-2 py-0.5 rounded-full bg-rose-200/80 text-rose-900 font-mono text-[10px]">
              {validity.label}
            </span>
          </div>
          <p className="text-[11px] text-rose-800 mt-0.5">
            Validity window ended on <strong>{validity.validToLabel}</strong>. All approval, activation, and rejection actions are locked for this expired permit.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-2.5 rounded-xl border border-amber-200 bg-amber-50/70 text-amber-900 text-xs flex items-center gap-2">
      <span className="material-symbols-outlined text-amber-600 text-[18px] shrink-0">
        hourglass_bottom
      </span>
      <span>
        <strong>Validity Expiring Soon:</strong> {validity.label} (ends at{' '}
        <span className="font-mono">{validity.validToLabel}</span>).
      </span>
    </div>
  );
};
