import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSapAuth, MODULE_REGISTRY, ModuleId } from './core/auth/sapAuthContext';
import type { PermitDeepInsertResponse } from './core/types/ptw.types';
import type { QueuedPermitRecord } from './core/offline/offlineDb';
import { offlineOutboxService } from './core/offline/offlineOutboxService';
import { recoverInterruptedSyncingItems, syncQueuedPermits } from './core/offline/offlineSyncEngine';
import { downloadStartOfDayWorkPack, shouldAutoSyncWorkPack } from './core/offline/offlineSyncService';
import { useNetworkStatus } from './shared/hooks/useNetworkStatus';
import { toast } from './shared/context/ToastContext';
import { OfflineOutboxModal } from './features/offline/OfflineOutboxModal';
import { SapLoginPage } from './shared/components/SapLoginPage';
import { StitchHeader } from './shared/components/StitchHeader';
import { ModuleLaunchpad } from './features/dashboard/ModuleLaunchpad';
import { ComingSoonModule } from './shared/components/ComingSoonModule';
import {
  PermitProcedureWorkspace,
  PermitCreateModule,
  PermitDisplayWorkspace,
  IsolationWorkspace,
  GasTesterWorkspace,
  PermitApproverWorkspace,
  PermitAcceptorWorkspace,
  PermitAreaOperatorWorkspace,
  ShiftHandoverWorkspace,
  ReportModule,
  SafetyMapWorkspace,
  AdminWorkspace,
  PermitClosureWorkspace,
  WorkspaceFrame,
  prefetchWorkspaces
} from './appWorkspaces';
import { OfflineNotificationBanner } from './shared/components/OfflineNotificationBanner';
import { SapReauthModal } from './shared/components/SapReauthModal';
import { AppLoadingScreen } from './shared/components/AppLoadingScreen';

