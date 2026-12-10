import type { AuditLogRecord, PermitDeepInsertResponse } from '../../core/types/ptw.types';
import { getActiveCycleApprovals, getNextApprovalStep } from '../../core/api/modules/permitApprover.api';
import { getRequiredApproversForPermit, getPermitMaxRiskScore, getTimeBand } from '../../core/ptw/approvalMatrix';
import { resolveLinkedIsolations } from '../../core/ptw/prerequisites';
import {
  formatPermitStatusLabel,
  getPermitPendingStageInfo
} from '../dashboard/reports/reportConstants';

export type WorkflowNodeStatus = 'completed' | 'current' | 'rejected' | 'pending' | 'skipped';

export interface WorkflowNode {
  id: string;
  stepNo: number;
  title: string;
  roleLabel: string;
  status: WorkflowNodeStatus;
  actor?: string;
  timestamp?: string;
  detail?: string;
  comment?: string;
  icon: string;
}

export interface PermitWorkflowSummary {
  permitNo: string;
  status: string;
  statusLabel: string;
  permitType: string;
  plant: string;
  workCenter: string;
  currentStepTitle: string;
  pendingStageLabel: string;
  waitMinutes: number;
  completedCount: number;
  applicableCount: number;
  progressPercent: number;
  nodes: WorkflowNode[];
}

function formatDateTime(date?: string | null, time?: string | null): string | undefined {
  const d = (date || '').trim();
  const t = (time || '').trim();
  if (!d && !t) return undefined;
  return [d, t].filter(Boolean).join(' ');
}

