import React, { useEffect, useRef, useState } from 'react';
import { useNetworkStatus } from '../hooks/useNetworkStatus';

export interface OfflineNotificationBannerProps {
  pendingOutboxCount?: number;
  isSyncingOutbox?: boolean;
  onOpenOutbox?: () => void;
  onSyncOutbox?: () => void;
}

export const OfflineNotificationBanner: React.FC<OfflineNotificationBannerProps> = ({
  pendingOutboxCount = 0,
  isSyncingOutbox = false,
  onOpenOutbox,
  onSyncOutbox
}) => {
  const { isOnline, isSapReachable, wentOfflineAt, justReconnected, checkConnection } = useNetworkStatus();
  const isConnected = isOnline && isSapReachable;
  const [isCollapsedOnScroll, setIsCollapsedOnScroll] = useState(false);
  const lastScrollYRef = useRef<number>(typeof window !== 'undefined' ? window.scrollY : 0);
  const ignoreScrollUntilRef = useRef<number>(0);

  useEffect(() => {
    if (justReconnected) {
      setIsCollapsedOnScroll(false);
    }
  }, [justReconnected]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let ticking = false;

    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        ticking = false;
        const now = Date.now();
        const currentY = Math.max(0, window.scrollY);
        if (now < ignoreScrollUntilRef.current) {
          lastScrollYRef.current = currentY;
          return;
        }
        const delta = currentY - lastScrollYRef.current;

        if (currentY <= 16) {
          setIsCollapsedOnScroll(false);
          lastScrollYRef.current = currentY;
          return;
        }

        if (delta > 10 && currentY > 36) {
          setIsCollapsedOnScroll((prev) => {
            if (!prev) ignoreScrollUntilRef.current = now + 200;
            return true;
          });
          lastScrollYRef.current = currentY;
        } else if (delta < -10) {
          setIsCollapsedOnScroll((prev) => {
            if (prev) ignoreScrollUntilRef.current = now + 200;
            return false;
          });
          lastScrollYRef.current = currentY;
        }
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  if (isConnected && !justReconnected && pendingOutboxCount === 0) {
    return null;
  }

  const wrapCollapsible = (content: React.ReactNode) => (
    <div
      className={`overflow-hidden transition-all duration-300 ease-out ${
        isCollapsedOnScroll ? 'max-h-0 opacity-0 pointer-events-none' : 'max-h-32 opacity-100'
      }`}
      aria-hidden={isCollapsedOnScroll}
    >
      {content}
    </div>
  );

  if (isConnected && justReconnected) {
    return wrapCollapsible(
      <aside aria-label="Reconnection Notice" className="bg-emerald-600 text-white text-xs px-4 py-2 flex items-center justify-between shadow-md relative z-50">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 max-w-7xl mx-auto w-full">
          <div className="flex items-center gap-2.5">
            <span className="material-symbols-outlined text-[18px]">cloud_done</span>
            <span className="font-medium">
              <strong>Connection Restored:</strong> You are back online.{' '}
              {pendingOutboxCount > 0
                ? `${pendingOutboxCount} queued permit(s) ready to sync to SAP.`
                : 'SAP Gateway requests will now process normally.'}
            </span>
          </div>
          {pendingOutboxCount > 0 && (
            <div className="flex items-center gap-2">
              {onSyncOutbox && (
                <button
                  type="button"
                  disabled={isSyncingOutbox}
                  onClick={onSyncOutbox}
                  className="px-2.5 py-1 bg-white text-emerald-800 hover:bg-emerald-50 rounded text-[11px] font-bold flex items-center gap-1 disabled:opacity-60"
                >
                  <span className={`material-symbols-outlined text-[14px] ${isSyncingOutbox ? 'animate-spin' : ''}`}>
                    {isSyncingOutbox ? 'sync' : 'send'}
                  </span>
                  <span>{isSyncingOutbox ? 'Syncing...' : `Sync Queued (${pendingOutboxCount})`}</span>
                </button>
              )}
              {onOpenOutbox && (
                <button
                  type="button"
                  onClick={onOpenOutbox}
                  className="px-2.5 py-1 bg-emerald-800/70 hover:bg-emerald-900 text-white rounded text-[11px] font-medium"
                >
                  Open Outbox
                </button>
              )}
            </div>
          )}
        </div>
      </aside>
    );
  }

  if (isConnected && pendingOutboxCount > 0) {
    return wrapCollapsible(
      <aside aria-label="Queued Offline Permits Notice" className="bg-sky-700 text-white text-xs px-4 py-2 shadow-md relative z-50">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[18px]">schedule</span>
            <span className="font-medium">
              <strong>{pendingOutboxCount}</strong> offline permit(s) waiting in your outbox for SAP sync.
            </span>
          </div>
          <div className="flex items-center gap-2">
            {onSyncOutbox && (
              <button
                type="button"
                disabled={isSyncingOutbox}
                onClick={onSyncOutbox}
                className="px-2.5 py-1 bg-white text-sky-900 hover:bg-sky-50 rounded text-[11px] font-bold flex items-center gap-1 disabled:opacity-60"
              >
                <span className={`material-symbols-outlined text-[14px] ${isSyncingOutbox ? 'animate-spin' : ''}`}>
                  {isSyncingOutbox ? 'sync' : 'send'}
                </span>
                <span>{isSyncingOutbox ? 'Syncing...' : 'Sync Now'}</span>
              </button>
            )}
            {onOpenOutbox && (
              <button
                type="button"
                onClick={onOpenOutbox}
                className="px-2.5 py-1 bg-sky-900/70 hover:bg-sky-950 text-white rounded text-[11px] font-medium"
              >
                View Outbox
              </button>
            )}
          </div>
        </div>
      </aside>
    );
  }

  const formatOfflineTime = (date: Date | null) => {
    if (!date) return 'just now';
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  };

  return wrapCollapsible(
    <aside aria-label="Offline Mode Warning" className="bg-amber-600 text-white text-xs px-4 py-2.5 shadow-lg border-b border-amber-700/50 relative z-50">
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="material-symbols-outlined text-[20px] animate-pulse text-amber-200">
            cloud_off
          </span>
          <div>
            <span className="font-bold tracking-wide uppercase text-[11px] bg-amber-800/80 px-2 py-0.5 rounded mr-2">
              Offline Mode
            </span>
            <span className="font-medium">
              SAP connection offline at {formatOfflineTime(wentOfflineAt)}.
            </span>
            <span className="hidden md:inline ml-1 text-amber-100">
              Use synced Start-of-Day data to create permits; queued permits will sync on reconnect.
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 self-end sm:self-auto">
          {onOpenOutbox && (
            <button
              type="button"
              onClick={onOpenOutbox}
              className="px-2.5 py-1 bg-amber-900/70 hover:bg-amber-950 text-white rounded text-[11px] font-medium flex items-center gap-1 transition-colors border border-amber-400/30"
            >
              <span className="material-symbols-outlined text-[14px]">schedule</span>
              <span>Outbox ({pendingOutboxCount})</span>
            </button>
          )}
          <button
            onClick={() => checkConnection()}
            className="px-2.5 py-1 bg-amber-800/80 hover:bg-amber-900 text-white rounded text-[11px] font-medium flex items-center gap-1 transition-colors border border-amber-500/30"
            title="Check if network connection is restored"
          >
            <span className="material-symbols-outlined text-[14px]">refresh</span>
            <span>Check Network</span>
          </button>
        </div>
      </div>
    </aside>
  );
};