export const App: React.FC = () => {
  const {
    isAuthenticated,
    isModuleUnlocked,
    user,
    loading,
    isSessionRestoring,
    isOfflineSession,
    isReauthRequired,
    setIsReauthRequired,
    reauthenticate,
    cancelReauth,
    resumeSapSession,
    skipSessionRestore,
    error
  } = useSapAuth();
  const { isOnline, isSapReachable, justReconnected, checkConnection } = useNetworkStatus();
  const [isOutboxModalOpen, setIsOutboxModalOpen] = useState(false);
  const [pendingOutboxCount, setPendingOutboxCount] = useState(0);
  const [isAutoSyncingOutbox, setIsAutoSyncingOutbox] = useState(false);
  const [editingOutboxRecord, setEditingOutboxRecord] = useState<QueuedPermitRecord | null>(null);
  const autoSyncTriggeredRef = useRef(false);
  const autoPackInFlightRef = useRef(false);
  const wasReauthRequiredRef = useRef(false);
  const pendingResumeSyncAfterReauthRef = useRef(false);
  const prevConnectedRef = useRef<boolean | null>(null);
  const offlineSessionNotifiedRef = useRef(false);

  const refreshOutboxCount = useCallback(async () => {
    const count = await offlineOutboxService.getPendingCount();
    setPendingOutboxCount(count);
  }, []);

  useEffect(() => {
    void recoverInterruptedSyncingItems().then((recovered) => {
      if (recovered > 0) {
        void refreshOutboxCount();
        toast.info(`Recovered ${recovered} interrupted permit sync(s) back to queue.`, {
          title: 'Outbox Recovered',
          duration: 5000
        });
      }
    });
    void refreshOutboxCount();
    return offlineOutboxService.subscribe(() => {
      void refreshOutboxCount();
    });
  }, [refreshOutboxCount]);

  // Notify user on live online <-> offline transitions and offline session restoration
  useEffect(() => {
    if (!isAuthenticated) {
      prevConnectedRef.current = null;
      offlineSessionNotifiedRef.current = false;
      return;
    }
    const isConnected = isOnline && isSapReachable;
    if (isOfflineSession && user && !offlineSessionNotifiedRef.current) {
      offlineSessionNotifiedRef.current = true;
      toast.info(
        `Offline shift session restored for ${user.id}. Queued permits will sync when SAP reconnects.`,
        { title: 'Offline Session Active', duration: 6000 }
      );
    }
    if (prevConnectedRef.current === null) {
      prevConnectedRef.current = isConnected;
      return;
    }
    if (prevConnectedRef.current && !isConnected) {
      toast.warning(
        'SAP connection lost. Offline Mode active — use synced Work Pack data to create and queue permits.',
        { title: 'Offline Mode Active', duration: 6000 }
      );
    } else if (!prevConnectedRef.current && isConnected) {
      toast.success(
        pendingOutboxCount > 0
          ? `SAP connection restored. Syncing ${pendingOutboxCount} queued permit(s)...`
          : 'SAP Gateway connection restored.',
        { title: 'Back Online', duration: 4500 }
      );
    }
    prevConnectedRef.current = isConnected;
  }, [isAuthenticated, isOnline, isSapReachable, isOfflineSession, user, pendingOutboxCount]);

  const handleSyncOutbox = useCallback(async () => {
    setIsAutoSyncingOutbox(true);
    try {
      const res = await syncQueuedPermits({
        includeFailed: false,
        callbacks: {
          onAuthRequired: () => {
            pendingResumeSyncAfterReauthRef.current = true;
            setIsReauthRequired(true);
          }
        }
      });
      await refreshOutboxCount();
      if (res.synced.length > 0) {
        const permitNos = res.synced.map((r) => r.sapPermitNo || r.localId).join(', ');
        toast.success(`Synced ${res.synced.length} offline permit(s) to SAP: ${permitNos}.`, {
          title: 'Offline Permits Synced',
          duration: 7000
        });
      }
      if (res.authRequired) {
        toast.warning('SAP session expired. Sign in to resume syncing queued offline permits.', {
          title: 'Re-authentication Required',
          duration: 7000
        });
      } else if (res.networkInterrupted) {
        toast.warning('Connection dropped mid-sync. Remaining permits stay safely queued.', {
          title: 'Sync Paused',
          duration: 6000
        });
      }
      if (res.failed.length > 0) {
        toast.warning(`${res.failed.length} queued permit(s) need review in Offline Pack.`, {
          title: 'Sync Needs Attention',
          duration: 7000
        });
      } else if (res.warnings.length > 0) {
        toast.warning(res.warnings[0], {
          title: 'Sync Completed with Warnings',
          duration: 7000
        });
      }
    } finally {
      setIsAutoSyncingOutbox(false);
    }
  }, [refreshOutboxCount, setIsReauthRequired]);

  useEffect(() => {
    if (!isAuthenticated || !isOnline || !isSapReachable || isReauthRequired) {
      autoSyncTriggeredRef.current = false;
      return;
    }
    if (justReconnected && pendingOutboxCount > 0 && !autoSyncTriggeredRef.current) {
      autoSyncTriggeredRef.current = true;
      void handleSyncOutbox();
    }
  }, [isAuthenticated, isOnline, isSapReachable, justReconnected, pendingOutboxCount, isReauthRequired, handleSyncOutbox]);

  // Auto-resume queued sync immediately after SapReauthModal completes
  useEffect(() => {
    if (isReauthRequired) {
      wasReauthRequiredRef.current = true;
      return;
    }
    if (
      wasReauthRequiredRef.current &&
      pendingResumeSyncAfterReauthRef.current &&
      isAuthenticated &&
      isOnline &&
      isSapReachable &&
      pendingOutboxCount > 0
    ) {
      wasReauthRequiredRef.current = false;
      pendingResumeSyncAfterReauthRef.current = false;
      void handleSyncOutbox();
    } else {
      wasReauthRequiredRef.current = false;
    }
  }, [isReauthRequired, isAuthenticated, isOnline, isSapReachable, pendingOutboxCount, handleSyncOutbox]);

  // Periodically check SAP reachability when offline or holding queued permits so VPN recovery triggers auto-sync
  useEffect(() => {
    if (!isAuthenticated || (isSapReachable && pendingOutboxCount === 0)) return;
    const timer = window.setInterval(() => {
      void checkConnection();
    }, 25_000);
    return () => window.clearInterval(timer);
  }, [isAuthenticated, isSapReachable, pendingOutboxCount, checkConnection]);

  // Automatically download/refresh Start-of-Day Work Pack in background (max once per 4h per user)
  useEffect(() => {
    if (
      !isAuthenticated ||
      !user ||
      !isOnline ||
      !isSapReachable ||
      isOfflineSession ||
      isReauthRequired ||
      !isModuleUnlocked('permit-create')
    ) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || autoPackInFlightRef.current) return;
      void shouldAutoSyncWorkPack(user.id).then(async (needed) => {
        if (!needed || cancelled || autoPackInFlightRef.current) return;
        autoPackInFlightRef.current = true;
        try {
          const pack = await downloadStartOfDayWorkPack(user, { includeTemplateDetails: false });
          toast.info(
            `Offline Work Pack ready (${pack.meta.counts.notifications} notifications, ${pack.meta.counts.orders} orders, ${pack.meta.counts.workCenters} work centers).`,
            { title: 'Offline Pack Synced', duration: 5000 }
          );
        } catch (err) {
          console.warn('[App] Background Start-of-Day Work Pack sync skipped:', err);
        } finally {
          autoPackInFlightRef.current = false;
        }
      });
    }, 2200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isAuthenticated, user, isOnline, isSapReachable, isOfflineSession, isReauthRequired, isModuleUnlocked]);

  // Restore active workspace module from sessionStorage to survive page reloads and reauth
  const [selectedModule, setSelectedModuleState] = useState<ModuleId | null>(() => {
    try {
      return (sessionStorage.getItem('gfl_ptw_active_module') as ModuleId) || null;
    } catch {
      return null;
    }
  });

  const [revisionPermit, setRevisionPermit] = useState<PermitDeepInsertResponse | null>(null);

  const setSelectedModule = (mod: ModuleId | null) => {
    setSelectedModuleState(mod);
    try {
      if (mod) {
        sessionStorage.setItem('gfl_ptw_active_module', mod);
      } else {
        sessionStorage.removeItem('gfl_ptw_active_module');
      }
    } catch {
      // ignore
    }
  };

  // Guarantee that every screen/page always opens at the very top (never mid-scroll)
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [selectedModule]);

  // Warm the workspace chunks this user can open, after the launchpad has loaded.
  const unlockedKey = isAuthenticated && user ? user.unlockedModules.join(',') : '';
  useEffect(() => {
    if (!unlockedKey) return;
    return prefetchWorkspaces(unlockedKey.split(',') as ModuleId[]);
  }, [unlockedKey]);

  // 0. Session Restoration Screen (Prevents login flicker on browser reload)
  if (isSessionRestoring) {
    return (
      <AppLoadingScreen
        message="Restoring SAP User Session..."
        submessage="Validating single sign-on credentials & authorization matrix with SAP Gateway"
        onManualSignIn={skipSessionRestore}
      />
    );
  }

  // 1. If not authenticated, display Modern Login Page
  if (!isAuthenticated) {
    return <SapLoginPage />;
  }

  const activeModuleDef = selectedModule
    ? MODULE_REGISTRY.find((m) => m.id === selectedModule) || MODULE_REGISTRY[0]
    : null;

  // 2. Authenticated Application Shell (Full width, No left row sidebar)
  return (
    <div className="min-h-screen flex flex-col text-[#0b1c30] relative selection:bg-[#006398] selection:text-white">
      {/* Ambient Glows */}
      <div className="no-print fixed inset-0 pointer-events-none overflow-hidden z-0" aria-hidden="true">
        <div className="absolute -top-40 -left-40 w-[650px] h-[650px] rounded-full bg-gradient-to-br from-[#006398]/12 to-sky-400/08 blur-[140px] transform-gpu" />
        <div className="absolute -top-32 -right-32 w-[650px] h-[650px] rounded-full bg-gradient-to-bl from-[#059669]/08 to-emerald-400/05 blur-[140px] transform-gpu" />
        <div className="absolute top-1/3 -right-48 w-[550px] h-[550px] rounded-full bg-gradient-to-bl from-[#006398]/09 to-sky-300/05 blur-[140px] transform-gpu" />
        <div className="absolute bottom-10 -left-40 w-[600px] h-[600px] rounded-full bg-gradient-to-tr from-[#059669]/07 to-emerald-300/04 blur-[140px] transform-gpu" />
        <div
          className="absolute inset-0 opacity-[0.16]"
          style={{
            backgroundImage: `
              linear-gradient(to right, rgba(0, 99, 152, 0.06) 1px, transparent 1px),
              linear-gradient(to bottom, rgba(5, 150, 105, 0.04) 1px, transparent 1px)
            `,
            backgroundSize: '40px 40px'
          }}
        />
      </div>

      {/* Sticky Top Chrome: Offline Status Banner above Corporate Command Header */}
      <div className="no-print sticky top-0 z-40">
        <OfflineNotificationBanner
          pendingOutboxCount={pendingOutboxCount}
          isSyncingOutbox={isAutoSyncingOutbox}
          onOpenOutbox={() => setIsOutboxModalOpen(true)}
          onSyncOutbox={() => void handleSyncOutbox()}
        />
        <StitchHeader
          onGoHome={() => setSelectedModule(null)}
          isHome={selectedModule === null}
          onOpenMap={() => setSelectedModule('safety-map')}
          isMapActive={selectedModule === 'safety-map'}
          onOpenOutbox={() => setIsOutboxModalOpen(true)}
          pendingOutboxCount={pendingOutboxCount}
        />
      </div>

      {/* Offline Work Pack & Permit Outbox Modal */}
      <OfflineOutboxModal
        isOpen={isOutboxModalOpen}
        user={user}
        onClose={() => setIsOutboxModalOpen(false)}
        onEditOutboxPermit={(record) => {
          setEditingOutboxRecord(record);
          setIsOutboxModalOpen(false);
          setSelectedModule('permit-create');
        }}
        onAuthRequired={() => {
          setIsOutboxModalOpen(false);
          setIsReauthRequired(true);
        }}
      />

      {/* In-Place Non-Destructive SAP Re-authentication Modal */}
      <SapReauthModal
        isOpen={isReauthRequired}
        user={user}
        onReauth={reauthenticate}
        onLogout={cancelReauth}
        onResumeSession={resumeSapSession}
        error={error}
      />

      {/* Main Content Area: Positioned below sticky header stack */}
      <main className="flex-1 min-h-0 print:pt-0 print:p-0 print:m-0 print:min-h-0">
        {loading ? (
          <div className="py-20 flex justify-center">
            <AppLoadingScreen
              compact
              message="Authenticating SAP User & Roles..."
              submessage="Querying SAP OData V4 services for user safety profile and authorization matrix"
            />
          </div>
        ) : user?.unlockedModules.length === 0 ? (
          <div className="max-w-xl mx-auto mt-20 bg-white border rounded-2xl p-8 text-center">
            <h2 className="text-xl font-bold">No modules assigned</h2>
            <p className="mt-3">{user.fullName && user.fullName !== user.id ? `${user.fullName} (${user.id})` : user.id}, you have access to the PTW application, but no active module roles are assigned to your account. Please contact your PTW application administrator to request access to the required modules.</p>
          </div>
        ) : selectedModule === null ? (
          /* KPI Card Launchpad: All modules displayed as interactive KPI cards */
          <ModuleLaunchpad
            user={user}
            onSelectModule={(moduleId) => setSelectedModule(moduleId)}
          />
        ) : !isModuleUnlocked(selectedModule) ? (
          /* Role Gate Shield: Displays if direct access to locked module is attempted */
          <div className="max-w-xl mx-auto mt-20 bg-gradient-to-b from-white via-white to-red-50/50 border border-red-200/90 rounded-3xl p-8 sm:p-10 text-center shadow-[0_16px_40px_-8px_rgba(220,38,38,0.12),inset_0_1px_0_0_rgba(255,255,255,1)]">
            <div className="w-16 h-16 bg-gradient-to-br from-red-50 to-white text-red-600 rounded-2xl flex items-center justify-center mx-auto mb-4 border border-red-200 shadow-sm">
              <span className="material-symbols-outlined text-[36px]">shield_lock</span>
            </div>
            <h2 className="font-display font-bold text-xl text-slate-900">Module Access Restricted</h2>
            <p className="text-xs text-gray-600 mt-2 leading-relaxed">
              Current SAP User <strong className="text-gray-900 font-mono">{user?.id}</strong> has role(s):{' '}
              <span className="text-[#006398] font-mono font-bold bg-blue-50 px-1.5 py-0.5 rounded">
                {user?.roles.join(', ') || 'NONE'}
              </span>
              . This workspace requires higher operational authorization.
            </p>
            <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-center gap-3">
              <button
                onClick={() => setSelectedModule(null)}
                className="px-4 py-2 bg-[#006398] hover:bg-[#004f7a] text-white rounded-lg text-xs font-mono font-bold transition-colors flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-[16px]">grid_view</span>
                <span>Return to Launchpad</span>
              </button>
            </div>
          </div>
        ) : (
          <WorkspaceFrame key={selectedModule} onBack={() => setSelectedModule(null)}>
        {selectedModule === 'permit-create' ? (
          <PermitCreateModule
            user={user}
            onBack={() => {
              setRevisionPermit(null);
              setEditingOutboxRecord(null);
              setSelectedModule(null);
            }}
            onNavigateModule={(modId: any) => setSelectedModule(modId)}
            revisionPermit={revisionPermit}
            editingOutboxRecord={editingOutboxRecord}
            onClearEditingOutbox={() => setEditingOutboxRecord(null)}
            onOpenOutbox={() => setIsOutboxModalOpen(true)}
          />
        ) : selectedModule === 'permit-details' ? (
          <PermitDisplayWorkspace
            user={user}
            onBack={() => setSelectedModule(null)}
            onRevisePermit={(permit) => {
              setRevisionPermit(permit);
              setSelectedModule('permit-create');
            }}
          />
        ) : selectedModule === 'create-isolation' || selectedModule === 'display-isolation' || selectedModule === 'isolation' ? (
          <IsolationWorkspace
            key={selectedModule}
            module={selectedModule}
            user={user}
            onBack={() => setSelectedModule(null)}
          />
        ) : selectedModule === 'permit-approver' ? (
          <PermitApproverWorkspace
            user={user}
            onBack={() => setSelectedModule(null)}
          />
        ) : selectedModule === 'permit-issuer' ? (
          <PermitAcceptorWorkspace
            user={user}
            onBack={() => setSelectedModule(null)}
          />
        ) : selectedModule === 'permit-area-owner' ? (
          <PermitAreaOperatorWorkspace
            user={user}
            onBack={() => setSelectedModule(null)}
          />
        ) : selectedModule === 'shift-handover' ? (
          <ShiftHandoverWorkspace
            user={user}
            onBack={() => setSelectedModule(null)}
          />
        ) : selectedModule === 'gas-tester' ? (
          <GasTesterWorkspace
            user={user}
            onBack={() => setSelectedModule(null)}
          />
        ) : selectedModule === 'report' ? (
          activeModuleDef && (
            <ReportModule
              module={activeModuleDef}
              user={user}
              onBack={() => setSelectedModule(null)}
              onOpenPermit={() => setSelectedModule('permit-details')}
            />
          )
        ) : selectedModule === 'safety-map' ? (
          <SafetyMapWorkspace
            onBack={() => setSelectedModule(null)}
          />
        ) : selectedModule === 'permit-closure' ? (
          <PermitClosureWorkspace
            user={user}
            onBack={() => setSelectedModule(null)}
            onOpenPermit={(_permitNo) => {
              setSelectedModule('permit-details');
            }}
          />
        ) : selectedModule === 'admin' ? (
          <AdminWorkspace
            user={user}
            onBack={() => setSelectedModule(null)}
          />
        ) : selectedModule ? (
          <PermitProcedureWorkspace key={selectedModule} module={selectedModule} user={user} onBack={() => setSelectedModule(null)} />
        ) : (
          /* Active Unlocked Module Workspace Fallback */
          activeModuleDef && (
            <ComingSoonModule
              module={activeModuleDef}
              user={user}
              onBack={() => setSelectedModule(null)}
            />
          )
        )}
          </WorkspaceFrame>
        )}
      </main>
    </div>
  );
};

export default App;
