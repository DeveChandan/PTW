import type { SapIsolationHeader } from '../../types/isolation.types';
import schema from '../permitCreateSchema.json';

/**
 * ELECTRICAL ('ELEC') isolation points do not require Lock / Tag No at creation
 * (assigned later during isolation approval).
 * Process/Mechanical ('MECH') and Inhibits & Overrides ('INHOVR') require Lock / Tag No at creation.
 */
export function isLockTagRequiredForIsolType(isolType?: string): boolean {
  return (isolType || '').trim().toUpperCase() !== 'ELEC';
}

/**
 * Validates that all non-ELEC isolation points have a Lock / Tag No before creation/save.
 */
export function validateIsolationPointsLockTags(
  points: ReadonlyArray<{ IsolType?: string; LockTagNo?: string; IsolationPoint?: string }>
): string | null {
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (isLockTagRequiredForIsolType(pt.IsolType) && !(pt.LockTagNo || '').trim()) {
      const typeLabel = (pt.IsolType || 'MECH').trim().toUpperCase();
      const namePart = pt.IsolationPoint?.trim() ? ` (${pt.IsolationPoint.trim()})` : '';
      return `Danger Lock / Tag No is mandatory for ${typeLabel} isolation point #${i + 1}${namePart}.`;
    }
  }
  return null;
}

export const CLOSED_PERMIT_STATUSES_FOR_DEISOLATION = new Set(['CLSD', 'CLOS', 'REJT', 'CANC']);

/**
 * Prevents de-isolating/normalizing an isolation certificate when it is linked
 * to a work permit that is not yet closed (CLSD/CLOS/REJT/CANC).
 */
export function canDeisolateForLinkedPermit(
  permitNo?: string | null,
  permitStatus?: string | null,
  loading = false
): { allowed: boolean; reason?: string } {
  const cleanPermitNo = (permitNo || '').trim();
  if (!cleanPermitNo) {
    return { allowed: true };
  }
  if (loading) {
    return {
      allowed: false,
      reason: `Checking linked Permit ${cleanPermitNo} status in SAP before de-isolation...`
    };
  }
  const cleanStatus = (permitStatus || '').trim().toUpperCase();
  if (!cleanStatus) {
    return {
      allowed: false,
      reason: `Unable to verify status of linked Permit ${cleanPermitNo}. Refresh permit status to confirm it is closed (CLSD) before de-isolating.`
    };
  }
  if (CLOSED_PERMIT_STATUSES_FOR_DEISOLATION.has(cleanStatus)) {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason: `Linked Permit ${cleanPermitNo} is currently ${cleanStatus}. Close the permit (CLSD) before de-isolating.`
  };
}

export function prepareIsolationCreate(payload: Partial<SapIsolationHeader>): Record<string, unknown> {
  if (typeof payload.PermitNo !== 'string' || payload.PermitNo.length > 10) throw new Error('Permit number must be at most 10 characters.');
  if (!payload._Item?.length) throw new Error('Add at least one isolation point.');
  const isTemplate = Boolean(
    payload.IsTemplate === 'X' ||
    (payload as any).isTemplate === true
  );
  const body: Record<string, unknown> = {
    PermitNo: payload.PermitNo.trim(),
    Remarks: payload.Remarks?.trim() || '',
    description: payload.description?.trim() || '',
    IsTemplate: isTemplate ? 'X' : ' '
  };
  if (String(body.Remarks).length > 255) throw new Error('Remarks must be at most 255 characters.');
  if (String(body.description).length > 255) throw new Error('Description must be at most 255 characters.');
  body._Item = payload._Item.map(point => {
    const row: Record<string, unknown> = {};
    for (const key of ['ReferenceType', 'ReferenceId', 'IsolationPoint', 'IsolType', 'IsolMethod', 'IsolatedState', 'DeIsolatedState', 'LockTagNo', 'Remarks'] as const) {
      const value = point[key] || '';
      const limit = Number(schema.ItemType[key].maxLength);
      if (typeof value !== 'string' || value.length > limit) throw new Error(`${key} must be text of up to ${limit} characters.`);
      row[key] = value.trim();
    }
    if (!row.IsolationPoint || !row.ReferenceType || !row.ReferenceId || !row.IsolType || !row.IsolMethod) throw new Error('Complete each point, reference, type and method.');
    // Creation proposes points. Certification and actors are assigned through SAP actions.
    return { ...row, IsIsolated: '', IsolatedBy: '', IsolatedAt: null, ZeroEnergyConf: '', ZeroEnergyBy: '', ZeroEnergyAt: null,
      IsNormalized: '', NormalizedBy: '', NormalizedAt: null };
  });
  return body;
}
