import type { PermitInfoRecord } from '../../../core/types/ptw.types';

export type Category = 'permit' | 'isolation';

export type WorkTypeMode = 'actual' | 'with-additional' | 'additional-only';

export interface PermitTatStep {
  name: 'creation' | 'approval' | 'work' | 'closing';
  label: string;
  tatMin?: number;
  tatFormatted: string;
  status: 'completed' | 'in_progress' | 'pending' | 'na';
  startedAt?: string;
  completedAt?: string;
  targetMin: number; // Benchmark SLA in minutes
  isBottleneck?: boolean;
  actor?: string;
  detail?: string;
}

export interface GranularTatStep {
  stepNo: number | string; // 1..5 for issuance, 'C1'..'C4' for closing
  id: string; // 'tat1_gas_prep', 'tat_c1_work_complete', etc.
  stage?: 'issuance' | 'work' | 'closing';
  label: string; // 'Gas Test / Isolation Prep Logged', 'Work Completion Confirmed', etc.
  fromEvent: string; // 'Permit Created', 'Work Finished on Site', etc.
  toEvent: string; // 'Gas Test Logged', 'Work Completion Confirmed', etc.
  startTimestamp?: string; // '17:41:24'
  endTimestamp?: string; // '17:41:55'
  durationSec: number; // 31
  durationFormatted: string; // '31 seconds' or '31s'
  performance: 'excellent' | 'optimal' | 'acceptable' | 'overrun';
  performanceLabel: string; // '🟢 Excellent', '🟢 Optimal', '🟡 Acceptable', '🔴 Overrun'
  actor?: string; // 'VERTIF-V'
  status: 'completed' | 'in_progress' | 'pending';
}

export interface DetailedPermitTat {
  permitNo: string;
  permitType: string;
  department: string;
  status: string;

  // Data provenance & applicability flags
  isAuditSynced?: boolean;
  hasMeasuredIssuance?: boolean;
  hasMeasuredClosing?: boolean;
  dataSource?: 'audit_log' | 'sap_headers' | 'unmeasured';
  gasTestApplicable?: boolean;
  tier2Applicable?: boolean;
  isLivePending?: boolean;
  pendingStageLabel?: string;
  pendingAgeMin?: number;

  // Timestamps (Issuance)
  createdTime?: string; // '17:41:24'
  gasTestTime?: string; // '17:41:55'
  appr1Time?: string; // '17:42:05'
  appr2Time?: string; // '17:42:11'
  acceptorTime?: string; // '17:42:22'
  areaOpTime?: string; // '17:42:31'

  // Timestamps (Closing)
  workCompleteTime?: string; // '18:15:10' (Acceptor confirmed work completion)
  acceptorClosureTime?: string; // '18:15:35' (Acceptor handover confirmed - ACCL)
  areaOpClosureTime?: string; // '18:16:15' (Area Operator site clearance - AROP)
  closedTime?: string; // '18:16:45' (Issuer final closure sign-off - CLSD)

  // Granular Issuance TAT intervals in seconds
  tat1Sec: number; // Creation -> Gas test / Prep
  tat2Sec: number; // Gas test -> Approver 1
  tat3Sec: number; // Approver 1 -> Approver 2
  tat4Sec: number; // Approver 2 -> Acceptor
  tat5Sec: number; // Acceptor -> Area Operator
  issuanceTatSec: number; // Total Issuance (TAT 1+2+3+4+5)

  // Granular Closing TAT intervals in seconds (each step!)
  tatC1Sec: number; // Work Execution End -> Acceptor Confirms Work Completion
  tatC2Sec: number; // Work Completion -> Acceptor Handover (ACCL)
  tatC3Sec: number; // Acceptor Handover -> Area Operator Clearance (AROP)
  tatC4Sec: number; // Area Clearance -> Final Issuer Closure (CLSD)
  closingTatSec: number; // Total Closing (TAT C1+C2+C3+C4)

  workTatSec: number; // Work Execution
  totalCycleTatSec: number; // Grand Total

  // Formatted display strings (Issuance)
  tat1Formatted: string;
  tat2Formatted: string;
  tat3Formatted: string;
  tat4Formatted: string;
  tat5Formatted: string;
  issuanceTatFormatted: string;

  // Formatted display strings (Closing)
  tatC1Formatted: string;
  tatC2Formatted: string;
  tatC3Formatted: string;
  tatC4Formatted: string;
  closingTatFormatted: string;

  workTatFormatted: string;
  totalCycleTatFormatted: string;

  // Performance ratings (Issuance)
  tat1Rating: string; // '🟢 Excellent'
  tat2Rating: string;
  tat3Rating: string;
  tat4Rating: string;
  tat5Rating: string;
  issuanceRating: string; // '🟢 Optimal'

  // Performance ratings (Closing)
  tatC1Rating: string;
  tatC2Rating: string;
  tatC3Rating: string;
  tatC4Rating: string;
  closingRating: string;

  steps: GranularTatStep[]; // Issuance steps (1..5)
  closingSteps: GranularTatStep[]; // Closing steps (C1..C4)
  allLifecycleSteps: GranularTatStep[]; // Combined full lifecycle (1..5, C1..C4)
}

export interface PermitTatBreakdown {
  creationTatMin?: number;
  approvalTatMin?: number;
  workTatMin?: number;
  closingTatMin?: number;
  totalTatMin?: number;

  creationTat: string;
  approvalTat: string;
  workTat: string;
  closingTat: string;
  totalTat: string;

  steps: PermitTatStep[];
  bottleneckStepName?: 'creation' | 'approval' | 'work' | 'closing' | 'none';
  bottleneckReason?: string;
  overallPerformance: 'optimal' | 'moderate' | 'critical';
  hasMeasuredCreation?: boolean;
  hasMeasuredApproval?: boolean;
  hasMeasuredClosing?: boolean;
  isMeasured?: boolean;
  isLivePending?: boolean;
  pendingStageLabel?: string;
  pendingAgeMin?: number;
}

export type ReportRecord = {
  id: number;
  date: string; // YYYY-MM-DD
  department: string;
  category: Category;
  type: string;
  permitNo: string;
  status?: string;
  location?: string;
  additionalTypes?: string[];
  isAdditional?: boolean;
  actualType?: string;

  // Operational Risk & Lifecycle Metadata
  validFrom?: string;
  validTo?: string;
  validToTime?: string;
  isHighRisk?: boolean;
  isOverdue?: boolean;
  gasRequired?: boolean;
  lotoRequired?: boolean;

  // Turnaround Time (TAT) Operational Metrics
  tat?: PermitTatBreakdown;
  granularTat?: DetailedPermitTat;
  creationTat?: string;
  approvalTat?: string;
  workTat?: string;
  closingTat?: string;
  totalTat?: string;
  creationTatMin?: number;
  approvalTatMin?: number;
  workTatMin?: number;
  closingTatMin?: number;
  totalTatMin?: number;

  // Raw SAP Permit reference if available
  rawPermit?: PermitInfoRecord;

  // SAP Technical & Reference Details
  werks?: string;      // Plant Number (e.g. 1001, 1003)
  tplnr?: string;      // Functional Location Number (e.g. FL-01-UTL)
  auart?: string;      // MO Type/Category (e.g. PM01, PM02)
  qmart?: string;      // Notification Type (e.g. M1, M2)
  aufnr?: string;      // MO Number (Maintenance Order)
  qmnum?: string;      // Notification Number
  ktext?: string;      // Maintenance Order Short Text (KTEXT)
  qmtxt?: string;      // Notification Short Text (QMTXT)
  jobDesc?: string;    // Scope / Job Description
  equnr?: string;      // Equipment Tag / Number
};

export interface PermitTypeMeta {
  code: string;
  label: string;
  color: string;
  badgeBg: string;
  badgeText: string;
  borderClass: string;
  icon: string;
  desc: string;
}

/**
 * Standard permit types used across the entire application (reflects PERMIT_CATEGORIES in siteProcedure.ts)
 */
export const ALL_APPLICATION_PERMIT_TYPES = [
  'COLD',
  'HOT',
  'CSE',
  'EXCV',
  'W@H',
  'LBRK',
  'RIG',
  'RAD',
  'HYD_PNEU',
  'ELEC',
  'OTHER',
] as const;

export type ApplicationPermitType = (typeof ALL_APPLICATION_PERMIT_TYPES)[number];

/**
 * Standard isolation types used across the application
 */
export const ALL_APPLICATION_ISOLATION_TYPES = [
  'MECHANICAL',
  'ELECTRICAL',
  'BLIND_FLANGE',
  'INSTRUMENT',
  'VALVE_LOCK',
] as const;

export type ApplicationIsolationType = (typeof ALL_APPLICATION_ISOLATION_TYPES)[number];

export function normalizePermitType(typeCode: string): string {
  if (!typeCode) return 'OTHER';
  const raw = typeCode.trim().toUpperCase();
  if (raw === 'CONF') return 'CSE';
  if (raw === 'HGHT') return 'W@H';
  if (raw === 'LINE') return 'LBRK';
  if (raw === 'RIGG') return 'RIG';
  if (raw === 'HYPN') return 'HYD_PNEU';
  if (raw === 'ELECTRICAL') return 'ELEC';
  return raw;
}

export const PERMIT_TYPE_META: Record<string, PermitTypeMeta> = {
  HOT: {
    code: 'HOT',
    label: 'Hot Work',
    color: '#ef4444',
    badgeBg: 'bg-rose-100',
    badgeText: 'text-rose-800',
    borderClass: 'border-rose-300',
    icon: 'local_fire_department',
    desc: 'Welding, torch cutting, open flame',
  },
  COLD: {
    code: 'COLD',
    label: 'Cold Work',
    color: '#0284c7',
    badgeBg: 'bg-sky-100',
    badgeText: 'text-sky-800',
    borderClass: 'border-sky-300',
    icon: 'build',
    desc: 'General maintenance, non-sparking work',
  },
  CSE: {
    code: 'CSE',
    label: 'Confined Space',
    color: '#f59e0b',
    badgeBg: 'bg-amber-100',
    badgeText: 'text-amber-900',
    borderClass: 'border-amber-300',
    icon: 'door_open',
    desc: 'Entry into tanks, vessels, silos, pits',
  },
  CONF: {
    code: 'CONF',
    label: 'Confined Space',
    color: '#f59e0b',
    badgeBg: 'bg-amber-100',
    badgeText: 'text-amber-900',
    borderClass: 'border-amber-300',
    icon: 'door_open',
    desc: 'Entry into tanks, vessels, silos, pits',
  },
  ELEC: {
    code: 'ELEC',
    label: 'Electrical Work',
    color: '#6366f1',
    badgeBg: 'bg-indigo-100',
    badgeText: 'text-indigo-800',
    borderClass: 'border-indigo-300',
    icon: 'electric_bolt',
    desc: 'High/low voltage energization & isolation',
  },
  'W@H': {
    code: 'W@H',
    label: 'Work at Height',
    color: '#8b5cf6',
    badgeBg: 'bg-purple-100',
    badgeText: 'text-purple-800',
    borderClass: 'border-purple-300',
    icon: 'height',
    desc: 'Elevated structures at/above 1.8m',
  },
  HGHT: {
    code: 'HGHT',
    label: 'Work at Height',
    color: '#8b5cf6',
    badgeBg: 'bg-purple-100',
    badgeText: 'text-purple-800',
    borderClass: 'border-purple-300',
    icon: 'height',
    desc: 'Elevated structures at/above 1.8m',
  },
  LBRK: {
    code: 'LBRK',
    label: 'Line Breaking',
    color: '#0d9488',
    badgeBg: 'bg-teal-100',
    badgeText: 'text-teal-800',
    borderClass: 'border-teal-300',
    icon: 'link_off',
    desc: 'Process line decoupling & chemical opening',
  },
  LINE: {
    code: 'LINE',
    label: 'Line Breaking',
    color: '#0d9488',
    badgeBg: 'bg-teal-100',
    badgeText: 'text-teal-800',
    borderClass: 'border-teal-300',
    icon: 'link_off',
    desc: 'Process line decoupling & chemical opening',
  },
  EXCV: {
    code: 'EXCV',
    label: 'Excavation',
    color: '#10b981',
    badgeBg: 'bg-emerald-100',
    badgeText: 'text-emerald-800',
    borderClass: 'border-emerald-300',
    icon: 'landslide',
    desc: 'Ground trenching, civil digging, road opening',
  },
  RAD: {
    code: 'RAD',
    label: 'Radiation / NDT',
    color: '#ec4899',
    badgeBg: 'bg-pink-100',
    badgeText: 'text-pink-800',
    borderClass: 'border-pink-300',
    icon: 'radiation',
    desc: 'Industrial radiography, X-ray inspection',
  },
  RIG: {
    code: 'RIG',
    label: 'Rigging & Crane',
    color: '#006398',
    badgeBg: 'bg-cyan-100',
    badgeText: 'text-cyan-900',
    borderClass: 'border-cyan-300',
    icon: 'precision_manufacturing',
    desc: 'Critical crane lifts & heavy hoisting',
  },
  RIGG: {
    code: 'RIGG',
    label: 'Rigging & Crane',
    color: '#006398',
    badgeBg: 'bg-cyan-100',
    badgeText: 'text-cyan-900',
    borderClass: 'border-cyan-300',
    icon: 'precision_manufacturing',
    desc: 'Critical crane lifts & heavy hoisting',
  },
  HYD_PNEU: {
    code: 'HYD_PNEU',
    label: 'Hydraulic / Pneumatic',
    color: '#d97706',
    badgeBg: 'bg-amber-100',
    badgeText: 'text-amber-900',
    borderClass: 'border-amber-300',
    icon: 'speed',
    desc: 'Pressure vessel hydrostatic testing',
  },
  HYPN: {
    code: 'HYPN',
    label: 'Hydraulic / Pneumatic',
    color: '#d97706',
    badgeBg: 'bg-amber-100',
    badgeText: 'text-amber-900',
    borderClass: 'border-amber-300',
    icon: 'speed',
    desc: 'Pressure vessel hydrostatic testing',
  },
  OTHER: {
    code: 'OTHER',
    label: 'Other Specialized',
    color: '#64748b',
    badgeBg: 'bg-slate-100',
    badgeText: 'text-slate-800',
    borderClass: 'border-slate-300',
    icon: 'more_horiz',
    desc: 'Other non-standard hazardous activity',
  },
};

