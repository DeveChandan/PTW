import React, { Component, Suspense, lazy } from 'react';
import type { ReactNode } from 'react';
import type { ModuleId } from './core/auth/sapAuthContext';

/*
 * Each workspace is its own chunk, so the first load only carries the login page,
 * header and launchpad. After sign-in, prefetchWorkspaces() fetches the chunks for
 * the user's unlocked modules in idle time, so opening a module is usually instant.
 */
const loaders = {
  permitCreate: () => import('./features/permits/PermitCreateModule'),
  permitDisplay: () => import('./features/permits/PermitDisplayWorkspace'),
  permitProcedure: () => import('./features/permits/PermitProcedureWorkspace'),
  isolation: () => import('./features/isolation/IsolationWorkspace'),
  gasTester: () => import('./features/gastest/GasTesterWorkspace'),
  approver: () => import('./features/approvals/PermitApproverWorkspace'),
  acceptor: () => import('./features/approvals/PermitAcceptorWorkspace'),
  areaOperator: () => import('./features/approvals/PermitAreaOperatorWorkspace'),
  shiftHandover: () => import('./features/approvals/ShiftHandoverWorkspace'),
  report: () => import('./features/dashboard/ReportModule'),
  safetyMap: () => import('./features/map/SafetyMapWorkspace'),
  closure: () => import('./features/closure/PermitClosureWorkspace'),
  admin: () => import('./features/admin/AdminWorkspace')
};

export const PermitCreateModule = lazy(() => loaders.permitCreate().then(m => ({ default: m.PermitCreateModule })));
export const PermitDisplayWorkspace = lazy(() => loaders.permitDisplay().then(m => ({ default: m.PermitDisplayWorkspace })));
export const PermitProcedureWorkspace = lazy(() => loaders.permitProcedure().then(m => ({ default: m.PermitProcedureWorkspace })));
export const IsolationWorkspace = lazy(() => loaders.isolation().then(m => ({ default: m.IsolationWorkspace })));
export const GasTesterWorkspace = lazy(() => loaders.gasTester().then(m => ({ default: m.GasTesterWorkspace })));
export const PermitApproverWorkspace = lazy(() => loaders.approver().then(m => ({ default: m.PermitApproverWorkspace })));
export const PermitAcceptorWorkspace = lazy(() => loaders.acceptor().then(m => ({ default: m.PermitAcceptorWorkspace })));
export const PermitAreaOperatorWorkspace = lazy(() => loaders.areaOperator().then(m => ({ default: m.PermitAreaOperatorWorkspace })));
export const ShiftHandoverWorkspace = lazy(() => loaders.shiftHandover().then(m => ({ default: m.ShiftHandoverWorkspace })));
export const ReportModule = lazy(() => loaders.report().then(m => ({ default: m.ReportModule })));
export const SafetyMapWorkspace = lazy(() => loaders.safetyMap().then(m => ({ default: m.SafetyMapWorkspace })));
export const PermitClosureWorkspace = lazy(() => loaders.closure().then(m => ({ default: m.PermitClosureWorkspace })));
export const AdminWorkspace = lazy(() => loaders.admin().then(m => ({ default: m.AdminWorkspace })));

/** Which chunk App.tsx renders for a module; anything unlisted uses PermitProcedureWorkspace. */
const MODULE_LOADER: Partial<Record<ModuleId, keyof typeof loaders>> = {
  'permit-create': 'permitCreate',
  'permit-details': 'permitDisplay',
  'create-isolation': 'isolation',
  'display-isolation': 'isolation',
  isolation: 'isolation',
  'permit-approver': 'approver',
  'permit-issuer': 'acceptor',
  'permit-area-owner': 'areaOperator',
  'shift-handover': 'shiftHandover',
  'gas-tester': 'gasTester',
  report: 'report',
  'safety-map': 'safetyMap',
  'permit-closure': 'closure',
  admin: 'admin'
};

/**
 * Fetch the workspace chunks for these modules once the browser is idle.
 * Returns a cancel function for effect cleanup. Failures are ignored here: opening
 * the module retries the import and WorkspaceBoundary reports a real failure.
 */
export function prefetchWorkspaces(moduleIds: readonly ModuleId[], delayMs = 1500): () => void {
  const keys = [...new Set(moduleIds.map(id => MODULE_LOADER[id] ?? 'permitProcedure'))];
  if (keys.length === 0) return () => {};
  let idleId: number | undefined;
  const timer = window.setTimeout(() => {
    const run = () => keys.forEach(key => { loaders[key]().catch(() => undefined); });
    idleId = typeof window.requestIdleCallback === 'function'
      ? window.requestIdleCallback(run, { timeout: 5000 })
      : window.setTimeout(run, 0);
  }, delayMs);
  return () => {
    window.clearTimeout(timer);
    if (idleId !== undefined) {
      if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleId);
      else window.clearTimeout(idleId);
    }
  };
}

const WorkspaceLoading: React.FC = () => (
  <div className="py-24 flex flex-col items-center justify-center gap-3 text-slate-600" role="status" aria-live="polite">
    <span className="h-8 w-8 rounded-full border-[3px] border-[#006398]/20 border-t-[#006398] animate-spin" aria-hidden="true" />
    <span className="text-xs font-mono">Opening workspace...</span>
  </div>
);

interface BoundaryProps { children: ReactNode; onBack: () => void }

/**
 * Catches a failed chunk download. The usual cause is a BSP redeploy while this tab was
 * open: the old page asks for chunk files that no longer exist. A reload fetches the new
 * build and reopens the same module (App keeps it in sessionStorage).
 */
class WorkspaceErrorBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error('Workspace failed to load:', error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="max-w-xl mx-auto mt-20 bg-white border border-amber-200 rounded-2xl p-8 text-center" role="alert">
        <span className="material-symbols-outlined text-[36px] text-amber-600">cloud_off</span>
        <h2 className="mt-2 text-lg font-bold text-slate-900">This workspace could not be opened</h2>
        <p className="mt-2 text-sm text-slate-600">
          The network may have dropped, or the application was updated while this page was open. Reloading fetches the latest version.
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <button onClick={() => window.location.reload()} className="px-4 py-2 bg-[#006398] hover:bg-[#004f7a] text-white rounded-lg text-xs font-mono font-bold">
            Reload
          </button>
          <button onClick={this.props.onBack} className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-700">
            Return to Launchpad
          </button>
        </div>
      </div>
    );
  }
}

/** Wrap a lazily loaded workspace. Key it by module so a failure does not stick to other modules. */
export const WorkspaceFrame: React.FC<BoundaryProps> = ({ children, onBack }) => (
  <WorkspaceErrorBoundary onBack={onBack}>
    <Suspense fallback={<WorkspaceLoading />}>{children}</Suspense>
  </WorkspaceErrorBoundary>
);