function formatAuditEventAt(eventAt?: string | null): string | undefined {
  if (!eventAt) return undefined;
  const parsed = new Date(eventAt);
  if (Number.isNaN(parsed.getTime())) return String(eventAt);
  return parsed.toLocaleString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function findAuditEvent(
  auditLogs: AuditLogRecord[],
  actions: string[],
  statuses: string[] = []
): AuditLogRecord | undefined {
  return auditLogs.find((l) => {
    const act = (l.Action || '').trim().toUpperCase();
    const ns = (l.NewStatus || (l as { StatusNew?: string }).StatusNew || '').trim().toUpperCase();
    if (actions.includes(act)) return true;
    if (statuses.length > 0 && statuses.includes(ns)) return true;
    return false;
  });
}

/**
 * Computes an ordered lifecycle workflow graph for any SAP Permit dossier,
 * indicating completed, current, rejected, skipped, and upcoming stages.
 */
export function buildPermitWorkflowSummary(
  permit: PermitDeepInsertResponse,
  auditLogs: AuditLogRecord[] = []
): PermitWorkflowSummary {
  const status = (permit.Status || 'CRTD').trim().toUpperCase();
  const statusInfo = formatPermitStatusLabel(status);
  const pendingInfo = getPermitPendingStageInfo(permit);
  const combinedLogs = [...(permit._AuditLog || []), ...auditLogs];
  const sortedLogs = [...combinedLogs].sort((a, b) => {
    const ta = a.EventAt ? new Date(a.EventAt).getTime() : 0;
    const tb = b.EventAt ? new Date(b.EventAt).getTime() : 0;
    return ta - tb;
  });

  const approvals = Array.isArray(permit._Approval) ? permit._Approval : [];
  const activeApprovals = getActiveCycleApprovals(approvals, status);
  const isRejectedStatus = status === 'REJT' || status === 'REJC' || status === 'CANC';
  const latestRejection = isRejectedStatus
    ? [...approvals]
        .reverse()
        .find((a) => ['RJ', 'REJECTED', 'REJT'].includes((a.Action || '').trim().toUpperCase()))
    : undefined;

  const nodes: WorkflowNode[] = [];
  let stepCounter = 1;

  // 1. Permit Created
  const createAudit = findAuditEvent(sortedLogs, ['CREATE'], ['INTD', 'CRTD']);
  nodes.push({
    id: 'create',
    stepNo: stepCounter++,
    title: 'Permit Created',
    roleLabel: 'PTW_ISSU (Creator)',
    status: 'completed',
    actor: permit.Ernam || createAudit?.Actor || 'Creator',
    timestamp: formatDateTime(permit.Erdat, permit.Erzet) || formatAuditEventAt(createAudit?.EventAt),
    detail: `Type: ${permit.PermitType || '—'} · ${permit.Werks || '—'} / ${permit.Arbpl || '—'}`,
    comment: permit.CreatorComment || undefined,
    icon: 'note_add'
  });

  // 2. Initial Gas Test (when required)
  const gasRequired =
    permit.GasTestRequired === 'X' ||
    permit.GasTestRequired === 'Y' ||
    (permit._GasTest?.length || 0) > 0;
  const gasAudit = findAuditEvent(sortedLogs, ['GAS_CREATE', 'GAS_TEST']);
  const pastIntd = [
    'CRTD',
    'DRAF',
    'APPR',
    'ACCP',
    'ACTV',
    'ISSU',
    'ISSD',
    'ACCL',
    'AROP',
    'CLSD',
    'CLOS'
  ].includes(status);

  if (!gasRequired) {
    nodes.push({
      id: 'gas',
      stepNo: stepCounter++,
      title: 'Initial Gas Test',
      roleLabel: 'PTW_GAS (Gas Tester)',
      status: 'skipped',
      detail: 'Gas testing not required for this permit',
      icon: 'air'
    });
  } else {
    const gasDone = pastIntd || Boolean(gasAudit) || (permit._GasTest?.length || 0) > 0;
    const latestGas = permit._GasTest?.[permit._GasTest.length - 1];
    nodes.push({
      id: 'gas',
      stepNo: stepCounter++,
      title: 'Initial Gas Test',
      roleLabel: 'PTW_GAS (Gas Tester)',
      status: gasDone ? 'completed' : status === 'INTD' ? 'current' : 'pending',
      actor: latestGas?.TestedBy || gasAudit?.Actor || undefined,
      timestamp:
        formatDateTime(latestGas?.TestDate, latestGas?.TestTime) ||
        formatAuditEventAt(gasAudit?.EventAt),
      detail: latestGas
        ? `O2: ${latestGas.O2Pct}% · LEL: ${latestGas.LelPct}%`
        : gasDone
        ? 'Initial gas clearance verified'
        : 'Awaiting initial gas test reading',
      icon: 'air'
    });
  }

  // 3. Isolation / LOTO (when required)
  const linkedIsolations = resolveLinkedIsolations(permit);
  const isoRequired =
    permit.IsolationRequired === 'X' ||
    permit.IsolationRequired === 'Y' ||
    permit.LotoRequired === 'X' ||
    linkedIsolations.length > 0;

  if (!isoRequired) {
    nodes.push({
      id: 'isolation',
      stepNo: stepCounter++,
      title: 'Isolation / LOTO',
      roleLabel: 'PTW_ISO_REQ / Area Op',
      status: 'skipped',
      detail: 'Physical isolation not required',
      icon: 'lock_reset'
    });
  } else {
    const primaryIso = linkedIsolations[0];
    const isoStat = (primaryIso?.Status || permit.IsolationStatus || '').trim().toUpperCase();
    const isoDone =
      ['ISOL', 'NORM', 'APPR', 'CLSD'].includes(isoStat) ||
      ['ACTV', 'ISSU', 'ISSD', 'ACCL', 'AROP', 'CLSD', 'CLOS'].includes(status);
    nodes.push({
      id: 'isolation',
      stepNo: stepCounter++,
      title: 'Isolation / LOTO',
      roleLabel: 'PTW_ISO_REQ / Area Op',
      status: isoDone ? 'completed' : !isRejectedStatus ? 'current' : 'pending',
      actor: primaryIso?.ApprovedBy || primaryIso?.VerifiedBy || primaryIso?.RequestedBy || undefined,
      timestamp: formatDateTime(primaryIso?.ApprovedDate, primaryIso?.ApprovedTime),
      detail: primaryIso?.IsolationNo
        ? `Cert ${primaryIso.IsolationNo} (${isoStat || 'CRTD'})`
        : 'Isolation certificate pending',
      icon: 'lock_reset'
    });
  }

  // 4. Multi-Tier Approvals
  const timeBand = getTimeBand(permit.ValidFromT || new Date());
  const maxRiskScore = getPermitMaxRiskScore(permit);
  const policy = getRequiredApproversForPermit(permit.PermitType || 'COLD', timeBand.id, maxRiskScore);
  const nextStep = getNextApprovalStep(approvals, status, permit.PermitType, timeBand.id, maxRiskScore);
  const pastApproval = [
    'APPR',
    'ACCP',
    'ACTV',
    'ISSU',
    'ISSD',
    'ACCL',
    'AROP',
    'CLSD',
    'CLOS'
  ].includes(status);

  if (!policy.isApprovalRequired) {
    nodes.push({
      id: 'approvals_skip',
      stepNo: stepCounter++,
      title: 'Technical Approvals',
      roleLabel: 'Cold Work Policy',
      status: 'skipped',
      detail: 'Cold Work fast-track (Approver sign-off not required)',
      icon: 'verified'
    });
  } else {
    const roleNames: Record<string, string> = {
      PTW_APPR1: 'Approver I (Area In-Charge)',
      PTW_APPR2: 'Approver II (Safety / Shift Head)',
      PTW_APPR3: 'Approver III (HSE Head / Plant Mgr)'
    };

    policy.requiredRoles.forEach((tierRole) => {
      const signedRec = activeApprovals.find(
        (a) =>
          (a.RoleId || '').trim().toUpperCase() === tierRole &&
          ['AP', 'APPROVED'].includes((a.Action || '').trim().toUpperCase())
      );
      const rejectedByThisTier =
        Boolean(latestRejection) &&
        ((latestRejection?.RoleId || '').trim().toUpperCase() === tierRole ||
          ((latestRejection?.Stage || '').trim().toUpperCase() === 'APPR' &&
            !signedRec &&
            tierRole === policy.requiredRoles.find((r) => !activeApprovals.some((a) => a.RoleId === r && a.Action === 'AP'))));

      let nodeStatus: WorkflowNodeStatus = 'pending';
      if (rejectedByThisTier) {
        nodeStatus = 'rejected';
      } else if (signedRec || pastApproval) {
        nodeStatus = 'completed';
      } else if (
        status !== 'INTD' &&
        !isRejectedStatus &&
        !nextStep.isFullyApproved &&
        nextStep.roleId === tierRole
      ) {
        nodeStatus = 'current';
      }

      nodes.push({
        id: `approval_${tierRole}`,
        stepNo: stepCounter++,
        title: roleNames[tierRole] || tierRole,
        roleLabel: tierRole,
        status: nodeStatus,
        actor: rejectedByThisTier ? latestRejection?.SignedBy : signedRec?.SignedBy,
        timestamp: rejectedByThisTier
          ? formatDateTime(latestRejection?.ActionDate, latestRejection?.ActionTime)
          : formatDateTime(signedRec?.ActionDate, signedRec?.ActionTime),
        detail: rejectedByThisTier
          ? `Rejected at ${tierRole}`
          : signedRec
          ? `Approved (${signedRec.RoleId})`
          : pastApproval
          ? 'Approved'
          : nodeStatus === 'current'
          ? 'Awaiting digital signature'
          : 'Pending prior tier',
        comment: rejectedByThisTier ? latestRejection?.Comments : signedRec?.Comments,
        icon: 'draw'
      });
    });
  }

  // 5. Permit Acceptor (Section K)
  const accpRecord = activeApprovals.find(
    (a) =>
      ['PTW_ACCP', 'PTW_ACCEPTOR', 'ACCEPTOR'].includes((a.RoleId || '').trim().toUpperCase()) ||
      (a.Stage || '').trim().toUpperCase() === 'ACCP'
  );
  const accpAudit = findAuditEvent(sortedLogs, ['ACCEPTOR_APPROVE', 'FIELD_ACCEPT'], ['ACCP']);
  const pastAcceptor = ['ACCP', 'ACTV', 'ISSU', 'ISSD', 'ACCL', 'AROP', 'CLSD', 'CLOS'].includes(
    status
  );
  const rejectedAtAcceptor =
    Boolean(latestRejection) &&
    (['PTW_ACCP', 'PTW_ACCEPTOR'].includes((latestRejection?.RoleId || '').trim().toUpperCase()) ||
      (latestRejection?.Stage || '').trim().toUpperCase() === 'ACCP');

  nodes.push({
    id: 'acceptor',
    stepNo: stepCounter++,
    title: 'Acceptor Acceptance (Sec K)',
    roleLabel: 'PTW_ACCP (Acceptor)',
    status: rejectedAtAcceptor
      ? 'rejected'
      : pastAcceptor
      ? 'completed'
      : status === 'APPR'
      ? 'current'
      : 'pending',
    actor: rejectedAtAcceptor
      ? latestRejection?.SignedBy
      : accpRecord?.SignedBy || accpAudit?.Actor || undefined,
    timestamp: rejectedAtAcceptor
      ? formatDateTime(latestRejection?.ActionDate, latestRejection?.ActionTime)
      : formatDateTime(accpRecord?.ActionDate, accpRecord?.ActionTime) ||
        formatAuditEventAt(accpAudit?.EventAt),
    detail: rejectedAtAcceptor
      ? 'Rejected by Acceptor'
      : pastAcceptor
      ? 'Section K accepted & crew briefed'
      : status === 'APPR'
      ? 'Awaiting Acceptor acceptance'
      : 'Pending approval completion',
    comment: rejectedAtAcceptor ? latestRejection?.Comments : accpRecord?.Comments,
    icon: 'verified'
  });

  // 6. Area Operator Clearance (ACTV)
  const aoprRecord = activeApprovals.find(
    (a) =>
      ['PTW_AOPR', 'PTW_AREA_OPP', 'PTW_AREA_OWNER'].includes(
        (a.RoleId || '').trim().toUpperCase()
      ) || (a.Stage || '').trim().toUpperCase() === 'AOPR'
  );
  const areaOpAudit = findAuditEvent(
    sortedLogs,
    ['AREA_OPERATOR_COMPLETE', 'AREA_CLEARANCE'],
    ['ACTV', 'ISSU']
  );
  const pastAreaOp = ['ACTV', 'ISSU', 'ISSD', 'ACCL', 'AROP', 'CLSD', 'CLOS'].includes(status);
  const rejectedAtAreaOp =
    Boolean(latestRejection) &&
    (['PTW_AOPR', 'PTW_AREA_OPP', 'PTW_AREA_OWNER'].includes(
      (latestRejection?.RoleId || '').trim().toUpperCase()
    ) ||
      (latestRejection?.Stage || '').trim().toUpperCase() === 'AOPR');

  nodes.push({
    id: 'area_operator',
    stepNo: stepCounter++,
    title: 'Area Operator Clearance',
    roleLabel: 'PTW_AOPR (Area Operator)',
    status: rejectedAtAreaOp
      ? 'rejected'
      : pastAreaOp
      ? 'completed'
      : status === 'ACCP'
      ? 'current'
      : 'pending',
    actor: rejectedAtAreaOp
      ? latestRejection?.SignedBy
      : aoprRecord?.SignedBy || areaOpAudit?.Actor || permit.IssuedBy || undefined,
    timestamp: rejectedAtAreaOp
      ? formatDateTime(latestRejection?.ActionDate, latestRejection?.ActionTime)
      : formatDateTime(aoprRecord?.ActionDate, aoprRecord?.ActionTime) ||
        formatAuditEventAt(areaOpAudit?.EventAt) ||
        formatDateTime(permit.IssuedDate, permit.IssuedTime),
    detail: rejectedAtAreaOp
      ? 'Rejected by Area Operator'
      : pastAreaOp
      ? 'Site cleared & work active (ACTV)'
      : status === 'ACCP'
      ? 'Awaiting Area Operator clearance'
      : 'Pending Acceptor sign-off',
    comment: rejectedAtAreaOp ? latestRejection?.Comments : aoprRecord?.Comments,
    icon: 'engineering'
  });

  // 7. Work Done Confirmation
  const workDoneAudit = findAuditEvent(sortedLogs, ['WORK_COMPLETE']);
  const isWorkDone =
    permit.WorkCompleted === 'X' ||
    ['ACCL', 'AROP', 'CLSD', 'CLOS'].includes(status) ||
    Boolean(workDoneAudit);
  const isActiveFloor = ['ACTV', 'ISSU', 'ISSD'].includes(status);

  nodes.push({
    id: 'work_done',
    stepNo: stepCounter++,
    title: 'Work Execution & Done',
    roleLabel: 'PTW_ACCP (Work Completion)',
    status: isWorkDone ? 'completed' : isActiveFloor ? 'current' : 'pending',
    actor: workDoneAudit?.Actor || undefined,
    timestamp: formatAuditEventAt(workDoneAudit?.EventAt),
    detail: isWorkDone
      ? 'Work completed & site cleaned'
      : isActiveFloor
      ? 'Work in progress on site'
      : 'Pending site clearance',
    comment: workDoneAudit?.Comments,
    icon: 'construction'
  });

  // 8. Acceptor Closure Handover (ACCL)
  const acclAudit = findAuditEvent(sortedLogs, ['ACCEPTOR_CLOSE', 'ACCL'], ['ACCL']);
  const isAcclDone =
    permit.ClosedByAcceptor === 'X' ||
    ['ACCL', 'AROP', 'CLSD', 'CLOS'].includes(status) ||
    Boolean(acclAudit);

  nodes.push({
    id: 'accl',
    stepNo: stepCounter++,
    title: 'Acceptor Handover (ACCL)',
    roleLabel: 'PTW_ACCP (Handover)',
    status: isAcclDone
      ? 'completed'
      : isActiveFloor && isWorkDone
      ? 'current'
      : 'pending',
    actor: acclAudit?.Actor || undefined,
    timestamp: formatAuditEventAt(acclAudit?.EventAt),
    detail: isAcclDone
      ? 'Handed over by Acceptor'
      : isActiveFloor && isWorkDone
      ? 'Awaiting Acceptor handover (ACCL)'
      : 'Pending work completion',
    comment: acclAudit?.Comments,
    icon: 'handshake'
  });

  // 9. Area Operator Clearance (AROP)
  const aropAudit = findAuditEvent(sortedLogs, ['AREA_OPERATOR_CLOSE', 'AROP'], ['AROP']);
  const isAropDone =
    permit.ClosedByAreaOpp === 'X' ||
    ['AROP', 'CLSD', 'CLOS'].includes(status) ||
    Boolean(aropAudit);

  nodes.push({
    id: 'arop',
    stepNo: stepCounter++,
    title: 'Area Closure Clearance (AROP)',
    roleLabel: 'PTW_AOPR (Area Clearance)',
    status: isAropDone ? 'completed' : status === 'ACCL' ? 'current' : 'pending',
    actor: aropAudit?.Actor || undefined,
    timestamp: formatAuditEventAt(aropAudit?.EventAt),
    detail: isAropDone
      ? 'Area inspected & de-isolated'
      : status === 'ACCL'
      ? 'Awaiting Area Operator closure'
      : 'Pending Acceptor handover',
    comment: aropAudit?.Comments,
    icon: 'verified_user'
  });

  // 10. Issuer Final Closure (CLSD)
  const clsdAudit = findAuditEvent(sortedLogs, ['ISSUER_CLOSE', 'CLOSE', 'CLSD'], ['CLSD', 'CLOS']);
  const isClsdDone = ['CLSD', 'CLOS'].includes(status);

  nodes.push({
    id: 'clsd',
    stepNo: stepCounter++,
    title: 'Issuer Final Closure (CLSD)',
    roleLabel: 'PTW_ISSU (Final Closure)',
    status: isClsdDone ? 'completed' : status === 'AROP' ? 'current' : 'pending',
    actor: clsdAudit?.Actor || permit.Aenam || undefined,
    timestamp: formatAuditEventAt(clsdAudit?.EventAt),
    detail: isClsdDone
      ? 'Permit formally closed & archived'
      : status === 'AROP'
      ? 'Awaiting Final Issuer Closure'
      : 'Pending Area Operator clearance',
    comment: clsdAudit?.Comments,
    icon: 'task_alt'
  });

  const applicableNodes = nodes.filter((n) => n.status !== 'skipped');
  const completedCount = applicableNodes.filter((n) => n.status === 'completed').length;
  const currentNode =
    nodes.find((n) => n.status === 'rejected') ||
    nodes.find((n) => n.status === 'current');

  return {
    permitNo: permit.Permit_No,
    status,
    statusLabel: statusInfo.label,
    permitType: permit.PermitType || '—',
    plant: permit.Werks || '—',
    workCenter: permit.Arbpl || '—',
    currentStepTitle: currentNode
      ? currentNode.title
      : isClsdDone
      ? 'Completed & Closed (CLSD)'
      : statusInfo.label,
    pendingStageLabel: pendingInfo.stageLabel,
    waitMinutes: pendingInfo.waitMin,
    completedCount,
    applicableCount: applicableNodes.length,
    progressPercent:
      applicableNodes.length > 0
        ? Math.round((completedCount / applicableNodes.length) * 100)
        : 0,
    nodes
  };
}