export function getPermitTypeMeta(typeCode: string): PermitTypeMeta {
  const code = normalizePermitType(typeCode);
  return (
    PERMIT_TYPE_META[code] || {
      code,
      label: code || 'General',
      color: '#64748b',
      badgeBg: 'bg-slate-100',
      badgeText: 'text-slate-800',
      borderClass: 'border-slate-300',
      icon: 'description',
      desc: 'Work Activity',
    }
  );
}

export const ISOLATION_TYPE_META: Record<string, PermitTypeMeta> = {
  MECHANICAL: {
    code: 'MECHANICAL',
    label: 'Mechanical Isolation',
    color: '#0284c7',
    badgeBg: 'bg-sky-100',
    badgeText: 'text-sky-900',
    borderClass: 'border-sky-300',
    icon: 'precision_manufacturing',
    desc: 'Physical decoupling & equipment mechanical lock',
  },
  ELECTRICAL: {
    code: 'ELECTRICAL',
    label: 'Electrical LOTO',
    color: '#d97706',
    badgeBg: 'bg-amber-100',
    badgeText: 'text-amber-900',
    borderClass: 'border-amber-300',
    icon: 'electric_bolt',
    desc: 'Breaker lockout, tagout & de-energization',
  },
  BLIND_FLANGE: {
    code: 'BLIND_FLANGE',
    label: 'Blind / Spade Flange',
    color: '#0d9488',
    badgeBg: 'bg-teal-100',
    badgeText: 'text-teal-900',
    borderClass: 'border-teal-300',
    icon: 'block',
    desc: 'Positive pipeline blind isolation & spade insertion',
  },
  INSTRUMENT: {
    code: 'INSTRUMENT',
    label: 'Instrument & Control',
    color: '#7c3aed',
    badgeBg: 'bg-purple-100',
    badgeText: 'text-purple-900',
    borderClass: 'border-purple-300',
    icon: 'tune',
    desc: 'Sensor, loop and automated interlock bypass',
  },
  VALVE_LOCK: {
    code: 'VALVE_LOCK',
    label: 'Valve Lockout',
    color: '#e11d48',
    badgeBg: 'bg-rose-100',
    badgeText: 'text-rose-900',
    borderClass: 'border-rose-300',
    icon: 'lock',
    desc: 'Manual valve chaining, car seal & padlocking',
  },
};

export function getIsolationTypeMeta(typeCode: string): PermitTypeMeta {
  const clean = (typeCode || '').trim().toUpperCase();
  return (
    ISOLATION_TYPE_META[clean] || {
      code: clean,
      label: clean || 'Isolation',
      color: '#7c3aed',
      badgeBg: 'bg-purple-100',
      badgeText: 'text-purple-900',
      borderClass: 'border-purple-300',
      icon: 'lock',
      desc: 'Energy isolation procedure',
    }
  );
}

/**
 * Returns dynamic heatmap styling for matrix cell counts
 * - Low (1-2): Subtle tinted badge
 * - Medium (3-5): Richer color with higher contrast
 * - High (6+): Deep tone with alert ring and high-risk indicator
 */
export function getCountDensityBadge(
  count: number,
  baseBadgeBg: string,
  baseBadgeText: string,
  baseBorder: string
): { badgeClass: string; isHigh: boolean } {
  if (count <= 0) {
    return { badgeClass: '', isHigh: false };
  }
  if (count >= 6) {
    return {
      badgeClass: `${baseBadgeBg} ${baseBadgeText} border-2 ${baseBorder} font-black shadow-xs ring-1 ring-offset-1 ring-amber-400`,
      isHigh: true,
    };
  }
  if (count >= 3) {
    return {
      badgeClass: `${baseBadgeBg} ${baseBadgeText} border ${baseBorder} font-bold shadow-2xs`,
      isHigh: false,
    };
  }
  return {
    badgeClass: `${baseBadgeBg} ${baseBadgeText} border ${baseBorder} font-semibold shadow-2xs`,
    isHigh: false,
  };
}

/**
 * Expands or filters report records based on WorkTypeMode:
 * - 'actual': only actual primary permit records (1 count per permit)
 * - 'with-additional': includes primary permit records PLUS generated virtual rows for each additional work type
 * - 'additional-only': returns only the additional work types
 */
export function expandRecordsWithWorkTypes(
  records: ReportRecord[],
  mode: WorkTypeMode = 'actual'
): ReportRecord[] {
  if (mode === 'actual') {
    return records.filter((r) => !r.isAdditional);
  }

  const result: ReportRecord[] = [];

  records.forEach((record) => {
    // If it's an isolation record, pass through untouched
    if (record.category !== 'permit') {
      result.push(record);
      return;
    }

    if (mode === 'with-additional') {
      // Keep primary record
      result.push({
        ...record,
        isAdditional: false,
        actualType: record.type,
      });
    }

    // Expand virtual entries for each additional work type
    if (record.additionalTypes && Array.isArray(record.additionalTypes)) {
      record.additionalTypes.forEach((addType, idx) => {
        const cleanType = (addType || '').trim().toUpperCase();
        if (cleanType && cleanType !== record.type.toUpperCase()) {
          result.push({
            ...record,
            id: record.id * 1000 + (idx + 1),
            type: cleanType,
            isAdditional: true,
            actualType: record.type,
          });
        }
      });
    }
  });

  return result;
}

export const PRESETS = [
  'Last day',
  'Last 7 days',
  'Last 10 days',
  'Last 15 days',
  'Last 20 days',
  'Month',
  'Quarter',
  '6 months',
  'Year',
  'MTD',
  'YTD',
] as const;

export type Preset = (typeof PRESETS)[number];

export const DEPARTMENT_COLORS = [
  '#006398', // Dahej Corporate Blue
  '#7c3aed', // Royal Violet
  '#f59e0b', // Amber Gold
  '#059669', // Emerald
  '#0284c7', // Sky Blue
  '#e11d48', // Rose Crimson
  '#8b5cf6', // Light Purple
  '#0891b2', // Deep Cyan
  '#ea580c', // Safety Orange
  '#4f46e5', // Indigo
  '#10b981', // Mint Green
  '#ec4899', // Hot Pink
  '#d97706', // Ochre Gold
  '#06b6d4', // Bright Cyan
  '#6366f1', // Electric Indigo
  '#14b8a6', // Teal
  '#f43f5e', // Coral
  '#a855f7', // Electric Violet
  '#84cc16', // Lime Green
  '#64748b', // Slate
];

