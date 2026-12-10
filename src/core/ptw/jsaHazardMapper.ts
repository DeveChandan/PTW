import type { HazardControlRecord } from '../types/ptw.types';
import type { JsaStepRow } from '../api/modules/jsa.api';

const JSA_REMARKS_PREFIX = '[JSA';

function sanitizeJsaText(value: string): string {
  return String(value || '')
    .replace(/\|/g, '/')
    .replace(/\]/g, ')');
}

export function compactResponsibleUser(responsibility: string): string {
  const upper = (responsibility || '').trim().toUpperCase();
  if (!upper) return 'PROCESS';
  if (upper.includes('CONTRACTOR')) return 'CONTRACTOR';
  if (upper.includes('AREA OPERATOR') || upper.includes('AREA_OPP')) return 'AREA_OPP';
  if (upper.includes('ACCEPTER') || upper.includes('ACCEPTOR')) return 'ACCEPTER';
  if (upper.includes('ISSUER')) return 'ISSUER';
  if (upper.includes('APPROVER')) return 'APPROVER';
  if (upper.includes('PROCESS')) return 'PROCESS';
  return upper.replace(/[^A-Z0-9_]/g, '').slice(0, 12) || 'PROCESS';
}

export function isJsaHazardRow(hazard?: Partial<HazardControlRecord> | null): boolean {
  if (!hazard) return false;
  const code = (hazard.HazardCode || '').trim().toUpperCase();
  if (code === 'JSA') return true;
  if (String(hazard.Remarks || '').trim().startsWith(JSA_REMARKS_PREFIX)) return true;
  return Boolean(String(hazard.BasicStep || '').trim() || String(hazard.JsaTemplateName || '').trim());
}

/**
 * Encodes a 5-column JSA row into SAP _HazardControl within exact schema limits:
 * - Dedicated SAP JSA columns: Plant (10), JsaTemplateName (100), Location (100),
 *   BasicStep (255), Responsibility (255), RiskDetails (255)
 * - HazardCode (10): 'JSA'
 * - ControlCode (10): 'JSA01', 'JSA02', ...
 * - RiskLevel (10): numeric 5x5 score ('1'..'25', default '4')
 * - HazardDesc (255): PotentialHazard
 * - ControlDesc (255): SafeguardCtrl
 * - Remarks (255): [JSA|BasicStep=...|Risk=...|Resp=...|Tpl=...] fallback
 * - ResponsibleUser (12): short SAP role code
 */
export function jsaRowToHazardControl(
  row: JsaStepRow,
  index: number,
  options?: { riskScore?: string; templateName?: string; plant?: string; location?: string }
): HazardControlRecord {
  const step = sanitizeJsaText(row.basicStep || '');
  const hazard = sanitizeJsaText(row.potentialHazard || '');
  const risk = sanitizeJsaText(row.riskDetails || '');
  const safeguard = sanitizeJsaText(row.safeguardCtrl || '');
  const resp = sanitizeJsaText(row.responsibility || '');
  const tpl = sanitizeJsaText(options?.templateName || row.templateName || '').trim();
  const plant = String(options?.plant ?? row.plant ?? '').trim().slice(0, 10);
  const location = String(options?.location ?? row.location ?? '').trim().slice(0, 100);

  // Budget Remarks within 255 chars without trimming user spaces around '|'
  const maxRemarks = 255;
  const tplPart = tpl ? `|Tpl=${tpl.slice(0, 35)}` : '';
  const respPart = `|Resp=${resp.slice(0, 55)}`;
  const riskPart = `|Risk=${risk.slice(0, 55)}`;
  const overhead = '[JSA|BasicStep=' + ']' + riskPart + respPart + tplPart;
  const remainingForStep = Math.max(20, maxRemarks - overhead.length);
  const remarks = `[JSA|BasicStep=${step.slice(0, remainingForStep)}${riskPart}${respPart}${tplPart}]`.slice(
    0,
    maxRemarks
  );

  return {
    PermitNo: '',
    ItemNo: String(index + 1),
    Plant: plant,
    JsaTemplateName: tpl.slice(0, 100),
    Location: location,
    BasicStep: step.slice(0, 255),
    Responsibility: resp.slice(0, 255),
    RiskDetails: risk.slice(0, 255),
    HazardCode: 'JSA',
    // SAP HazardControl validation requires non-empty HazardDesc & ControlDesc; '-' decodes back to ''
    HazardDesc: (hazard.trim() ? hazard : '-').slice(0, 255),
    ControlCode: `JSA${String(index + 1).padStart(2, '0')}`.slice(0, 10),
    ControlDesc: (safeguard.trim() ? safeguard : '-').slice(0, 255),
    ControlStatus: 'OPEN',
    ResponsibleUser: compactResponsibleUser(resp),
    VerifiedBy: '',
    VerifiedAt: null,
    Remarks: remarks
  };
}

