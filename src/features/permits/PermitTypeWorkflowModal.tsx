import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  APPROVAL_MATRIX_RULES,
  TIME_BANDS,
  getRequiredApproversForPermit,
  type TimeBandId
} from '../../core/ptw/approvalMatrix';
import { PERMIT_CATEGORIES } from '../../core/ptw/siteProcedure';
import { PermitTypeIcon } from '../../shared/components/PermitTypeIcon';

interface PermitTypeWorkflowModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentPermitType?: string;
}

const MATRIX_PERMIT_CATEGORIES = PERMIT_CATEGORIES.filter((cat) =>
  APPROVAL_MATRIX_RULES.some(
    (rule) => rule.typeCodes.includes(cat.code) || rule.typeCodes.includes(cat.sapCode)
  )
);

const resolveMatrixPermitCode = (rawCode?: string): string => {
  const upper = (rawCode || '').trim().toUpperCase();
  const matched = MATRIX_PERMIT_CATEGORIES.find(
    (cat) => cat.code === upper || cat.sapCode === upper
  );
  return matched ? matched.sapCode : 'COLD';
};

export const PermitTypeWorkflowModal: React.FC<PermitTypeWorkflowModalProps> = ({
  isOpen,
  onClose,
  currentPermitType = 'COLD'
}) => {
  const [selectedCode, setSelectedCode] = useState<string>(() => resolveMatrixPermitCode(currentPermitType));
  const [selectedBand, setSelectedBand] = useState<TimeBandId>('DAY');

  useEffect(() => {
    if (isOpen) {
      setSelectedCode(resolveMatrixPermitCode(currentPermitType));
    }
  }, [isOpen, currentPermitType]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const policy = getRequiredApproversForPermit(selectedCode, selectedBand);
  const selectedCat =
    MATRIX_PERMIT_CATEGORIES.find((c) => c.code === selectedCode || c.sapCode === selectedCode) ||
    MATRIX_PERMIT_CATEGORIES[0];

  const lifecycleNodes = [
    {
      step: '1',
      title: 'Permit Create',
      role: 'Requester (PTW_ISSU)',
      status: policy.requiredRoles.length === 0 ? 'APPR' : 'CRTD',
      desc:
        policy.requiredRoles.length === 0
          ? 'Auto-approved on create (unless Gas/Isolation prerequisite requires INTD).'
          : 'Enters approval chain.'
    },
    ...(policy.requiredRoles.length > 0
      ? policy.requiredRoles.map((role, idx) => ({
          step: String(idx + 2),
          title: `Managerial Approval ${idx + 1}`,
          role,
          status: idx === policy.requiredRoles.length - 1 ? 'APPR' : 'CRTD',
          desc:
            role === 'PTW_APPR1'
              ? 'Approver I sign-off'
              : role === 'PTW_APPR2'
              ? 'Approver II sign-off'
              : 'Approver III sign-off'
        }))
      : []),
    {
      step: String(policy.requiredRoles.length + 2),
      title: 'Field Acceptance',
      role: 'Permit Acceptor (PTW_ACCP)',
      status: 'ACCP',
      desc: 'Toolbox talk, crew muster & _CHK verification.'
    },
    {
      step: String(policy.requiredRoles.length + 3),
      title: 'Area Clearance',
      role: 'Area Operator (PTW_AREA_OPP)',
      status: 'ACTV',
      desc: 'Site clearance & permit activation.'
    },
    {
      step: String(policy.requiredRoles.length + 4),
      title: '4-Stage Closure',
      role: 'Acceptor → Area Op → Issuer',
      status: 'ACCL → AROP → CLSD',
      desc: 'Work completion, site handover & archival.'
    }
  ];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Permit Type Workflow Guide"
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-[#006398] to-[#004f7a] text-white flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center border border-white/20">
              <span className="material-symbols-outlined text-[22px]">account_tree</span>
            </div>
            <div>
              <h2 className="font-display font-bold text-base sm:text-lg tracking-tight">
                Permit Type Workflow &amp; Approval Matrix (Read-Only Guide)
              </h2>
              <p className="text-[11px] text-sky-100">
                Inspect required approval tiers and lifecycle stages by work category and shift window.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close workflow guide"
            className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 text-xs">
          {/* Category & Shift Selectors */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-bold uppercase text-slate-600">
                1. Select Permit Type
              </span>
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[10px] uppercase text-slate-500">Shift Band:</span>
                {(['DAY', 'EVENING', 'NIGHT'] as TimeBandId[]).map((bandId) => (
                  <button
                    key={bandId}
                    type="button"
                    onClick={() => setSelectedBand(bandId)}
                    className={`px-2.5 py-1 rounded-lg font-mono text-[10px] font-bold border transition cursor-pointer ${
                      selectedBand === bandId
                        ? 'bg-[#006398] text-white border-[#006398]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {TIME_BANDS[bandId].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {MATRIX_PERMIT_CATEGORIES.map((cat) => {
                const active = selectedCode === cat.code || selectedCode === cat.sapCode;
                return (
                  <button
                    key={cat.code}
                    type="button"
                    onClick={() => setSelectedCode(cat.sapCode)}
                    className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                      active
                        ? 'bg-[#006398] text-white border-[#006398] shadow-xs'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-[#006398]/50'
                    }`}
                  >
                    <PermitTypeIcon icon={cat.icon} type={cat.sapCode} size={14} />
                    <span>{cat.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Interactive Workflow Chain for Selected Permit Type */}
          <div className="p-4 rounded-2xl border border-sky-200 bg-sky-50/40 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <PermitTypeIcon icon={selectedCat.icon} type={selectedCat.sapCode} size={16} className="text-[#006398]" />
                <span>{selectedCat.label} Workflow ({TIME_BANDS[selectedBand].label})</span>
              </div>
              <span className="px-2.5 py-0.5 rounded-full font-mono text-[10px] font-bold bg-white border border-sky-200 text-[#006398]">
                {policy.policyLabel}
              </span>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {lifecycleNodes.map((node) => (
                <div
                  key={`${node.step}-${node.title}`}
                  className="p-3 rounded-xl bg-white border border-slate-200 shadow-2xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-bold text-[#006398]">
                      STAGE {node.step}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[10px] font-bold text-slate-700">
                      {node.status}
                    </span>
                  </div>
                  <div className="font-bold text-slate-900">{node.title}</div>
                  <div className="font-mono text-[10px] text-emerald-700 font-semibold">{node.role}</div>
                  <p className="text-[11px] text-slate-500">{node.desc}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Complete Reference Matrix Table */}
          <div className="border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-100/80 border-b border-slate-200 font-mono text-[11px] font-bold uppercase text-slate-700">
              Corporate Approval Matrix Reference
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 font-mono text-[10px] uppercase text-slate-600">
                    <th className="py-2 px-3">Work Type</th>
                    <th className="py-2 px-3">Day (09:00–17:30)</th>
                    <th className="py-2 px-3">Evening (17:30–23:00)</th>
                    <th className="py-2 px-3">Night (23:00–09:00)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {APPROVAL_MATRIX_RULES.map((row) => {
                    const isRowSelected = row.typeCodes.includes(selectedCode.toUpperCase());
                    return (
                      <tr
                        key={row.workType}
                        className={isRowSelected ? 'bg-sky-50/70 font-semibold' : 'hover:bg-slate-50/60'}
                      >
                        <td className="py-2 px-3 text-slate-900">{row.workType}</td>
                        <td className="py-2 px-3 text-slate-700">{row.day.label}</td>
                        <td className="py-2 px-3 text-slate-700">{row.evening.label}</td>
                        <td className="py-2 px-3 text-slate-700">{row.night.label}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default PermitTypeWorkflowModal;
