import type { WorkerRecord } from '../../core/types/ptw.types';
import { sanitizePhoneNumber } from '../../core/utils/phoneValidation';

export const CREW_LEDGER_ROW_COUNT = 14;

export interface CrewLedgerSlot {
  slotNo: number;
  WorkerTypeCode: string;
  WorkerName: string;
  PhoneNo: string;
  EmpId: string;
  ContractorId: string;
  ContractorName: string;
  Shift: string;
}

/**
 * Builds an editable 14-row (or larger if existing workers exceed 14) crew ledger grid
 * pre-populated with any existing WorkerRecord entries.
 */
export function buildCrewLedgerSlots(
  workers: WorkerRecord[] = [],
  defaultType = 'EMP',
  defaultShift = 'G',
  rowCount = CREW_LEDGER_ROW_COUNT
): CrewLedgerSlot[] {
  const totalRows = Math.max(rowCount, workers.length);
  const cleanType = (defaultType || 'EMP').trim().toUpperCase() || 'EMP';
  const cleanShift = (defaultShift || 'G').trim() || 'G';

  return Array.from({ length: totalRows }, (_, idx) => {
    const existing = workers[idx];
    if (existing) {
      return {
        slotNo: idx + 1,
        WorkerTypeCode: (existing.WorkerTypeCode || cleanType).trim().toUpperCase(),
        WorkerName: existing.WorkerName || '',
        PhoneNo: existing.PhoneNo || '',
        EmpId: existing.EmpId || '',
        ContractorId: existing.ContractorId || '',
        ContractorName: existing.ContractorName || '',
        Shift: existing.Shift || cleanShift
      };
    }
    return {
      slotNo: idx + 1,
      WorkerTypeCode: cleanType,
      WorkerName: '',
      PhoneNo: '',
      EmpId: '',
      ContractorId: '',
      ContractorName: '',
      Shift: cleanShift
    };
  });
}

/**
 * Extracts active WorkerRecord items from filled crew ledger slots (non-empty WorkerName)
 * and sequentially numbers ItemNo from 1..N for SAP _Worker deep insert.
 */
export function extractWorkersFromSlots(
  slots: CrewLedgerSlot[],
  fallbackShift = 'G'
): WorkerRecord[] {
  const filled = slots.filter((s) => s.WorkerName.trim().length > 0);
  return filled.map((s, idx) => {
    const typeCode = (s.WorkerTypeCode || 'EMP').trim().toUpperCase();
    const isEmp = typeCode === 'EMP';
    const cleanPhone = sanitizePhoneNumber(s.PhoneNo || '', 20);
    return {
      PermitNo: '',
      ItemNo: String(idx + 1),
      WorkerTypeCode: typeCode,
      WorkerName: s.WorkerName.trim().toUpperCase(),
      PhoneNo: cleanPhone,
      EmpId: isEmp ? s.EmpId.trim().toUpperCase() : '',
      ContractorId: !isEmp ? s.ContractorId.trim().toUpperCase() : '',
      ContractorName: !isEmp ? s.ContractorName.trim().toUpperCase() : '',
      Shift: (s.Shift || fallbackShift || 'G').trim()
    };
  });
}

/**
 * Parses pasted multi-line text (e.g. from Excel / CSV / WhatsApp) into CrewLedgerSlot updates.
 * Supports: "Name" or "Name, Phone, ID/Company" (comma or tab separated).
 */
export function parsePastedCrewLines(
  rawText: string,
  defaultType = 'EMP',
  defaultShift = 'G',
  maxRows = CREW_LEDGER_ROW_COUNT
): Array<Partial<CrewLedgerSlot>> {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, maxRows);

  const cleanType = (defaultType || 'EMP').trim().toUpperCase();

  return lines.map((line) => {
    const parts = line.split(/[\t,|]+/).map((p) => p.trim());
    const name = (parts[0] || '').toUpperCase();
    const phone = sanitizePhoneNumber(parts[1] || '', 20);
    const idOrCompany = (parts[2] || '').toUpperCase();
    return {
      WorkerTypeCode: cleanType,
      WorkerName: name,
      PhoneNo: phone,
      EmpId: cleanType === 'EMP' ? idOrCompany : '',
      ContractorName: cleanType !== 'EMP' ? idOrCompany : '',
      Shift: defaultShift
    };
  });
}