export function hazardControlToJsaRow(
  hazard: Partial<HazardControlRecord>,
  index: number
): JsaStepRow {
  const remarks = String(hazard.Remarks || '');
  let basicStep = '';
  let riskDetails = '';
  let responsibility = String(hazard.ResponsibleUser || '');
  let templateName = '';
  let hasStructuredRemarks = false;

  if (remarks.startsWith('[JSA|')) {
    hasStructuredRemarks = true;
    const inner = remarks.endsWith(']') ? remarks.slice(5, -1) : remarks.slice(5);
    for (const part of inner.split('|')) {
      const eq = part.indexOf('=');
      if (eq === -1) continue;
      const key = part.slice(0, eq).trim().toLowerCase();
      const val = part.slice(eq + 1);
      if (key === 'basicstep') basicStep = val;
      else if (key === 'risk') riskDetails = val;
      else if (key === 'resp') responsibility = val;
      else if (key === 'tpl') templateName = val;
    }
  } else {
    const innerMatch = /^\[JSA\s+(.+)\]$/.exec(remarks.trim());
    if (innerMatch) {
      hasStructuredRemarks = true;
      const parts = innerMatch[1].split('|').map((p) => p.trim());
      for (const part of parts) {
        const eq = part.indexOf('=');
        if (eq === -1) continue;
        const key = part.slice(0, eq).trim().toLowerCase();
        const val = part.slice(eq + 1).trim();
        if (key === 'basicstep') basicStep = val;
        else if (key === 'risk') riskDetails = val;
        else if (key === 'resp') responsibility = val;
        else if (key === 'tpl') templateName = val;
      }
    }
  }

  const rawHazDesc = String(hazard.HazardDesc || '');
  const rawCtrlDesc = String(hazard.ControlDesc || '');
  const hasDirectBasicStep = hazard.BasicStep !== undefined && hazard.BasicStep !== '';
  const hasDirectRisk = hazard.RiskDetails !== undefined && hazard.RiskDetails !== '';
  const hasDirectResp = hazard.Responsibility !== undefined && hazard.Responsibility !== '';
  const hasDirectTpl = hazard.JsaTemplateName !== undefined && hazard.JsaTemplateName !== '';

  return {
    stepSeq: String(index + 1),
    basicStep: hasDirectBasicStep
      ? String(hazard.BasicStep)
      : hasStructuredRemarks
        ? basicStep
        : rawHazDesc.trim() === '-'
          ? ''
          : rawHazDesc,
    potentialHazard: rawHazDesc.trim() === '-' ? '' : rawHazDesc,
    riskDetails: hasDirectRisk
      ? String(hazard.RiskDetails)
      : hasStructuredRemarks
        ? riskDetails
        : hazard.RiskLevel
          ? `Score ${hazard.RiskLevel}`
          : '',
    safeguardCtrl: rawCtrlDesc.trim() === '-' ? '' : rawCtrlDesc,
    responsibility: hasDirectResp
      ? String(hazard.Responsibility)
      : hasStructuredRemarks
        ? responsibility
        : responsibility || 'PROCESS',
    templateName: (hasDirectTpl ? String(hazard.JsaTemplateName) : templateName) || undefined,
    plant: hazard.Plant ? String(hazard.Plant) : undefined,
    location: hazard.Location ? String(hazard.Location) : undefined
  };
}

export function extractPermitJsaRows(
  permitOrHazards:
    | { _HazardControl?: Partial<HazardControlRecord>[] }
    | Partial<HazardControlRecord>[]
    | null
    | undefined
): JsaStepRow[] {
  const list = Array.isArray(permitOrHazards)
    ? permitOrHazards
    : Array.isArray(permitOrHazards?._HazardControl)
      ? permitOrHazards._HazardControl
      : [];

  return list
    .filter((h) => isJsaHazardRow(h))
    .map((h, idx) => hazardControlToJsaRow(h, idx));
}