export function todayISO(): string {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

export function dateToISO(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

export function getPresetStart(preset: Preset, endISO: string): string {
  const end = new Date(`${endISO}T12:00:00`);
  const start = new Date(end);

  switch (preset) {
    case 'Last day':
      start.setDate(start.getDate() - 1);
      break;
    case 'Last 7 days':
      start.setDate(start.getDate() - 6);
      break;
    case 'Last 10 days':
      start.setDate(start.getDate() - 9);
      break;
    case 'Last 15 days':
      start.setDate(start.getDate() - 14);
      break;
    case 'Last 20 days':
      start.setDate(start.getDate() - 19);
      break;
    case 'Month':
      start.setMonth(start.getMonth() - 1);
      start.setDate(start.getDate() + 1);
      break;
    case 'Quarter':
      start.setMonth(start.getMonth() - 3);
      start.setDate(start.getDate() + 1);
      break;
    case '6 months':
      start.setMonth(start.getMonth() - 6);
      start.setDate(start.getDate() + 1);
      break;
    case 'Year':
      start.setFullYear(start.getFullYear() - 1);
      start.setDate(start.getDate() + 1);
      break;
    case 'MTD':
      start.setDate(1);
      break;
    case 'YTD':
      start.setMonth(0, 1);
      break;
  }

  return dateToISO(start);
}

export function formatDate(value: string): string {
  if (!value) return '—';
  try {
    return new Date(`${value}T12:00:00`).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return value;
  }
}

export const formatPercentage = (value: number): string => {
  return Number(value.toFixed(1)).toString() + '%';
};

export function exportToCSV(
  filename: string,
  headers: string[],
  rows: (string | number)[][]
): void {
  const csvContent =
    '\uFEFF' +
    [headers.join(','), ...rows.map((e) => e.join(','))].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);

  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.visibility = 'hidden';

  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Standard Dahej Complex Departments
 */
export const DAHEJ_DEPARTMENTS = [
  'Mechanical Maintenance',
  'Electrical Engineering',
  'Instrumentation & Control',
  'Production Operations',
  'Civil & Structural',
  'Piping & Line Breaking',
  'Static Equipment & Inspection',
  'Quality & NDT',
  'Utilities & Power'
];

/**
 * Turnaround Time (TAT) SLA Targets (minutes) for GFL Dahej Industrial Safety
 */
export const TAT_SLA_TARGETS = {
  CREATION: 30, // 30 minutes for drafting, JSA & equipment selection
  APPROVAL: 120, // 2 hours for multi-tier technical, safety & area review
  WORK: 480, // 8 hours standard shift authorized work execution
  CLOSING: 45, // 45 minutes for normalization, de-isolation & handback
};

/**
 * Safely parse SAP OData V4 date (YYYY-MM-DD or ISO) and time (HH:mm:ss or HHmmss)
 */
export function parseSapDateTime(dateStr?: string | null, timeStr?: string | null): Date | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const cleanDate = dateStr.trim();
  if (!cleanDate) return null;

  // If already full ISO timestamp (e.g. 2026-11-16T11:33:10.464912Z)
  if (cleanDate.includes('T')) {
    const d = new Date(cleanDate);
    return isNaN(d.getTime()) ? null : d;
  }

  // Parse time component
  let hh = '00', mm = '00', ss = '00';
  if (timeStr && typeof timeStr === 'string' && timeStr.trim()) {
    const rawTime = timeStr.trim();
    if (rawTime.includes(':')) {
      const parts = rawTime.split(':');
      hh = parts[0]?.padStart(2, '0') || '00';
      mm = parts[1]?.padStart(2, '0') || '00';
      ss = parts[2]?.padStart(2, '0') || '00';
    } else if (rawTime.length >= 4) {
      hh = rawTime.substring(0, 2);
      mm = rawTime.substring(2, 4);
      ss = rawTime.length >= 6 ? rawTime.substring(4, 6) : '00';
    }
  }

  const iso = `${cleanDate}T${hh}:${mm}:${ss}`;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Format duration in seconds with optional verbose output
 * e.g., 31 -> "31 seconds", 67 -> "1 minute 7 seconds", 390 -> "6m 30s"
 */
export function formatDurationSeconds(seconds?: number | null, verbose = false): string {
  if (seconds === undefined || seconds === null || isNaN(seconds) || seconds < 0) {
    return '—';
  }
  const totalSec = Math.round(seconds);
  if (totalSec < 60) {
    return verbose ? `${totalSec} second${totalSec === 1 ? '' : 's'}` : `${totalSec}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const remSec = totalSec % 60;
  if (mins < 60) {
    if (remSec === 0) {
      return verbose ? `${mins} minute${mins === 1 ? '' : 's'}` : `${mins}m`;
    }
    return verbose
      ? `${mins} minute${mins === 1 ? '' : 's'} ${remSec} second${remSec === 1 ? '' : 's'}`
      : `${mins}m ${remSec}s`;
  }
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  if (hrs < 24) {
    return remMin > 0 ? `${hrs}h ${remMin}m` : `${hrs}h`;
  }
  const days = Math.floor(hrs / 24);
  const remHr = hrs % 24;
  return remHr > 0 ? `${days}d ${remHr}h` : `${days}d`;
}

/**
 * Extract time string in HH:mm:ss format from Date
 */
export function extractLocalTimeString(d?: Date | null): string {
  if (!d || isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/**
 * Normalizes SAP status codes and translates them into human-readable labels & badge tones.
 */
export function formatPermitStatusLabel(status?: string): {
  code: string;
  label: string;
  group: 'ACTIVE' | 'PENDING' | 'CLOSURE' | 'REJECTED' | 'CLOSED' | 'OTHER';
  tone: 'emerald' | 'sky' | 'amber' | 'rose' | 'teal' | 'slate';
} {
  const code = (status || 'CRTD').trim().toUpperCase();
  if (code === 'ISSU' || code === 'ACTV' || code === 'ISSD') {
    return { code, label: 'Active on Floor', group: 'ACTIVE', tone: 'emerald' };
  }
  if (code === 'CRTD' || code === 'DRAF' || code === 'INTD') {
    return { code, label: 'Initiated / Approval', group: 'PENDING', tone: 'sky' };
  }
  if (code === 'SUBM' || code === 'HSE_A' || code === 'AREA_A') {
    return { code, label: 'Pending Review', group: 'PENDING', tone: 'sky' };
  }
  if (code === 'APPR') {
    return { code, label: 'Approved · Await Accept', group: 'PENDING', tone: 'amber' };
  }
  if (code === 'ACCP') {
    return { code, label: 'Accepted · Await Area Op', group: 'PENDING', tone: 'amber' };
  }
  if (code === 'ACCL') {
    return { code, label: 'Acceptor Closed', group: 'CLOSURE', tone: 'amber' };
  }
  if (code === 'AROP') {
    return { code, label: 'Area Cleared · Final Close', group: 'CLOSURE', tone: 'amber' };
  }
  if (code === 'CLSD' || code === 'CLOS') {
    return { code, label: 'Closed', group: 'CLOSED', tone: 'teal' };
  }
  if (code === 'REJT' || code === 'REJC') {
    return { code, label: 'Rejected', group: 'REJECTED', tone: 'rose' };
  }
  if (code === 'CANC') {
    return { code, label: 'Cancelled', group: 'OTHER', tone: 'slate' };
  }
  if (code === 'ISOL') {
    return { code, label: 'Isolated', group: 'ACTIVE', tone: 'sky' };
  }
  if (code === 'NORM') {
    return { code, label: 'Normalized', group: 'CLOSED', tone: 'teal' };
  }
  return { code, label: code, group: 'OTHER', tone: 'slate' };
}

/**
 * Checks whether an open/issued permit has passed its planned ValidToD + ValidToT window.
 */
export function isPermitOverdue(
  p?: { Status?: string | null; ValidToD?: string | null; ValidToT?: string | null } | null,
  now: Date = new Date()
): boolean {
  if (!p) return false;
  const status = (p.Status || '').trim().toUpperCase();
  if (['CLSD', 'CLOS', 'CANC', 'REJT', 'REJC', 'NORM'].includes(status)) {
    return false;
  }
  if (!p.ValidToD) return false;
  const endDt = parseSapDateTime(p.ValidToD, p.ValidToT || '23:59:59');
  if (!endDt) return false;
  return now.getTime() > endDt.getTime();
}

/**
 * Identifies permits involving high-risk hazardous activities (anything beyond pure COLD work).
 */
export function isHighRiskPermitType(primaryType?: string | null, additionalTypes?: string[]): boolean {
  const highRiskCodes = new Set(['HOT', 'CSE', 'CONF', 'EXCV', 'W@H', 'HGHT', 'ELEC', 'LBRK', 'LINE', 'RAD', 'RADP', 'CRANE', 'RIGG']);
  const primary = normalizePermitType((primaryType || '').trim().toUpperCase());
  if (highRiskCodes.has(primary)) return true;
  return Array.isArray(additionalTypes) && additionalTypes.some((t) => highRiskCodes.has(normalizePermitType((t || '').trim().toUpperCase())));
}

/**
 * Computes live wait duration (minutes) and current queue label for non-closed permits.
 */
export function getPermitPendingStageInfo(
  p?: PermitInfoRecord | null,
  now: Date = new Date()
): { isPending: boolean; stageLabel: string; waitMin: number } {
  if (!p) return { isPending: false, stageLabel: 'Unknown', waitMin: 0 };
  const status = (p.Status || 'CRTD').trim().toUpperCase();
  if (['CLSD', 'CLOS', 'CANC', 'REJT', 'REJC'].includes(status)) {
    return { isPending: false, stageLabel: formatPermitStatusLabel(status).label, waitMin: 0 };
  }

  let since: Date | null = null;
  let stageLabel = formatPermitStatusLabel(status).label;
  if (['CRTD', 'DRAF', 'INTD', 'SUBM', 'HSE_A', 'AREA_A'].includes(status)) {
    since = parseSapDateTime(p.Erdat, p.Erzet) || parseSapDateTime(p.ValidFromD, p.ValidFromT);
    stageLabel = 'Awaiting Technical/Safety Approval';
  } else if (status === 'APPR') {
    since = parseSapDateTime(p.ApprovedDate, p.ApprovedTime) || parseSapDateTime(p.Erdat, p.Erzet);
    stageLabel = 'Awaiting Field Acceptance';
  } else if (status === 'ACCP') {
    since = parseSapDateTime(p.Aedat, p.Aezet) || parseSapDateTime(p.ApprovedDate, p.ApprovedTime) || parseSapDateTime(p.Erdat, p.Erzet);
    stageLabel = 'Awaiting Area Op Clearance';
  } else if (status === 'ACTV' || status === 'ISSU' || status === 'ISSD') {
    since = parseSapDateTime(p.IssuedDate, p.IssuedTime) || parseSapDateTime(p.ValidFromD, p.ValidFromT);
    stageLabel = isPermitOverdue(p, now) ? 'Overdue Open on Floor' : 'Active Work in Progress';
  } else if (status === 'ACCL' || status === 'AROP') {
    since = parseSapDateTime(p.Aedat, p.Aezet) || parseSapDateTime(p.ValidToD, p.ValidToT);
    stageLabel = status === 'ACCL' ? 'Awaiting Area De-Isolation Closure' : 'Awaiting Final Issuer Closure';
  }

  const waitMin = since ? Math.max(0, Math.round((now.getTime() - since.getTime()) / 60000)) : 0;
  return { isPending: true, stageLabel, waitMin };
}

/**
 * Computes percentile (e.g., P50 median, P90) over non-negative numeric durations.
 */
export function computeDurationPercentile(values: number[], percentile: number): number {
  const valid = values.filter((v) => typeof v === 'number' && !isNaN(v) && v >= 0).sort((a, b) => a - b);
  if (valid.length === 0) return -1;
  if (valid.length === 1) return Math.round(valid[0]);
  const idx = (percentile / 100) * (valid.length - 1);
  const lower = Math.floor(idx);
  const upper = Math.ceil(idx);
  if (lower === upper) return Math.round(valid[lower]);
  const weight = idx - lower;
  return Math.round(valid[lower] * (1 - weight) + valid[upper] * weight);
}

/**
 * Granular TAT Step Breakdown calculation matching live SAP S/4HANA audit logs & approval actions.
 * Uses actual _AuditLog / _Approval / header timestamps and marks unmeasured intervals honestly (-1 / '—')
 * instead of fabricating synthetic durations when SAP audit data has not yet been loaded.
 */
export function calculateGranularPermitTat(p: PermitInfoRecord): DetailedPermitTat {
  const permitNo = p.Permit_No || 'UNKNOWN';
  const permitType = normalizePermitType((p.PermitType || 'COLD').trim().toUpperCase());
  const department = p.ExecDept || p.Arbpl || 'Mechanical Maintenance';
  const status = (p.Status || 'CRTD').trim().toUpperCase();
  const pendingInfo = getPermitPendingStageInfo(p);

  const pAny = p as any;
  const rawAuditLogs: any[] = Array.isArray(pAny._AuditLog) ? pAny._AuditLog : [];
  // Sort chronologically (oldest -> newest) so step correlation works even when API returns newest-first
  const auditLogs = [...rawAuditLogs].sort((a, b) => {
    const da = parseSapDateTime(a?.EventAt)?.getTime() || 0;
    const db = parseSapDateTime(b?.EventAt)?.getTime() || 0;
    return da - db;
  });
  const approvals: any[] = Array.isArray(pAny._Approval) ? pAny._Approval : [];

  const hasAuditLogs = auditLogs.length > 0;
  const hasHeaderTiming = Boolean(
    approvals.length > 0 ||
    (p.VerifiedDate && p.VerifiedTime) ||
    (p.ApprovedDate && p.ApprovedTime) ||
    (p.IssuedDate && p.IssuedTime)
  );
  const dataSource: DetailedPermitTat['dataSource'] = hasAuditLogs
    ? 'audit_log'
    : hasHeaderTiming
    ? 'sap_headers'
    : 'unmeasured';

  // 1. Extract dates from chronologically sorted AuditLog if present
  const findAudit = (actionNames: string | string[], statusNames?: string | string[]) => {
    const actions = Array.isArray(actionNames) ? actionNames : [actionNames];
    const statuses = statusNames ? (Array.isArray(statusNames) ? statusNames : [statusNames]) : [];
    const log = auditLogs.find((l: any) => {
      if (!l.EventAt) return false;
      if (actions.length > 0 && actions.includes(l.Action)) return true;
      if (statuses.length > 0 && (statuses.includes(l.NewStatus) || statuses.includes(l.StatusNew) || statuses.includes(l.OldStatus))) return true;
      return false;
    });
    return log ? parseSapDateTime(log.EventAt) : null;
  };

  const createAuditDate = findAudit(['CREATE'], ['INTD', 'CRTD']);
  const gasCreateAuditDate = findAudit(['GAS_CREATE', 'GAS_TEST']);
  const appr1AuditDate = findAudit(['APPR1', 'APPROVE_1', 'APPROVE']);
  const appr2AuditDate = findAudit(['APPR2', 'APPROVE_2']);
  const acceptorAuditDate = findAudit(['ACCEPTOR_APPROVE', 'FIELD_ACCEPT']);
  const areaOpAuditDate = findAudit(['AREA_OPERATOR_COMPLETE', 'AREA_CLEARANCE']);
  const workCompleteAuditDate = findAudit(['WORK_COMPLETE']);
  const acclAuditDate = findAudit(['ACCEPTOR_CLOSE', 'ACCL'], ['ACCL']);
  const aropAuditDate = findAudit(['AREA_OPERATOR_CLOSE', 'AROP'], ['AROP']);
  const closeAuditDate = findAudit(['ISSUER_CLOSE', 'CLOSE', 'CLSD'], ['CLSD', 'CLOS']);

  const gasTestApplicable =
    p.GasTestRequired === 'X' ||
    p.GasTestRequired === 'Y' ||
    Boolean(gasCreateAuditDate) ||
    ['HOT', 'CSE', 'CONF'].includes(permitType);
  const tier2Applicable = permitType !== 'COLD';

  // 2. Extract from Header / Approvals (NO fabricated clock fallbacks!)
  const createHeaderDate = parseSapDateTime(p.Erdat, p.Erzet);
  const createDate = createAuditDate || createHeaderDate || parseSapDateTime(p.ValidFromD, p.ValidFromT);

  let gasDate: Date | null = gasCreateAuditDate;
  if (!gasDate && gasTestApplicable && p.VerifiedDate && p.VerifiedTime) {
    gasDate = parseSapDateTime(p.VerifiedDate, p.VerifiedTime);
  }

  let appr1Date: Date | null = appr1AuditDate;
  if (!appr1Date && approvals.length > 0) {
    const a1 = approvals.find((a: any) => a.RoleId === 'PTW_APPR1' || a.SeqNo === '1' || a.SeqNo === '001');
    if (a1) appr1Date = parseSapDateTime(a1.ActionDate, a1.ActionTime);
  }
  if (!appr1Date && p.VerifiedDate && p.VerifiedTime) {
    appr1Date = parseSapDateTime(p.VerifiedDate, p.VerifiedTime);
  }

  let appr2Date: Date | null = appr2AuditDate;
  if (!appr2Date && approvals.length > 0) {
    const a2 = approvals.find((a: any) => a.RoleId === 'PTW_APPR2' || a.SeqNo === '2' || a.SeqNo === '002');
    if (a2) appr2Date = parseSapDateTime(a2.ActionDate, a2.ActionTime);
  }
  if (!appr2Date && p.ApprovedDate && p.ApprovedTime) {
    appr2Date = parseSapDateTime(p.ApprovedDate, p.ApprovedTime);
  }

  let acceptorDate: Date | null = acceptorAuditDate;
  if (!acceptorDate && approvals.length > 0) {
    const accp = approvals.find((a: any) => a.RoleId === 'PTW_ACCP' || a.RoleId === 'ACCEPTOR');
    if (accp) acceptorDate = parseSapDateTime(accp.ActionDate, accp.ActionTime);
  }

  let areaOpDate: Date | null = areaOpAuditDate;
  if (!areaOpDate && p.IssuedDate && p.IssuedTime) {
    areaOpDate = parseSapDateTime(p.IssuedDate, p.IssuedTime);
  }

  const secDiff = (end: Date, start: Date) =>
    Math.max(0, Math.floor(end.getTime() / 1000) - Math.floor(start.getTime() / 1000));

  // --- Issuance TAT (TAT 1..5): compute only from real observed anchor timestamps ---
  const tat1Sec = createDate && gasDate ? secDiff(gasDate, createDate) : -1;
  const tat2Start = gasDate || createDate;
  const tat2Sec = tat2Start && appr1Date ? secDiff(appr1Date, tat2Start) : -1;
  const tat3Start = appr1Date || tat2Start;
  const tat3Sec = tat3Start && appr2Date ? secDiff(appr2Date, tat3Start) : -1;
  const tat4Start = appr2Date || appr1Date || tat2Start;
  const tat4Sec = tat4Start && acceptorDate ? secDiff(acceptorDate, tat4Start) : -1;
  const tat5Start = acceptorDate || tat4Start;
  const tat5Sec = tat5Start && areaOpDate ? secDiff(areaOpDate, tat5Start) : -1;

  const issuanceEndAnchor = areaOpDate || acceptorDate || appr2Date || appr1Date;
  const hasMeasuredIssuance = Boolean(
    createDate &&
    issuanceEndAnchor &&
    (hasAuditLogs || hasHeaderTiming)
  );

  // Sum measured micro-steps when end-to-end audit events exist, or measure Create -> Final Issuance Header
  const measuredIssuanceParts = [tat1Sec, tat2Sec, tat3Sec, tat4Sec, tat5Sec].filter((v) => v >= 0);
  const issuanceTatSec = hasMeasuredIssuance
    ? hasAuditLogs && measuredIssuanceParts.length > 0
      ? measuredIssuanceParts.reduce((a, b) => a + b, 0)
      : secDiff(issuanceEndAnchor!, createDate!)
    : -1;

  // --- Closing Stages & Steps (TAT C1..C4) ---
  const isWorkFinished = p.WorkCompleted === 'X' || ['ACCL', 'AROP', 'CLSD', 'CLOS'].includes(status);
  const isAcclFinished = p.ClosedByAcceptor === 'X' || ['ACCL', 'AROP', 'CLSD', 'CLOS'].includes(status);
  const isAropFinished = p.ClosedByAreaOpp === 'X' || ['AROP', 'CLSD', 'CLOS'].includes(status);
  const isClosed = ['CLSD', 'CLOS'].includes(status);

  const workFinishDate = parseSapDateTime(p.ValidToD, p.ValidToT);
  let workCompleteDate: Date | null = workCompleteAuditDate;
  if (!workCompleteDate && isWorkFinished && !hasAuditLogs && p.Aedat && p.Aezet) {
    workCompleteDate = parseSapDateTime(p.Aedat, p.Aezet);
  }

  const acclDate: Date | null = acclAuditDate;
  const aropDate: Date | null = aropAuditDate;
  let closedDate: Date | null = closeAuditDate;
  if (!closedDate && isClosed) {
    closedDate = parseSapDateTime(p.Aedat, p.Aezet) || (p.LastChangedAt ? parseSapDateTime(p.LastChangedAt) : null);
  }

  const tatC1Start = areaOpDate || workFinishDate;
  const tatC1Sec = isWorkFinished && workCompleteDate && tatC1Start ? secDiff(workCompleteDate, tatC1Start) : -1;
  const tatC2Sec = isAcclFinished && acclDate && (workCompleteDate || tatC1Start)
    ? secDiff(acclDate, (workCompleteDate || tatC1Start)!)
    : -1;
  const tatC3Sec = isAropFinished && aropDate && acclDate ? secDiff(aropDate, acclDate) : -1;
  const tatC4Sec = isClosed && closedDate && aropDate ? secDiff(closedDate, aropDate) : -1;

  const measuredClosingParts = [tatC1Sec, tatC2Sec, tatC3Sec, tatC4Sec].filter((v) => v >= 0);
  const hasMeasuredClosing = Boolean(
    measuredClosingParts.length > 0 ||
    (isClosed && closedDate && (workCompleteDate || workFinishDate || areaOpDate))
  );

  const closingTatSec = measuredClosingParts.length > 0
    ? measuredClosingParts.reduce((a, b) => a + b, 0)
    : isClosed && closedDate && (workCompleteDate || workFinishDate)
    ? secDiff(closedDate, (workCompleteDate || workFinishDate)!)
    : -1;

  // Prefer actual execution time (WorkComplete - Issued) if both real events exist, else planned ValidTo - Issued
  const validFromDate = parseSapDateTime(p.ValidFromD, p.ValidFromT);
  const effectiveExecStart = areaOpDate || validFromDate;
  const effectiveExecEnd = workCompleteAuditDate || workFinishDate;
  const workTatSec = effectiveExecStart && effectiveExecEnd && effectiveExecEnd.getTime() >= effectiveExecStart.getTime()
    ? secDiff(effectiveExecEnd, effectiveExecStart)
    : status === 'ACTV' || status === 'ISSU'
    ? effectiveExecStart
      ? secDiff(new Date(), effectiveExecStart)
      : -1
    : -1;

  const totalCycleTatSec =
    issuanceTatSec >= 0 || closingTatSec >= 0 || workTatSec >= 0
      ? Math.max(0, issuanceTatSec) + Math.max(0, workTatSec) + Math.max(0, closingTatSec)
      : -1;

  // Rating evaluations aligned with GFL SLA benchmarks
  const getRating = (sec: number, maxOptimalSec = 60, maxAcceptableSec = 1800) => {
    if (sec < 0) return { rating: 'optimal' as const, label: '—' };
    if (sec <= 60) return { rating: 'excellent' as const, label: '🟢 Excellent' };
    if (sec <= maxOptimalSec) return { rating: 'optimal' as const, label: '🟢 Optimal' };
    if (sec <= maxAcceptableSec) return { rating: 'acceptable' as const, label: '🟡 Acceptable' };
    return { rating: 'overrun' as const, label: '🔴 Overrun' };
  };

  const tat1R = getRating(tat1Sec, 1800, 3600);
  const tat2R = getRating(tat2Sec, 1200, 3600);
  const tat3R = getRating(tat3Sec, 1200, 3600);
  const tat4R = getRating(tat4Sec, 1200, 3600);
  const tat5R = getRating(tat5Sec, 1200, 3600);
  const issuanceR = issuanceTatSec < 0
    ? { rating: 'optimal' as const, label: '⏳ Sync Pending' }
    : issuanceTatSec <= 3600
    ? { rating: 'optimal' as const, label: '🟢 Optimal' }
    : issuanceTatSec <= 7200
    ? { rating: 'acceptable' as const, label: '🟡 Acceptable' }
    : { rating: 'overrun' as const, label: '🔴 Overrun' };

  const tatC1R = getRating(tatC1Sec, 900, 1800);
  const tatC2R = getRating(tatC2Sec, 900, 1800);
  const tatC3R = getRating(tatC3Sec, 1800, 2700);
  const tatC4R = getRating(tatC4Sec, 900, 1800);
  const closingR = closingTatSec < 0
    ? { rating: 'optimal' as const, label: hasAuditLogs ? '—' : '⏳ Sync Pending' }
    : closingTatSec <= 2700
    ? { rating: 'optimal' as const, label: '🟢 Optimal' }
    : closingTatSec <= 3600
    ? { rating: 'acceptable' as const, label: '🟡 Acceptable' }
    : { rating: 'overrun' as const, label: '🔴 Overrun' };

  const pastApproval1 = ['APPR', 'ACCP', 'ACTV', 'ISSU', 'ISSD', 'ACCL', 'AROP', 'CLSD', 'CLOS'].includes(status);
  const pastAcceptor = ['ACCP', 'ACTV', 'ISSU', 'ISSD', 'ACCL', 'AROP', 'CLSD', 'CLOS'].includes(status);
  const pastAreaOp = ['ACTV', 'ISSU', 'ISSD', 'ACCL', 'AROP', 'CLSD', 'CLOS'].includes(status);

  // 1. Issuance Steps (TAT 1..5)
  const steps: GranularTatStep[] = [
    {
      stepNo: 1,
      id: 'tat1_gas_prep',
      stage: 'issuance',
      label: gasTestApplicable ? 'Gas Test / Isolation Prep Logged' : 'Safety Prep Check (No Gas Req)',
      fromEvent: 'Permit Created',
      toEvent: gasTestApplicable ? 'Gas Test Logged' : 'Prep Verified',
      startTimestamp: extractLocalTimeString(createDate),
      endTimestamp: extractLocalTimeString(gasDate),
      durationSec: tat1Sec,
      durationFormatted: formatDurationSeconds(tat1Sec, true),
      performance: tat1R.rating,
      performanceLabel: tat1R.label,
      actor: p.SupvName || p.Ernam || 'Gas Tester',
      status: gasDate || pastApproval1 ? 'completed' : status === 'INTD' || status === 'CRTD' ? 'in_progress' : 'pending',
    },
    {
      stepNo: 2,
      id: 'tat2_appr1',
      stage: 'issuance',
      label: 'Approver 1 Review & Signed',
      fromEvent: gasDate ? 'Gas Test Logged' : 'Permit Created',
      toEvent: 'Approver 1 Signed',
      startTimestamp: extractLocalTimeString(tat2Start),
      endTimestamp: extractLocalTimeString(appr1Date),
      durationSec: tat2Sec,
      durationFormatted: formatDurationSeconds(tat2Sec, true),
      performance: tat2R.rating,
      performanceLabel: tat2R.label,
      actor: p.VerifiedBy || 'PTW_APPR1',
      status: appr1Date || pastApproval1 ? 'completed' : status === 'INTD' || status === 'CRTD' ? 'in_progress' : 'pending',
    },
    {
      stepNo: 3,
      id: 'tat3_appr2',
      stage: 'issuance',
      label: tier2Applicable ? 'Approver 2 Review & Authorization' : 'Tier 2 Review (Optional / Skipped)',
      fromEvent: 'Approver 1 Signed',
      toEvent: 'Approver 2 Signed',
      startTimestamp: extractLocalTimeString(tat3Start),
      endTimestamp: extractLocalTimeString(appr2Date),
      durationSec: tat3Sec,
      durationFormatted: formatDurationSeconds(tat3Sec, true),
      performance: tat3R.rating,
      performanceLabel: tat3R.label,
      actor: p.ApprovedBy || 'PTW_APPR2',
      status: appr2Date || pastApproval1 ? 'completed' : appr1Date ? 'in_progress' : 'pending',
    },
    {
      stepNo: 4,
      id: 'tat4_acceptor',
      stage: 'issuance',
      label: 'Permit Acceptor Acceptance (Sec K)',
      fromEvent: 'Approver Signed',
      toEvent: 'Acceptor Accepted',
      startTimestamp: extractLocalTimeString(tat4Start),
      endTimestamp: extractLocalTimeString(acceptorDate),
      durationSec: tat4Sec,
      durationFormatted: formatDurationSeconds(tat4Sec, true),
      performance: tat4R.rating,
      performanceLabel: tat4R.label,
      actor: p.SupvName || 'PTW_ACCP',
      status: acceptorDate || pastAcceptor ? 'completed' : status === 'APPR' ? 'in_progress' : 'pending',
    },
    {
      stepNo: 5,
      id: 'tat5_area_op',
      stage: 'issuance',
      label: 'Area Operator Clearance & Issuance',
      fromEvent: 'Acceptor Accepted',
      toEvent: 'Area Operator Signed',
      startTimestamp: extractLocalTimeString(tat5Start),
      endTimestamp: extractLocalTimeString(areaOpDate),
      durationSec: tat5Sec,
      durationFormatted: formatDurationSeconds(tat5Sec, true),
      performance: tat5R.rating,
      performanceLabel: tat5R.label,
      actor: p.IssuedBy || p.PermitIssuer || 'PTW_AROP',
      status: areaOpDate || pastAreaOp ? 'completed' : status === 'ACCP' ? 'in_progress' : 'pending',
    },
  ];

  // 2. Closing Steps (TAT C1..C4)
  const closingSteps: GranularTatStep[] = [
    {
      stepNo: 'C1',
      id: 'tat_c1_work_complete',
      stage: 'closing',
      label: 'Work Completion Confirmation',
      fromEvent: areaOpDate ? 'Area Operator Cleared (ACTV)' : 'Work Finished on Site',
      toEvent: 'Work Completion Confirmed',
      startTimestamp: extractLocalTimeString(tatC1Start),
      endTimestamp: workCompleteDate ? extractLocalTimeString(workCompleteDate) : undefined,
      durationSec: tatC1Sec,
      durationFormatted: formatDurationSeconds(tatC1Sec, true),
      performance: tatC1R.rating,
      performanceLabel: tatC1R.label,
      actor: p.SupvName || 'Permit Acceptor',
      status: isWorkFinished ? 'completed' : pastAreaOp ? 'in_progress' : 'pending',
    },
    {
      stepNo: 'C2',
      id: 'tat_c2_accl',
      stage: 'closing',
      label: 'Permit Acceptor Handover & Closure',
      fromEvent: 'Work Completion Confirmed',
      toEvent: 'Acceptor Handover Sign-off (ACCL)',
      startTimestamp: workCompleteDate ? extractLocalTimeString(workCompleteDate) : undefined,
      endTimestamp: acclDate ? extractLocalTimeString(acclDate) : undefined,
      durationSec: tatC2Sec,
      durationFormatted: formatDurationSeconds(tatC2Sec, true),
      performance: tatC2R.rating,
      performanceLabel: tatC2R.label,
      actor: p.SupvName || 'Permit Acceptor',
      status: isAcclFinished ? 'completed' : isWorkFinished ? 'in_progress' : 'pending',
    },
    {
      stepNo: 'C3',
      id: 'tat_c3_arop',
      stage: 'closing',
      label: 'Area Operator Site Inspection & De-Isolation',
      fromEvent: 'Acceptor Handover (ACCL)',
      toEvent: 'Area Operator Clearance (AROP)',
      startTimestamp: acclDate ? extractLocalTimeString(acclDate) : undefined,
      endTimestamp: aropDate ? extractLocalTimeString(aropDate) : undefined,
      durationSec: tatC3Sec,
      durationFormatted: formatDurationSeconds(tatC3Sec, true),
      performance: tatC3R.rating,
      performanceLabel: tatC3R.label,
      actor: p.IssuedBy || p.PermitIssuer || 'Area Operator',
      status: isAropFinished ? 'completed' : isAcclFinished ? 'in_progress' : 'pending',
    },
    {
      stepNo: 'C4',
      id: 'tat_c4_clsd',
      stage: 'closing',
      label: 'Issuer Final Authorization & Archival',
      fromEvent: 'Area Operator Clearance (AROP)',
      toEvent: 'Final Closure Sign-off (CLSD)',
      startTimestamp: aropDate ? extractLocalTimeString(aropDate) : undefined,
      endTimestamp: closedDate ? extractLocalTimeString(closedDate) : undefined,
      durationSec: tatC4Sec,
      durationFormatted: formatDurationSeconds(tatC4Sec, true),
      performance: tatC4R.rating,
      performanceLabel: tatC4R.label,
      actor: p.Aenam || p.PermitIssuer || 'Permit Issuer',
      status: isClosed ? 'completed' : isAropFinished ? 'in_progress' : 'pending',
    },
  ];

  const allLifecycleSteps = [...steps, ...closingSteps];

  return {
    permitNo,
    permitType,
    department,
    status,
    isAuditSynced: hasAuditLogs,
    hasMeasuredIssuance,
    hasMeasuredClosing,
    dataSource,
    gasTestApplicable,
    tier2Applicable,
    isLivePending: pendingInfo.isPending,
    pendingStageLabel: pendingInfo.stageLabel,
    pendingAgeMin: pendingInfo.waitMin,

    createdTime: extractLocalTimeString(createDate),
    gasTestTime: extractLocalTimeString(gasDate),
    appr1Time: extractLocalTimeString(appr1Date),
    appr2Time: extractLocalTimeString(appr2Date),
    acceptorTime: extractLocalTimeString(acceptorDate),
    areaOpTime: extractLocalTimeString(areaOpDate),
    workCompleteTime: workCompleteDate ? extractLocalTimeString(workCompleteDate) : undefined,
    acceptorClosureTime: acclDate ? extractLocalTimeString(acclDate) : undefined,
    areaOpClosureTime: aropDate ? extractLocalTimeString(aropDate) : undefined,
    closedTime: closedDate ? extractLocalTimeString(closedDate) : undefined,

    tat1Sec,
    tat2Sec,
    tat3Sec,
    tat4Sec,
    tat5Sec,
    issuanceTatSec,

    tatC1Sec,
    tatC2Sec,
    tatC3Sec,
    tatC4Sec,
    closingTatSec,

    workTatSec,
    totalCycleTatSec,

    tat1Formatted: formatDurationSeconds(tat1Sec, true),
    tat2Formatted: formatDurationSeconds(tat2Sec, true),
    tat3Formatted: formatDurationSeconds(tat3Sec, true),
    tat4Formatted: formatDurationSeconds(tat4Sec, true),
    tat5Formatted: formatDurationSeconds(tat5Sec, true),
    issuanceTatFormatted: formatDurationSeconds(issuanceTatSec, true),

    tatC1Formatted: formatDurationSeconds(tatC1Sec, true),
    tatC2Formatted: formatDurationSeconds(tatC2Sec, true),
    tatC3Formatted: formatDurationSeconds(tatC3Sec, true),
    tatC4Formatted: formatDurationSeconds(tatC4Sec, true),
    closingTatFormatted: formatDurationSeconds(closingTatSec, true),

    workTatFormatted: formatDurationSeconds(workTatSec, true),
    totalCycleTatFormatted: formatDurationSeconds(totalCycleTatSec, true),

    tat1Rating: tat1R.label,
    tat2Rating: tat2R.label,
    tat3Rating: tat3R.label,
    tat4Rating: tat4R.label,
    tat5Rating: tat5R.label,
    issuanceRating: issuanceR.label,

    tatC1Rating: tatC1R.label,
    tatC2Rating: tatC2R.label,
    tatC3Rating: tatC3R.label,
    tatC4Rating: tatC4R.label,
    closingRating: closingR.label,

    steps,
    closingSteps,
    allLifecycleSteps,
  };
}

/**
 * Human-readable duration formatting (e.g., "< 1 min", "18m", "1h 45m", "2d 4h")
 */
export function formatDurationMinutes(minutes?: number | null): string {
  if (minutes === undefined || minutes === null || isNaN(minutes) || minutes < 0) {
    return '—';
  }
  if (minutes < 1) {
    return '< 1 min';
  }
  const totalMins = Math.round(minutes);
  const hrs = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;

  if (hrs === 0) {
    return `${remMins}m`;
  }
  if (hrs < 24) {
    return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
  }
  const days = Math.floor(hrs / 24);
  const remHrs = hrs % 24;
  return remHrs > 0 ? `${days}d ${remHrs}h` : `${days}d`;
}

/**
 * Comprehensive Turnaround Time (TAT) Calculation for Permit-to-Work Lifecycle
 * Evaluates:
 * 1. Creation Time TAT: Initiation to submission
 * 2. Approval Time TAT: Multi-tier review, Area Operator clearance & Acceptor approval
 * 3. Permit Work Time TAT: Execution in field (ValidFrom to ValidTo / WorkCompleted)
 * 4. Permit Closing Time TAT: Acceptor handover, de-isolation & final close
 */
export function calculatePermitTat(p: PermitInfoRecord): PermitTatBreakdown {
  const status = (p.Status || 'CRTD').trim().toUpperCase();
  const pendingInfo = getPermitPendingStageInfo(p);

  // 1. Creation Timestamps
  const createStart = parseSapDateTime(p.Erdat, p.Erzet) || parseSapDateTime(p.ValidFromD, p.ValidFromT);

  // Earliest approval / submission timestamp
  const pAny = p as any;
  const approvals: any[] = Array.isArray(pAny._Approval) ? pAny._Approval : [];
  const rawAuditLogs: any[] = Array.isArray(pAny._AuditLog) ? pAny._AuditLog : [];
  const auditLogs = [...rawAuditLogs].sort((a, b) => {
    const da = parseSapDateTime(a?.EventAt)?.getTime() || 0;
    const db = parseSapDateTime(b?.EventAt)?.getTime() || 0;
    return da - db;
  });

  let earliestApprDate: Date | null = null;
  if (approvals.length > 0) {
    const dates = approvals
      .map((a: any) => parseSapDateTime(a.ActionDate, a.ActionTime))
      .filter((d: any): d is Date => d !== null);
    if (dates.length > 0) {
      earliestApprDate = new Date(Math.min(...dates.map(d => d.getTime())));
    }
  }

  let earliestAuditAfterCreate: Date | null = null;
  if (auditLogs.length > 0) {
    const nonCreateLogs = auditLogs
      .filter((l: any) => l.Action !== 'CREATE' && l.EventAt)
      .map((l: any) => parseSapDateTime(l.EventAt))
      .filter((d: any): d is Date => d !== null);
    if (nonCreateLogs.length > 0) {
      earliestAuditAfterCreate = new Date(Math.min(...nonCreateLogs.map(d => d.getTime())));
    }
  }

  const verifiedDate = parseSapDateTime(p.VerifiedDate, p.VerifiedTime);
  const approvedDate = parseSapDateTime(p.ApprovedDate, p.ApprovedTime);
  const issuedDate = parseSapDateTime(p.IssuedDate, p.IssuedTime);
  const validFromDate = parseSapDateTime(p.ValidFromD, p.ValidFromT);
  const validToDate = parseSapDateTime(p.ValidToD, p.ValidToT);
  const changedDate = parseSapDateTime(p.Aedat, p.Aezet) || (p.LastChangedAt ? parseSapDateTime(p.LastChangedAt) : null);
  const workCompleteAudit = auditLogs.find((l: any) => l.Action === 'WORK_COMPLETE' && l.EventAt);
  const workCompleteAuditDate = workCompleteAudit ? parseSapDateTime(workCompleteAudit.EventAt) : null;

  // --- Step 1: Creation TAT ---
  let creationTatMin: number | undefined;
  let creationStatus: PermitTatStep['status'] = 'na';
  let hasMeasuredCreation = false;
  const creationEnd = earliestApprDate || earliestAuditAfterCreate || verifiedDate || approvedDate;

  if (status === 'CRTD' || status === 'INTD' || status === 'DRAF') {
    if (!creationEnd && createStart) {
      creationStatus = 'in_progress';
      creationTatMin = Math.max(0, Math.round((Date.now() - createStart.getTime()) / 60000));
    } else if (creationEnd && createStart) {
      creationStatus = 'completed';
      hasMeasuredCreation = true;
      creationTatMin = Math.max(0, Math.round((creationEnd.getTime() - createStart.getTime()) / 60000));
    }
  } else if (createStart && creationEnd && creationEnd.getTime() >= createStart.getTime()) {
    creationStatus = 'completed';
    hasMeasuredCreation = true;
    creationTatMin = Math.max(0, Math.round((creationEnd.getTime() - createStart.getTime()) / 60000));
  }

  // --- Step 2: Approval TAT ---
  const approvalStart = creationEnd || createStart;
  let approvalEnd = issuedDate || approvedDate;

  if (!approvalEnd && approvals.length > 0) {
    const apDates = approvals
      .filter((a: any) => a.Action === 'AP' || a.Action === 'APPROVED')
      .map((a: any) => parseSapDateTime(a.ActionDate, a.ActionTime))
      .filter((d: any): d is Date => d !== null);
    if (apDates.length > 0) {
      approvalEnd = new Date(Math.max(...apDates.map(d => d.getTime())));
    }
  }

  let approvalTatMin: number | undefined;
  let approvalStatus: PermitTatStep['status'] = 'pending';
  let hasMeasuredApproval = false;

  if (['SUBM', 'HSE_A', 'AREA_A', 'APPR', 'ACCP'].includes(status)) {
    if (approvalStart && approvalEnd && approvalEnd.getTime() >= approvalStart.getTime()) {
      approvalTatMin = Math.max(0, Math.round((approvalEnd.getTime() - approvalStart.getTime()) / 60000));
      approvalStatus = 'completed';
      hasMeasuredApproval = true;
    } else if (approvalStart) {
      approvalStatus = 'in_progress';
      approvalTatMin = Math.max(0, Math.round((Date.now() - approvalStart.getTime()) / 60000));
    }
  } else if (['ACTV', 'ISSU', 'ISSD', 'ACCL', 'AROP', 'CLSD', 'CLOS'].includes(status)) {
    if (approvalStart && approvalEnd && approvalEnd.getTime() >= approvalStart.getTime()) {
      approvalStatus = 'completed';
      hasMeasuredApproval = true;
      approvalTatMin = Math.max(0, Math.round((approvalEnd.getTime() - approvalStart.getTime()) / 60000));
    } else if (approvalStart && (validFromDate || changedDate)) {
      const proxyEnd = validFromDate || changedDate;
      if (proxyEnd && proxyEnd.getTime() >= approvalStart.getTime()) {
        approvalStatus = 'completed';
        hasMeasuredApproval = true;
        approvalTatMin = Math.max(0, Math.round((proxyEnd.getTime() - approvalStart.getTime()) / 60000));
      } else {
        approvalStatus = 'na';
      }
    } else {
      approvalStatus = 'na';
    }
  } else if (status === 'CRTD' || status === 'INTD' || status === 'DRAF') {
    approvalStatus = 'pending';
  }

  // --- Step 3: Work Execution TAT ---
  const workStart = issuedDate || validFromDate || approvalEnd || approvalStart;
  let workEnd: Date | null = null;
  const isWorkFinished = p.WorkCompleted === 'X' || p.ClosedByAcceptor === 'X' || ['ACCL', 'AROP', 'CLSD', 'CLOS'].includes(status);

  if (isWorkFinished) {
    workEnd = workCompleteAuditDate || validToDate || changedDate;
  }

  let workTatMin: number | undefined;
  let workStatus: PermitTatStep['status'] = 'pending';

  if (status === 'ACTV' || status === 'ISSU' || status === 'ISSD') {
    if (workStart) {
      workStatus = 'in_progress';
      workTatMin = Math.max(0, Math.round((Date.now() - workStart.getTime()) / 60000));
    }
  } else if (isWorkFinished) {
    if (workStart && workEnd && workEnd.getTime() >= workStart.getTime()) {
      workStatus = 'completed';
      workTatMin = Math.max(0, Math.round((workEnd.getTime() - workStart.getTime()) / 60000));
    } else {
      workStatus = 'na';
    }
  }

  // --- Step 4: Permit Closing TAT ---
  const closingStart = workCompleteAuditDate || validToDate || changedDate || workStart;
  let closingEnd: Date | null = null;
  const isClosed = status === 'CLSD' || status === 'CLOS';

  const closeAudit = auditLogs.find((l: any) => ['ISSUER_CLOSE', 'CLOSE', 'CLSD'].includes(l.Action) && l.EventAt);
  if (closeAudit) {
    closingEnd = parseSapDateTime(closeAudit.EventAt);
  } else if (isClosed) {
    closingEnd = changedDate || validToDate;
  }

  let closingTatMin: number | undefined;
  let closingStatus: PermitTatStep['status'] = 'pending';
  let hasMeasuredClosing = false;

  if (status === 'ACCL' || status === 'AROP') {
    if (closingStart) {
      closingStatus = 'in_progress';
      closingTatMin = Math.max(0, Math.round((Date.now() - closingStart.getTime()) / 60000));
    }
  } else if (isClosed) {
    if (closingStart && closingEnd && closingEnd.getTime() >= closingStart.getTime()) {
      closingStatus = 'completed';
      hasMeasuredClosing = true;
      closingTatMin = Math.max(0, Math.round((closingEnd.getTime() - closingStart.getTime()) / 60000));
    } else {
      closingStatus = 'na';
    }
  }

  // Total TAT (only sum when at least one phase is measured)
  const isMeasured = Boolean(hasMeasuredCreation || hasMeasuredApproval || hasMeasuredClosing || workTatMin !== undefined);
  const totalTatMin = isMeasured
    ? (creationTatMin || 0) + (approvalTatMin || 0) + (workTatMin || 0) + (closingTatMin || 0)
    : undefined;

  // Benchmark evaluations & Bottleneck Detection
  const targetWorkMin = validFromDate && validToDate
    ? Math.max(60, Math.round((validToDate.getTime() - validFromDate.getTime()) / 60000))
    : TAT_SLA_TARGETS.WORK;

  const steps: PermitTatStep[] = [
    {
      name: 'creation',
      label: 'Creation & JSA Prep',
      tatMin: creationTatMin,
      tatFormatted: formatDurationMinutes(creationTatMin),
      status: creationStatus,
      startedAt: p.Erdat ? `${p.Erdat} ${p.Erzet || ''}`.trim() : undefined,
      completedAt: creationEnd ? creationEnd.toISOString() : undefined,
      targetMin: TAT_SLA_TARGETS.CREATION,
      isBottleneck: (creationTatMin || 0) > TAT_SLA_TARGETS.CREATION,
      actor: p.Ernam || p.PermitIssuer || 'Issuer',
      detail: 'Safety checks, gas interval, crew & JSA configuration'
    },
    {
      name: 'approval',
      label: 'Multi-Tier Approvals',
      tatMin: approvalTatMin,
      tatFormatted: formatDurationMinutes(approvalTatMin),
      status: approvalStatus,
      startedAt: approvalStart ? approvalStart.toISOString() : undefined,
      completedAt: approvalEnd ? approvalEnd.toISOString() : undefined,
      targetMin: TAT_SLA_TARGETS.APPROVAL,
      isBottleneck: (approvalTatMin || 0) > TAT_SLA_TARGETS.APPROVAL,
      actor: p.ApprovedBy || p.VerifiedBy || 'Approvers',
      detail: 'Tier 1/2 authorization, safety sign-off & Acceptor agreement'
    },
    {
      name: 'work',
      label: 'Work Execution',
      tatMin: workTatMin,
      tatFormatted: formatDurationMinutes(workTatMin),
      status: workStatus,
      startedAt: p.ValidFromD ? `${p.ValidFromD} ${p.ValidFromT || ''}`.trim() : undefined,
      completedAt: workEnd ? workEnd.toISOString() : undefined,
      targetMin: targetWorkMin,
      isBottleneck: (workTatMin || 0) > targetWorkMin,
      actor: p.SupvName || 'Permit Acceptor',
      detail: 'Field execution under active continuous monitoring'
    },
    {
      name: 'closing',
      label: 'De-Isolation & Handback',
      tatMin: closingTatMin,
      tatFormatted: formatDurationMinutes(closingTatMin),
      status: closingStatus,
      startedAt: closingStart ? closingStart.toISOString() : undefined,
      completedAt: closingEnd ? closingEnd.toISOString() : undefined,
      targetMin: TAT_SLA_TARGETS.CLOSING,
      isBottleneck: (closingTatMin || 0) > TAT_SLA_TARGETS.CLOSING,
      actor: p.Aenam || 'Area Operator',
      detail: 'Housekeeping, LOTO normalization & final SAP closure'
    }
  ];

  // Identify primary bottleneck
  let maxOverrun = 0;
  let bottleneckStepName: PermitTatBreakdown['bottleneckStepName'] = 'none';
  let bottleneckReason: string | undefined = undefined;

  steps.forEach(step => {
    if (step.tatMin !== undefined && step.targetMin > 0) {
      const overrun = step.tatMin - step.targetMin;
      if (overrun > maxOverrun) {
        maxOverrun = overrun;
        bottleneckStepName = step.name;
        bottleneckReason = `${step.label} exceeded target SLA (${step.tatFormatted} vs target ${formatDurationMinutes(step.targetMin)})`;
      }
    }
  });

  const overallPerformance: PermitTatBreakdown['overallPerformance'] =
    maxOverrun > 60 ? 'critical' : maxOverrun > 0 ? 'moderate' : 'optimal';

  return {
    creationTatMin,
    approvalTatMin,
    workTatMin,
    closingTatMin,
    totalTatMin,
    creationTat: formatDurationMinutes(creationTatMin),
    approvalTat: formatDurationMinutes(approvalTatMin),
    workTat: formatDurationMinutes(workTatMin),
    closingTat: formatDurationMinutes(closingTatMin),
    totalTat: formatDurationMinutes(totalTatMin),
    steps,
    bottleneckStepName,
    bottleneckReason,
    overallPerformance,
    hasMeasuredCreation,
    hasMeasuredApproval,
    hasMeasuredClosing,
    isMeasured,
    isLivePending: pendingInfo.isPending,
    pendingStageLabel: pendingInfo.stageLabel,
    pendingAgeMin: pendingInfo.waitMin,
  };
}

/**
 * Calculate Turnaround Time for Isolation Certificates
 */
export function calculateIsolationTat(iso: {
  RequestedDate?: string | null;
  RequestedTime?: string;
  ApprovedDate?: string | null;
  ApprovedTime?: string;
  NormalizedDate?: string | null;
  NormalizedTime?: string;
  Status?: string;
  _Item?: Array<any>;
}): PermitTatBreakdown {
  const reqTime = parseSapDateTime(iso.RequestedDate, iso.RequestedTime) || new Date();
  const apprTime = parseSapDateTime(iso.ApprovedDate, iso.ApprovedTime);
  const normTime = parseSapDateTime(iso.NormalizedDate, iso.NormalizedTime);

  // Check items for isolatedAt / normalizedAt
  let firstIsolatedAt: Date | null = null;
  let lastNormalizedAt: Date | null = null;

  if (Array.isArray(iso._Item) && iso._Item.length > 0) {
    const isoDates = iso._Item
      .map(it => parseSapDateTime(it.IsolatedAt))
      .filter((d): d is Date => d !== null);
    if (isoDates.length > 0) {
      firstIsolatedAt = new Date(Math.min(...isoDates.map(d => d.getTime())));
    }

    const normDates = iso._Item
      .map(it => parseSapDateTime(it.NormalizedAt))
      .filter((d): d is Date => d !== null);
    if (normDates.length > 0) {
      lastNormalizedAt = new Date(Math.max(...normDates.map(d => d.getTime())));
    }
  }

  const creationTatMin = apprTime ? Math.max(0, Math.round((apprTime.getTime() - reqTime.getTime()) / 60000)) : 15;
  const approvalTatMin = firstIsolatedAt && apprTime ? Math.max(0, Math.round((firstIsolatedAt.getTime() - apprTime.getTime()) / 60000)) : 25;
  const workTatMin = (lastNormalizedAt || normTime) && (firstIsolatedAt || apprTime)
    ? Math.max(0, Math.round(((lastNormalizedAt || normTime)!.getTime() - (firstIsolatedAt || apprTime)!.getTime()) / 60000))
    : 240;
  const closingTatMin = iso.Status === 'NORM' ? 20 : 0;
  const totalTatMin = creationTatMin + approvalTatMin + workTatMin + closingTatMin;

  const steps: PermitTatStep[] = [
    {
      name: 'creation',
      label: 'Isolation Request',
      tatMin: creationTatMin,
      tatFormatted: formatDurationMinutes(creationTatMin),
      status: 'completed',
      targetMin: 30,
    },
    {
      name: 'approval',
      label: 'Engineering Verification',
      tatMin: approvalTatMin,
      tatFormatted: formatDurationMinutes(approvalTatMin),
      status: iso.Status === 'CRTD' ? 'in_progress' : 'completed',
      targetMin: 60,
    },
    {
      name: 'work',
      label: 'Zero-Energy Boundary Active',
      tatMin: workTatMin,
      tatFormatted: formatDurationMinutes(workTatMin),
      status: iso.Status === 'ISOL' ? 'in_progress' : iso.Status === 'NORM' ? 'completed' : 'pending',
      targetMin: 480,
    },
    {
      name: 'closing',
      label: 'De-Isolation & Normalization',
      tatMin: closingTatMin,
      tatFormatted: formatDurationMinutes(closingTatMin),
      status: iso.Status === 'NORM' ? 'completed' : 'pending',
      targetMin: 45,
    }
  ];

  return {
    creationTatMin,
    approvalTatMin,
    workTatMin,
    closingTatMin,
    totalTatMin,
    creationTat: formatDurationMinutes(creationTatMin),
    approvalTat: formatDurationMinutes(approvalTatMin),
    workTat: formatDurationMinutes(workTatMin),
    closingTat: formatDurationMinutes(closingTatMin),
    totalTat: formatDurationMinutes(totalTatMin),
    steps,
    overallPerformance: 'optimal'
  };
}

/**
 * Converts live SAP permits and isolations into ReportRecord array
 */
export function convertSapToReportRecords(
  sapPermits: PermitInfoRecord[] = [],
  sapIsolations: Array<{
    IsolationNo?: string;
    PermitNo?: string;
    Status?: string;
    RequestedDate?: string | null;
    _Item?: Array<{ IsolType?: string; IsolationPoint?: string }>;
  }> = []
): ReportRecord[] {
  if ((!sapPermits || sapPermits.length === 0) && (!sapIsolations || sapIsolations.length === 0)) {
    return [];
  }

  const permitByNo = new Map<string, PermitInfoRecord>();
  (sapPermits || []).forEach((p) => {
    if (p.Permit_No) permitByNo.set(p.Permit_No.trim().toUpperCase(), p);
  });

  const normalizeDepartment = (rawDept?: string, fallback = 'Mechanical Maintenance'): string => {
    const val = (rawDept || '').trim();
    if (!val) return fallback;
    if (val.includes('ELEC')) return 'Electrical Engineering';
    if (val.includes('CIVIL')) return 'Civil & Structural';
    if (val.includes('INSP')) return 'Static Equipment & Inspection';
    if (val.includes('PIPE')) return 'Piping & Line Breaking';
    if (val.includes('UTIL')) return 'Utilities & Power';
    if (val.includes('INST')) return 'Instrumentation & Control';
    return val;
  };

  const liveConverted: ReportRecord[] = (sapPermits || []).map((p, idx) => {
    const cleanDept = normalizeDepartment(p.ExecDept || p.Arbpl);

    const normalizedPrimary = normalizePermitType((p.PermitType || 'COLD').trim().toUpperCase());

    const rawAdditional: string[] = [];
    const pAny = p as unknown as {
      _WorkType?: Array<{ WorkType?: string; SeqNo?: string }> | { results?: Array<{ WorkType?: string; SeqNo?: string }> };
      additionalTypes?: string[];
      _Safety?: Array<{ Type?: string; Desc?: string }>;
    };

    // 1. Child table _WorkType (supports both direct array and OData V2 results wrapper)
    const workTypes = Array.isArray(pAny._WorkType)
      ? pAny._WorkType
      : Array.isArray((pAny._WorkType as any)?.results)
      ? (pAny._WorkType as any).results
      : [];

    workTypes.forEach((wt: any) => {
      const wtCode = normalizePermitType((wt.WorkType || '').trim().toUpperCase());
      if (wtCode && wtCode !== normalizedPrimary && !rawAdditional.includes(wtCode)) {
        rawAdditional.push(wtCode);
      }
    });

    // 2. Additional types array from local session draft or payload
    if (Array.isArray(pAny.additionalTypes)) {
      pAny.additionalTypes.forEach((t) => {
        const code = normalizePermitType((t || '').trim().toUpperCase());
        if (code && code !== normalizedPrimary && !rawAdditional.includes(code)) {
          rawAdditional.push(code);
        }
      });
    }

    // 3. Fallback: check _Safety TYPE entries if applicable
    if (Array.isArray(pAny._Safety)) {
      pAny._Safety.forEach((s) => {
        if (s.Type) {
          const sType = normalizePermitType(s.Type.trim().toUpperCase());
          if (
            ALL_APPLICATION_PERMIT_TYPES.includes(sType as any) &&
            sType !== normalizedPrimary &&
            !rawAdditional.includes(sType)
          ) {
            rawAdditional.push(sType);
          }
        }
      });
    }

    const tat = calculatePermitTat(p);
    const granularTat = calculateGranularPermitTat(p);

    return {
      id: 1000 + idx,
      date: p.ValidFromD || p.Erdat || todayISO(),
      department: cleanDept,
      category: 'permit',
      type: normalizedPrimary,
      actualType: normalizedPrimary,
      permitNo: p.Permit_No,
      status: p.Status,
      location: p.AreaLoc,
      validFrom: p.ValidFromD || undefined,
      validTo: p.ValidToD || undefined,
      validToTime: p.ValidToT || undefined,
      isHighRisk: isHighRiskPermitType(normalizedPrimary, rawAdditional),
      isOverdue: isPermitOverdue(p),
      gasRequired: p.GasTestRequired === 'X' || p.GasTestRequired === 'Y',
      lotoRequired: p.IsolationRequired === 'X' || p.IsolationRequired === 'Y',
      additionalTypes: rawAdditional.length > 0 ? rawAdditional : undefined,
      rawPermit: p,
      werks: p.Werks || '',
      tplnr: p.Tplnr || '',
      auart: p.Auart || '',
      qmart: p.Qmart || '',
      aufnr: p.Aufnr || '',
      qmnum: p.Qmnum || '',
      ktext: p.Ktext || (p as any).KTEXT || '',
      qmtxt: p.Qmtxt || '',
      jobDesc: p.JobDesc || '',
      equnr: p.Equnr || '',
      tat,
      granularTat,
      creationTat: tat.creationTat,
      approvalTat: tat.approvalTat,
      workTat: tat.workTat,
      closingTat: tat.closingTat,
      totalTat: tat.totalTat,
      creationTatMin: tat.creationTatMin,
      approvalTatMin: tat.approvalTatMin,
      workTatMin: tat.workTatMin,
      closingTatMin: tat.closingTatMin,
      totalTatMin: tat.totalTatMin,
    };
  });

  // Extract isolations linked to permits or from sapIsolations
  const isolationConverted: ReportRecord[] = [];

  // 1. Linked isolations on permit headers
  (sapPermits || []).forEach((p, idx) => {
    if ((p.IsolationRequired === 'Y' || p.IsolationRequired === 'X') && (p.IsolationNo || p.LotoCertNo)) {
      const pType = (p.PermitType || '').toUpperCase();
      const isolType = pType === 'ELEC'
        ? 'ELECTRICAL'
        : pType === 'LBRK' || pType === 'LINE'
        ? 'BLIND_FLANGE'
        : pType === 'CSE' || pType === 'CONF'
        ? 'MECHANICAL'
        : 'VALVE_LOCK';

      const isoTat = calculateIsolationTat({
        RequestedDate: p.Erdat,
        RequestedTime: p.Erzet,
        ApprovedDate: p.ApprovedDate,
        ApprovedTime: p.ApprovedTime,
        Status: 'ISOL',
      });

      isolationConverted.push({
        id: 2000 + idx,
        date: p.ValidFromD || p.Erdat || todayISO(),
        department: normalizeDepartment(p.ExecDept || p.Arbpl, 'Electrical Engineering'),
        category: 'isolation',
        type: isolType,
        permitNo: p.IsolationNo || p.LotoCertNo,
        status: 'ISOL',
        location: p.AreaLoc,
        rawPermit: p,
        werks: p.Werks || '',
        tplnr: p.Tplnr || '',
        auart: p.Auart || '',
        qmart: p.Qmart || '',
        aufnr: p.Aufnr || '',
        qmnum: p.Qmnum || '',
        ktext: p.Ktext || (p as any).KTEXT || '',
        qmtxt: p.Qmtxt || '',
        jobDesc: p.JobDesc || '',
        equnr: p.Equnr || '',
        tat: isoTat,
        creationTat: isoTat.creationTat,
        approvalTat: isoTat.approvalTat,
        workTat: isoTat.workTat,
        closingTat: isoTat.closingTat,
        totalTat: isoTat.totalTat,
        creationTatMin: isoTat.creationTatMin,
        approvalTatMin: isoTat.approvalTatMin,
        workTatMin: isoTat.workTatMin,
        closingTatMin: isoTat.closingTatMin,
        totalTatMin: isoTat.totalTatMin,
      });
    }
  });

  // 2. Direct isolations collection from SAP (enriched with linked permit metadata when available)
  (sapIsolations || []).forEach((iso, idx) => {
    if (iso.IsolationNo && !isolationConverted.some((c) => c.permitNo === iso.IsolationNo)) {
      const linkedPermit = iso.PermitNo ? permitByNo.get(iso.PermitNo.trim().toUpperCase()) : undefined;
      const firstItemType = iso._Item?.[0]?.IsolType || 'MECHANICAL';
      const type = firstItemType.includes('ELEC')
        ? 'ELECTRICAL'
        : firstItemType.includes('BLIND')
        ? 'BLIND_FLANGE'
        : firstItemType.includes('INST')
        ? 'INSTRUMENT'
        : 'MECHANICAL';

      const fallbackIsoDept =
        type === 'ELECTRICAL'
          ? 'Electrical Engineering'
          : type === 'BLIND_FLANGE'
          ? 'Piping & Line Breaking'
          : type === 'INSTRUMENT'
          ? 'Instrumentation & Control'
          : 'Mechanical Maintenance';

      const isoTat = calculateIsolationTat(iso);

      isolationConverted.push({
        id: 3000 + idx,
        date: iso.RequestedDate || linkedPermit?.ValidFromD || linkedPermit?.Erdat || todayISO(),
        department: linkedPermit ? normalizeDepartment(linkedPermit.ExecDept || linkedPermit.Arbpl, fallbackIsoDept) : fallbackIsoDept,
        category: 'isolation',
        type,
        permitNo: iso.IsolationNo,
        status: iso.Status || 'CRTD',
        location: iso._Item?.[0]?.IsolationPoint || linkedPermit?.AreaLoc || '',
        werks: (iso as any).Plant || (iso as any).Werks || linkedPermit?.Werks || '',
        tplnr: (iso as any).FunctionalLoc || (iso as any).Tplnr || linkedPermit?.Tplnr || '',
        rawPermit: linkedPermit,
        tat: isoTat,
        creationTat: isoTat.creationTat,
        approvalTat: isoTat.approvalTat,
        workTat: isoTat.workTat,
        closingTat: isoTat.closingTat,
        totalTat: isoTat.totalTat,
        creationTatMin: isoTat.creationTatMin,
        approvalTatMin: isoTat.approvalTatMin,
        workTatMin: isoTat.workTatMin,
        closingTatMin: isoTat.closingTatMin,
        totalTatMin: isoTat.totalTatMin,
      });
    }
  });

  const combined = [...liveConverted, ...isolationConverted];
  return combined.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
}

export interface AssetHotspot {
  assetKey: string;
  label: string;
  sublabel: string;
  totalCount: number;
  highRiskCount: number;
  breakdownCount: number;
}

/**
 * Identifies top Functional Locations / Equipment Tags generating permits so engineering leads can target chronic hotspots.
 */
export function computeAssetHotspots(records: ReportRecord[], limit = 5): AssetHotspot[] {
  const map = new Map<string, AssetHotspot>();
  records
    .filter((r) => r.category === 'permit')
    .forEach((r) => {
      const tplnr = (r.tplnr || r.rawPermit?.Tplnr || '').trim();
      const equnr = (r.equnr || r.rawPermit?.Equnr || '').trim();
      const loc = (r.location || '').trim();
      const key = tplnr || equnr || loc;
      if (!key) return;

      const existing = map.get(key) || {
        assetKey: key,
        label: tplnr || equnr || loc,
        sublabel: equnr && tplnr ? `Equip: ${equnr}` : loc && key !== loc ? loc : r.department,
        totalCount: 0,
        highRiskCount: 0,
        breakdownCount: 0,
      };
      existing.totalCount += 1;
      if (r.isHighRisk) existing.highRiskCount += 1;
      const auart = (r.auart || '').toUpperCase();
      const qmart = (r.qmart || '').toUpperCase();
      if (auart === 'PM02' || qmart === 'M2') existing.breakdownCount += 1;
      map.set(key, existing);
    });

  return [...map.values()]
    .sort((a, b) => b.totalCount - a.totalCount || b.breakdownCount - a.breakdownCount)
    .slice(0, limit);
}

export interface MaintenanceMixSummary {
  totalPermits: number;
  preventiveCount: number;
  correctiveCount: number;
  shutdownCount: number;
  notificationCount: number;
  blankOrRoutineCount: number;
}

/**
 * Classifies SAP PM Maintenance Order & Notification origin across permit volume for management reporting.
 */
export function computeMaintenanceMix(records: ReportRecord[]): MaintenanceMixSummary {
  const permits = records.filter((r) => r.category === 'permit');
  let preventiveCount = 0;
  let correctiveCount = 0;
  let shutdownCount = 0;
  let notificationCount = 0;
  let blankOrRoutineCount = 0;

  permits.forEach((r) => {
    const auart = (r.auart || '').trim().toUpperCase();
    const qmart = (r.qmart || '').trim().toUpperCase();
    if (auart === 'PM01') preventiveCount++;
    else if (auart === 'PM03') shutdownCount++;
    else if (auart === 'PM02' || qmart === 'M2') correctiveCount++;
    else if (qmart) notificationCount++;
    else if (auart) preventiveCount++;
    else blankOrRoutineCount++;
  });

  return {
    totalPermits: permits.length,
    preventiveCount,
    correctiveCount,
    shutdownCount,
    notificationCount,
    blankOrRoutineCount,
  };
}

const USER_PLACEHOLDERS = new Set(['', 'SAP', 'ISSUER', 'PENDING', '—', '-', 'N/A', 'UNKNOWN', 'NONE']);

/**
 * Extracts a normalized uppercase SAP User ID and readable display label from SAP actor strings
 * such as "VERTIF-V" or "Verti VERTIF-V (VERTIF-V)".
 */
export function normalizeUserActorKey(raw?: string | null): { userId: string; displayLabel: string } | null {
  const clean = (raw || '').trim();
  if (!clean || USER_PLACEHOLDERS.has(clean.toUpperCase())) return null;

  const parenMatch = clean.match(/^(.*?)\(([^()]+)\)\s*$/);
  if (parenMatch) {
    const innerId = parenMatch[2].trim().toUpperCase();
    if (innerId && !USER_PLACEHOLDERS.has(innerId)) {
      return { userId: innerId, displayLabel: clean };
    }
  }

  return { userId: clean.toUpperCase(), displayLabel: clean };
}

export interface UserPermitCreatorStats {
  userId: string;
  displayName: string;
  totalCreated: number;
  sharePct: number;
  highRiskCount: number;
  coldWorkCount: number;
  activeCount: number;
  pendingCount: number;
  closedCount: number;
  rejectedCount: number;
  rejectionRatePct: number;
  overdueCount: number;
  lotoRequiredCount: number;
  lotoCompliantCount: number;
  gasRequiredCount: number;
  gasCompliantCount: number;
  compliancePct: number | null;
  measuredApprovalCount: number;
  avgApprovalTatMin: number | null;
  measuredTotalCount: number;
  avgTotalTatMin: number | null;
  lastCreatedDate: string | null;
  topCategory: string | null;
  records: ReportRecord[];
}

/**
 * Aggregates per-user permit creation volume and performance metrics strictly from live permit records.
 */
export function computeUserCreatorPerformance(records: ReportRecord[]): UserPermitCreatorStats[] {
  const permitRows = records.filter((r) => r.category === 'permit');
  const totalPermits = permitRows.length;

  interface Bucket {
    userId: string;
    displayName: string;
    highRiskCount: number;
    coldWorkCount: number;
    activeCount: number;
    pendingCount: number;
    closedCount: number;
    rejectedCount: number;
    overdueCount: number;
    lotoRequiredCount: number;
    lotoCompliantCount: number;
    gasRequiredCount: number;
    gasCompliantCount: number;
    approvalTatSum: number;
    measuredApprovalCount: number;
    totalTatSum: number;
    measuredTotalCount: number;
    lastCreatedDate: string | null;
    categoryCounts: Record<string, number>;
    records: ReportRecord[];
  }

  const map = new Map<string, Bucket>();

  for (const r of permitRows) {
    const rawErnam = normalizeUserActorKey(r.rawPermit?.Ernam);
    const rawIssuer = normalizeUserActorKey(r.rawPermit?.PermitIssuer);
    const actor = rawErnam || rawIssuer || { userId: 'UNASSIGNED', displayLabel: 'Unassigned / Legacy' };

    // Prefer formatted display name from PermitIssuer when its ID matches Ernam
    const preferredDisplay =
      rawErnam && rawIssuer && rawIssuer.userId === rawErnam.userId && rawIssuer.displayLabel.length > rawErnam.displayLabel.length
        ? rawIssuer.displayLabel
        : actor.displayLabel;

    let bucket = map.get(actor.userId);
    if (!bucket) {
      bucket = {
        userId: actor.userId,
        displayName: preferredDisplay,
        highRiskCount: 0,
        coldWorkCount: 0,
        activeCount: 0,
        pendingCount: 0,
        closedCount: 0,
        rejectedCount: 0,
        overdueCount: 0,
        lotoRequiredCount: 0,
        lotoCompliantCount: 0,
        gasRequiredCount: 0,
        gasCompliantCount: 0,
        approvalTatSum: 0,
        measuredApprovalCount: 0,
        totalTatSum: 0,
        measuredTotalCount: 0,
        lastCreatedDate: null,
        categoryCounts: {},
        records: [],
      };
      map.set(actor.userId, bucket);
    } else if (preferredDisplay.length > bucket.displayName.length) {
      bucket.displayName = preferredDisplay;
    }

    bucket.records.push(r);
    if (r.isHighRisk) bucket.highRiskCount += 1;
    if (normalizePermitType(r.type) === 'COLD') bucket.coldWorkCount += 1;

    const statusGroup = formatPermitStatusLabel(r.status).group;
    if (statusGroup === 'ACTIVE') bucket.activeCount += 1;
    else if (statusGroup === 'CLOSED') bucket.closedCount += 1;
    else if (statusGroup === 'REJECTED') bucket.rejectedCount += 1;
    else bucket.pendingCount += 1;

    if (r.isOverdue) bucket.overdueCount += 1;

    if (r.lotoRequired) {
      bucket.lotoRequiredCount += 1;
      if (Boolean(r.rawPermit?.IsolationNo || r.rawPermit?.LotoCertNo)) {
        bucket.lotoCompliantCount += 1;
      }
    }
    if (r.gasRequired) {
      bucket.gasRequiredCount += 1;
      if (statusGroup === 'ACTIVE' || statusGroup === 'CLOSED' || statusGroup === 'CLOSURE') {
        bucket.gasCompliantCount += 1;
      }
    }

    if (r.tat?.hasMeasuredApproval && typeof r.tat.approvalTatMin === 'number' && r.tat.approvalTatMin >= 0) {
      bucket.approvalTatSum += r.tat.approvalTatMin;
      bucket.measuredApprovalCount += 1;
    }
    if (r.tat?.isMeasured && typeof r.tat.totalTatMin === 'number' && r.tat.totalTatMin >= 0) {
      bucket.totalTatSum += r.tat.totalTatMin;
      bucket.measuredTotalCount += 1;
    }

    const createdDt = (r.rawPermit?.Erdat || r.date || '').trim();
    if (createdDt && (!bucket.lastCreatedDate || createdDt > bucket.lastCreatedDate)) {
      bucket.lastCreatedDate = createdDt;
    }

    const catKey = normalizePermitType(r.type);
    bucket.categoryCounts[catKey] = (bucket.categoryCounts[catKey] || 0) + 1;
  }

  return Array.from(map.values())
    .map((b): UserPermitCreatorStats => {
      const created = b.records.length;
      const totalReqChecks = b.lotoRequiredCount + b.gasRequiredCount;
      const totalCompliantChecks = b.lotoCompliantCount + b.gasCompliantCount;
      const topEntry = Object.entries(b.categoryCounts).sort((a, z) => z[1] - a[1])[0];

      return {
        userId: b.userId,
        displayName: b.displayName,
        totalCreated: created,
        sharePct: totalPermits > 0 ? Math.round((created / totalPermits) * 100) : 0,
        highRiskCount: b.highRiskCount,
        coldWorkCount: b.coldWorkCount,
        activeCount: b.activeCount,
        pendingCount: b.pendingCount,
        closedCount: b.closedCount,
        rejectedCount: b.rejectedCount,
        rejectionRatePct: created > 0 ? Math.round((b.rejectedCount / created) * 100) : 0,
        overdueCount: b.overdueCount,
        lotoRequiredCount: b.lotoRequiredCount,
        lotoCompliantCount: b.lotoCompliantCount,
        gasRequiredCount: b.gasRequiredCount,
        gasCompliantCount: b.gasCompliantCount,
        compliancePct: totalReqChecks > 0 ? Math.round((totalCompliantChecks / totalReqChecks) * 100) : null,
        measuredApprovalCount: b.measuredApprovalCount,
        avgApprovalTatMin: b.measuredApprovalCount > 0 ? Math.round(b.approvalTatSum / b.measuredApprovalCount) : null,
        measuredTotalCount: b.measuredTotalCount,
        avgTotalTatMin: b.measuredTotalCount > 0 ? Math.round(b.totalTatSum / b.measuredTotalCount) : null,
        lastCreatedDate: b.lastCreatedDate,
        topCategory: topEntry ? topEntry[0] : null,
        records: b.records,
      };
    })
    .sort((a, b) => b.totalCreated - a.totalCreated || b.highRiskCount - a.highRiskCount || a.userId.localeCompare(b.userId));
}

export interface UserSignerPerformanceStats {
  userId: string;
  displayName: string;
  totalActions: number;
  verifiedCount: number;
  approvedCount: number;
  issuedCount: number;
  highRiskHandledCount: number;
  measuredResponseCount: number;
  avgResponseMin: number | null;
  records: ReportRecord[];
}

/**
 * Aggregates verification, approval, and issuance activity by SAP User ID from header sign-off timestamps.
 */
export function computeUserSignerPerformance(records: ReportRecord[]): UserSignerPerformanceStats[] {
  const permitRows = records.filter((r) => r.category === 'permit' && r.rawPermit);

  interface SignerBucket {
    userId: string;
    displayName: string;
    totalActions: number;
    verifiedCount: number;
    approvedCount: number;
    issuedCount: number;
    highRiskPermits: Set<string>;
    permitMap: Map<string, ReportRecord>;
    responseMinSum: number;
    measuredResponseCount: number;
  }

  const map = new Map<string, SignerBucket>();

  const ensureBucket = (actor: { userId: string; displayLabel: string }): SignerBucket => {
    let bucket = map.get(actor.userId);
    if (!bucket) {
      bucket = {
        userId: actor.userId,
        displayName: actor.displayLabel,
        totalActions: 0,
        verifiedCount: 0,
        approvedCount: 0,
        issuedCount: 0,
        highRiskPermits: new Set(),
        permitMap: new Map(),
        responseMinSum: 0,
        measuredResponseCount: 0,
      };
      map.set(actor.userId, bucket);
    } else if (actor.displayLabel.length > bucket.displayName.length) {
      bucket.displayName = actor.displayLabel;
    }
    return bucket;
  };

  for (const r of permitRows) {
    const p = r.rawPermit!;
    const baseStart = parseSapDateTime(p.Erdat, p.Erzet);
    const verifiedAt = parseSapDateTime(p.VerifiedDate, p.VerifiedTime);
    const approvedAt = parseSapDateTime(p.ApprovedDate, p.ApprovedTime);
    const issuedAt = parseSapDateTime(p.IssuedDate, p.IssuedTime);

    const recordAction = (
      rawUser: string | undefined,
      role: 'verified' | 'approved' | 'issued',
      fromDt: Date | null,
      atDt: Date | null
    ) => {
      const actor = normalizeUserActorKey(rawUser);
      if (!actor) return;
      const bucket = ensureBucket(actor);
      bucket.totalActions += 1;
      if (role === 'verified') bucket.verifiedCount += 1;
      else if (role === 'approved') bucket.approvedCount += 1;
      else bucket.issuedCount += 1;

      bucket.permitMap.set(r.permitNo, r);
      if (r.isHighRisk) bucket.highRiskPermits.add(r.permitNo);

      if (fromDt && atDt) {
        const diffMin = Math.round((atDt.getTime() - fromDt.getTime()) / 60000);
        if (diffMin >= 0 && diffMin <= 30 * 24 * 60) {
          bucket.responseMinSum += diffMin;
          bucket.measuredResponseCount += 1;
        }
      }
    };

    recordAction(p.VerifiedBy, 'verified', baseStart, verifiedAt);
    recordAction(p.ApprovedBy, 'approved', verifiedAt || baseStart, approvedAt);
    recordAction(p.IssuedBy, 'issued', approvedAt || baseStart, issuedAt);
  }

  return Array.from(map.values())
    .map((b): UserSignerPerformanceStats => ({
      userId: b.userId,
      displayName: b.displayName,
      totalActions: b.totalActions,
      verifiedCount: b.verifiedCount,
      approvedCount: b.approvedCount,
      issuedCount: b.issuedCount,
      highRiskHandledCount: b.highRiskPermits.size,
      measuredResponseCount: b.measuredResponseCount,
      avgResponseMin:
        b.measuredResponseCount > 0 ? Math.round(b.responseMinSum / b.measuredResponseCount) : null,
      records: Array.from(b.permitMap.values()),
    }))
    .sort((a, b) => b.totalActions - a.totalActions || a.userId.localeCompare(b.userId));
}
