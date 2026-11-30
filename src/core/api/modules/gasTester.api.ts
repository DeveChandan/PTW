function requireTester(value?: string): string {
  if (!value?.trim()) throw new Error('A verified SAP tester is required before saving a gas test.');
  return value.trim();
}
import odataClient from '../odataClient';
import { ODATA_ENTITIES } from '../odataEndpoints';
import { GasTestRecord, PermitGasTest, PermitInfoRecord } from '../../types/ptw.types';
import { ODataCollectionResponse } from '../../types/odata.types';

export interface GasSafetyThresholds {
  minOxygen: number;       // 19.5%
  maxOxygen: number;       // 23.5%
  maxFlammableLel: number; // Approved % LEL (e.g. 0% for hot work, 5% or 10% for entry)
  maxH2sPpm: number;       // Approved ppm (e.g. 5 or 10 ppm)
  maxCoPpm: number;        // Approved ppm (CO2 standard limit: 5000 ppm, legacy CO: 25 ppm)
  maxCo2Ppm?: number;      // Carbon Dioxide limit for GFL operations (5000 ppm)
}

// The source has conflicting gas limits (pp. 11, 14, 24). No implicit clearance policy.
export const DEFAULT_GAS_THRESHOLDS: GasSafetyThresholds | undefined = undefined;

export type GasEvaluationStatus = 'OPTIMAL' | 'SAFE' | 'WARNING' | 'DANGER';

export interface GasParamEvaluation {
  status: GasEvaluationStatus;
  badgeClass: string;
  dotClass: string;
  label: string;
  message: string;
  unit: string;
  currentValue: number;
}

export interface CalibratedSamplingLevel {
  level: 'TOP' | 'MID' | 'BOT';
  reason: string;
  badge: string;
  densityNote: string;
}

export interface AtmosphereAssessment {
  overallStatus: 'SAFE' | 'WARNING' | 'DANGER';
  canClearWork: boolean;
  summaryTitle: string;
  summaryMessage: string;
  bannerClass: string;
  o2: GasParamEvaluation;
  lel: GasParamEvaluation;
  co: GasParamEvaluation; // Carbon Dioxide (CO2) for GFL operations
  h2s: GasParamEvaluation;
  other?: GasParamEvaluation;
  calibratedLevel?: CalibratedSamplingLevel;
}

export const FALLBACK_GAS_TESTS: GasTestRecord[] = [];
export const FALLBACK_PENDING_PERMITS: PermitInfoRecord[] = [];

const PENDING_PERMIT_SELECT = [
  'Permit_No',
  'Status',
  'PermitType',
  'Werks',
  'AreaLoc',
  'JobDesc',
  'ExecDept',
  'GasTestRequired',
  'GasTestFreqHr',
  'Erdat',
  'Erzet'
] as const;

export interface GasTestListOptions {
  top?: number;
  orderBy?: string;
  select?: string[];
  dateFrom?: string;
  dateTo?: string;
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: string };
  return e.name === 'AbortError' || e.name === 'CanceledError' || e.code === 'ERR_CANCELED';
}

function isODataQueryOptionUnsupported(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { response?: { status?: number }; status?: number; message?: string };
  const status = e.response?.status ?? e.status;
  if (status === 400 || status === 501) return true;
  const msg = (e.message || '').toLowerCase();
  return msg.includes('not supported') || msg.includes('property') || msg.includes('unknown');
}

class GasTesterApiService {

  /**
   * Evaluates Oxygen (O2 % v/v) with precision safety limits and color indication
   */
  public evaluateO2(o2: number): GasParamEvaluation {
    const val = Number(o2);
    if (!Number.isFinite(val) || val <= 0) {
      return {
        status: 'DANGER',
        badgeClass: 'bg-rose-50 text-rose-700 border-rose-300 ring-rose-200',
        dotClass: 'bg-rose-600',
        label: 'Sensor Unread / Error',
        message: 'Invalid or zero oxygen reading. Instrument malfunction suspected.',
        unit: '% v/v',
        currentValue: val
      };
    }

    if (val < 19.5) {
      return {
        status: 'DANGER',
        badgeClass: 'bg-rose-50 text-rose-700 border-rose-300 ring-rose-200 animate-pulse',
        dotClass: 'bg-rose-600',
        label: 'Asphyxiation Hazard (< 19.5%)',
        message: `DANGER: Oxygen deficiency (${val.toFixed(2)}% v/v). Hypoxia hazard. Entry prohibited without supplied-air SCBA.`,
        unit: '% v/v',
        currentValue: val
      };
    }

    if (val > 23.5) {
      return {
        status: 'DANGER',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-300 ring-amber-200 animate-pulse',
        dotClass: 'bg-amber-600',
        label: 'Oxygen Enriched (> 23.5%)',
        message: `DANGER: Oxygen enrichment (${val.toFixed(2)}% v/v). Extreme fire risk. Ignition sources & hot work strictly prohibited.`,
        unit: '% v/v',
        currentValue: val
      };
    }

    if (val >= 20.8 && val <= 21.0) {
      return {
        status: 'OPTIMAL',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-300 ring-emerald-200',
        dotClass: 'bg-emerald-500',
        label: 'Optimal / Ambient Air (20.9%)',
        message: `Optimal fresh air oxygen concentration (${val.toFixed(2)}% v/v). Ideal breathing atmosphere.`,
        unit: '% v/v',
        currentValue: val
      };
    }

    return {
      status: 'SAFE',
      badgeClass: 'bg-teal-50 text-teal-700 border-teal-300 ring-teal-200',
      dotClass: 'bg-teal-500',
      label: 'Safe Working Range (19.5 - 23.5%)',
      message: `Acceptable working oxygen concentration (${val.toFixed(2)}% v/v). Permissible for entry.`,
      unit: '% v/v',
      currentValue: val
    };
  }

  /**
   * Evaluates Combustible / Flammable Gas (% LEL) with precision safety limits and color indication
   */
  public evaluateLel(lel: number, isHotWork = false): GasParamEvaluation {
    const val = Number(lel);
    if (!Number.isFinite(val) || val < 0) {
      return {
        status: 'DANGER',
        badgeClass: 'bg-rose-50 text-rose-700 border-rose-300',
        dotClass: 'bg-rose-600',
        label: 'Sensor Unread / Error',
        message: 'Invalid LEL reading.',
        unit: '% LEL',
        currentValue: val
      };
    }

    if (val === 0) {
      return {
        status: 'OPTIMAL',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-300 ring-emerald-200',
        dotClass: 'bg-emerald-500',
        label: 'Nil Flammable (0% LEL)',
        message: 'Zero combustible gas detected. Meets strict zero-LEL requirement for Hot Work and Vessel Entry.',
        unit: '% LEL',
        currentValue: val
      };
    }

    if (val < 5.0) {
      return {
        status: isHotWork ? 'DANGER' : 'WARNING',
        badgeClass: isHotWork ? 'bg-rose-50 text-rose-700 border-rose-300' : 'bg-amber-50 text-amber-700 border-amber-300',
        dotClass: isHotWork ? 'bg-rose-600' : 'bg-amber-500',
        label: isHotWork ? 'Hot Work Prohibited (> 0% LEL)' : 'Trace Combustible (< 5% LEL)',
        message: isHotWork
          ? `VIOLATION: Hot work requires strictly 0.0% LEL. Current reading ${val.toFixed(2)}% LEL prohibits hot work.`
          : `CAUTION: Trace flammable vapors detected (${val.toFixed(2)}% LEL). Forced air ventilation must continue.`,
        unit: '% LEL',
        currentValue: val
      };
    }

    if (val < 10.0) {
      return {
        status: 'WARNING',
        badgeClass: 'bg-orange-50 text-orange-700 border-orange-300 ring-orange-200',
        dotClass: 'bg-orange-500',
        label: 'Elevated LEL (5% - 9.9%)',
        message: `WARNING: Elevated flammable gas (${val.toFixed(2)}% LEL). Evacuate confined space, purge with nitrogen/air.`,
        unit: '% LEL',
        currentValue: val
      };
    }

    return {
      status: 'DANGER',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-300 ring-rose-200 animate-pulse',
      dotClass: 'bg-rose-600',
      label: 'Explosive Hazard (≥ 10% LEL)',
      message: `CRITICAL DANGER: Flammable gas reached explosive threshold (${val.toFixed(2)}% LEL). Evacuate immediately!`,
      unit: '% LEL',
      currentValue: val
    };
  }

  /**
   * Automatically calibrates the stratified sampling level (TOP / MID / BOT)
   * based on physical gas vapor densities relative to air (Air = 1.0):
   * - Light gases (MW < 29, e.g. Methane LEL vapor density 0.55): stratify at TOP
   * - Ambient fresh breathing air (MW ~ 29, O2 19.5-23.5%): middle breathing zone MID
   * - Heavy gases (MW > 29, e.g. CO2 vapor density 1.52, H2S vapor density 1.19): sink to BOT
   */
  public calibrateSamplingLevel(readings: {
    o2?: number;
    lel?: number;
    co2?: number;
    h2s?: number;
    otherVal?: number;
  }): CalibratedSamplingLevel {
    const o2Val = Number(readings.o2 !== undefined ? readings.o2 : 20.9);
    const lelVal = Number(readings.lel || 0);
    const co2Val = Number(readings.co2 || 0);
    const h2sVal = Number(readings.h2s || 0);

    // 1. Heavy Gas Priority: CO2 (vapor density 1.52) or H2S (vapor density 1.19)
    if (co2Val > 1000 || h2sVal > 0) {
      const hazards: string[] = [];
      if (co2Val > 1000) hazards.push(`CO₂ at ${co2Val.toFixed(0)} ppm (Vapor Density 1.52)`);
      if (h2sVal > 0) hazards.push(`H₂S at ${h2sVal.toFixed(1)} ppm (Vapor Density 1.19)`);
      return {
        level: 'BOT',
        reason: `Calibrated to BOT (Bottom Level): ${hazards.join(' and ')} is heavier than air and settles in lower vessel/pit sections.`,
        badge: '▼ BOT · Heavy Gas Stratification',
        densityNote: 'Vapor Density > 1.0 (Heavier than air · Sinks to bottom)'
      };
    }

    // 2. Light / Combustible Gas Priority: Combustible (% LEL) or upper displacement
    if (lelVal > 0 || (o2Val < 19.5 && co2Val <= 1000 && h2sVal === 0)) {
      const reason = lelVal > 0
        ? `Combustible vapors (${lelVal.toFixed(1)}% LEL) rise toward upper vessel head.`
        : `Oxygen deficiency (${o2Val.toFixed(1)}%) with light gas displacement at ceiling.`;
      return {
        level: 'TOP',
        reason: `Calibrated to TOP (Top Level): ${reason}`,
        badge: '▲ TOP · Light Gas Stratification',
        densityNote: 'Vapor Density < 1.0 (Lighter than air · Rises to top)'
      };
    }

    // 3. Normal Fresh Air Breathing Zone
    return {
      level: 'MID',
      reason: 'Calibrated to MID (Middle / Breathing Zone): Normal ambient atmosphere throughout working zone.',
      badge: '◆ MID · Ambient Breathing Zone',
      densityNote: 'Normal atmospheric density · Standard breathing height'
    };
  }

  /**
   * Evaluates Carbon Dioxide (CO2 ppm, mapped to SAP field CoVal) for GFL chemical operations.
   * Safety limits:
   * Optimal fresh air: <= 1000 ppm (~400 ppm ambient air)
   * Safe working range: <= 5000 ppm (OSHA / ACGIH 8-hour TWA permissible exposure limit)
   * Elevated / Caution: 5001 - 10000 ppm
   * Asphyxiation / Danger hazard: > 10000 ppm
   */
  public evaluateCo(co: number): GasParamEvaluation {
    const val = Number(co);
    if (!Number.isFinite(val) || val < 0) {
      return {
        status: 'DANGER',
        badgeClass: 'bg-rose-50 text-rose-700 border-rose-300',
        dotClass: 'bg-rose-600',
        label: 'Sensor Error',
        message: 'Invalid CO₂ reading.',
        unit: 'ppm',
        currentValue: val
      };
    }

    if (val <= 1000.0) {
      return {
        status: 'OPTIMAL',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-300 ring-emerald-200',
        dotClass: 'bg-emerald-500',
        label: 'Ambient / Fresh Air (≤ 1,000 ppm)',
        message: `Optimal atmospheric Carbon Dioxide level (${val.toFixed(0)} ppm). Safe ambient breathing air.`,
        unit: 'ppm',
        currentValue: val
      };
    }

    if (val <= 5000.0) {
      return {
        status: 'SAFE',
        badgeClass: 'bg-teal-50 text-teal-700 border-teal-300 ring-teal-200',
        dotClass: 'bg-teal-500',
        label: 'Safe Level (≤ 5,000 ppm)',
        message: `Acceptable working CO₂ concentration (${val.toFixed(0)} ppm). Within OSHA 8-hr TWA limit (5,000 ppm).`,
        unit: 'ppm',
        currentValue: val
      };
    }

    if (val <= 10000.0) {
      return {
        status: 'WARNING',
        badgeClass: 'bg-amber-50 text-amber-700 border-amber-300 ring-amber-200',
        dotClass: 'bg-amber-500',
        label: 'Elevated CO₂ (5,001 - 10,000 ppm)',
        message: `CAUTION: Elevated Carbon Dioxide (${val.toFixed(0)} ppm). Drowsiness hazard. Continuous ventilation required.`,
        unit: 'ppm',
        currentValue: val
      };
    }

    return {
      status: 'DANGER',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-300 ring-rose-200 animate-pulse',
      dotClass: 'bg-rose-600',
      label: 'Asphyxiation Hazard (> 10,000 ppm)',
      message: `DANGER: Carbon Dioxide exceeds ceiling (${val.toFixed(0)} ppm > 10,000 ppm). Severe asphyxiation risk!`,
      unit: 'ppm',
      currentValue: val
    };
  }

  /**
   * Alias for evaluateCo for clarity in CO2 context
   */
  public evaluateCo2(co2: number): GasParamEvaluation {
    return this.evaluateCo(co2);
  }

  /**
   * Evaluates Hydrogen Sulfide (H2S ppm) with precision safety limits and color indication
   */
  public evaluateH2s(h2s: number): GasParamEvaluation {
    const val = Number(h2s);
    if (!Number.isFinite(val) || val < 0) {
      return {
        status: 'DANGER',
        badgeClass: 'bg-rose-50 text-rose-700 border-rose-300',
        dotClass: 'bg-rose-600',
        label: 'Sensor Error',
        message: 'Invalid H2S reading.',
        unit: 'ppm',
        currentValue: val
      };
    }

    if (val === 0) {
      return {
        status: 'OPTIMAL',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-300 ring-emerald-200',
        dotClass: 'bg-emerald-500',
        label: 'Nil H2S (0 ppm)',
        message: 'Zero Hydrogen Sulfide detected. Safe from sour gas hazards.',
        unit: 'ppm',
        currentValue: val
      };
    }

    if (val < 5.0) {
      return {
        status: 'WARNING',
        badgeClass: 'bg-amber-50 text-amber-700 border-amber-300 ring-amber-200',
        dotClass: 'bg-amber-500',
        label: 'Trace H2S (< 5 ppm)',
        message: `CAUTION: Low H2S concentration (${val.toFixed(2)} ppm). Rotten egg odor present. Continuous monitoring required.`,
        unit: 'ppm',
        currentValue: val
      };
    }

    return {
      status: 'DANGER',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-300 ring-rose-200 animate-pulse',
      dotClass: 'bg-rose-600',
      label: 'Lethal H2S Hazard (≥ 5 ppm)',
      message: `CRITICAL DANGER: H2S exceeds safety ceiling (${val.toFixed(2)} ppm ≥ 5 ppm). Highly toxic neurotoxin. Evacuate immediately!`,
      unit: 'ppm',
      currentValue: val
    };
  }

  /**
   * Comprehensive atmosphere evaluation combining O2, LEL, CO2, H2S and optional toxic gas
   */
  public evaluateAtmosphere(
    record: Pick<GasTestRecord, 'O2Pct' | 'LelPct' | 'CoVal' | 'H2sVal' | 'OtherGas' | 'OtherVal' | 'OtherUnit'>,
    isHotWork = false
  ): AtmosphereAssessment {
    const o2 = this.evaluateO2(record.O2Pct);
    const lel = this.evaluateLel(record.LelPct, isHotWork);
    const co = this.evaluateCo(record.CoVal);
    const h2s = this.evaluateH2s(record.H2sVal);
    const calibratedLevel = this.calibrateSamplingLevel({
      o2: record.O2Pct,
      lel: record.LelPct,
      co2: record.CoVal,
      h2s: record.H2sVal,
      otherVal: record.OtherVal
    });

    let other: GasParamEvaluation | undefined = undefined;
    if (record.OtherGas && record.OtherGas.trim()) {
      const otherVal = Number(record.OtherVal || 0);
      const isDangerous = otherVal > 5.0;
      other = {
        status: isDangerous ? 'DANGER' : otherVal > 0 ? 'WARNING' : 'OPTIMAL',
        badgeClass: isDangerous
          ? 'bg-rose-50 text-rose-700 border-rose-300'
          : otherVal > 0
          ? 'bg-amber-50 text-amber-700 border-amber-300'
          : 'bg-emerald-50 text-emerald-700 border-emerald-300',
        dotClass: isDangerous ? 'bg-rose-600' : otherVal > 0 ? 'bg-amber-500' : 'bg-emerald-500',
        label: `${record.OtherGas} (${otherVal} ${record.OtherUnit || 'ppm'})`,
        message: otherVal > 0
          ? `${record.OtherGas} concentration: ${otherVal} ${record.OtherUnit || 'ppm'}`
          : `No ${record.OtherGas} detected.`,
        unit: record.OtherUnit || 'ppm',
        currentValue: otherVal
      };
    }

    const statuses = [o2.status, lel.status, co.status, h2s.status, other?.status].filter(Boolean);

    if (statuses.includes('DANGER')) {
      return {
        overallStatus: 'DANGER',
        canClearWork: false,
        summaryTitle: 'ATMOSPHERE HAZARDOUS - ENTRY PROHIBITED',
        summaryMessage: 'One or more gas concentration levels have breached critical safety thresholds. Hot work and confined-space entry are strictly prohibited. Immediate forced ventilation or purging required.',
        bannerClass: 'bg-rose-50 border-rose-200 text-rose-900',
        o2,
        lel,
        co,
        h2s,
        other,
        calibratedLevel
      };
    }

    if (statuses.includes('WARNING')) {
      return {
        overallStatus: 'WARNING',
        canClearWork: false,
        summaryTitle: 'CAUTION - ELEVATED READINGS DETECTED',
        summaryMessage: 'Atmospheric conditions show elevated readings above baseline. Personnel must not enter until forced air ventilation reduces concentrations to optimal levels.',
        bannerClass: 'bg-amber-50 border-amber-200 text-amber-900',
        o2,
        lel,
        co,
        h2s,
        other,
        calibratedLevel
      };
    }

    return {
      overallStatus: 'SAFE',
      canClearWork: true,
      summaryTitle: 'ATMOSPHERE CLEAR - APPROVED FOR WORK',
      summaryMessage: 'All atmospheric parameters (Oxygen, Flammable % LEL, CO₂, and H₂S) are within safe, verified limits. Atmosphere cleared for authorized work.',
      bannerClass: 'bg-emerald-50 border-emerald-200 text-emerald-900',
      o2,
      lel,
      co,
      h2s,
      other,
      calibratedLevel
    };
  }

  /**
   * Retrieves atmospheric test logs across permits or filtered by PermitNo and/or TestDate range.
   * Supports optional $top, $orderby, $select, and dateFrom/dateTo with automatic fallback if SAP rejects optional query options.
   * Endpoint: GasTest
   */
  public async list(
    permitNo?: string,
    signal?: AbortSignal,
    options?: GasTestListOptions
  ): Promise<GasTestRecord[]> {
    const cleanDate = (val?: string) => (val && /^\d{4}-\d{2}-\d{2}$/.test(val.trim()) ? val.trim() : '');
    const effFrom = cleanDate(options?.dateFrom);
    const effTo = cleanDate(options?.dateTo);

    const permitFilterOnly = permitNo?.trim()
      ? `PermitNo eq '${permitNo.trim().replace(/'/g, "''")}'`
      : '';

    const fullFilters: string[] = [];
    if (permitFilterOnly) fullFilters.push(permitFilterOnly);
    if (effFrom && effTo) {
      if (effFrom === effTo) {
        fullFilters.push(`TestDate eq ${effFrom}`);
      } else {
        fullFilters.push(`TestDate ge ${effFrom} and TestDate le ${effTo}`);
      }
    } else if (effFrom) {
      fullFilters.push(`TestDate ge ${effFrom}`);
    } else if (effTo) {
      fullFilters.push(`TestDate le ${effTo}`);
    }

    const baseParams: Record<string, string> = {};
    if (permitFilterOnly) {
      baseParams.$filter = permitFilterOnly;
    }

    const enhancedParams: Record<string, string> = {};
    if (fullFilters.length > 0) {
      enhancedParams.$filter = fullFilters.join(' and ');
    }
    if (options?.top && options.top > 0) {
      enhancedParams.$top = String(options.top);
    }
    if (options?.orderBy?.trim()) {
      enhancedParams.$orderby = options.orderBy.trim();
    }
    if (options?.select && options.select.length > 0) {
      enhancedParams.$select = options.select.join(',');
    }

    const hasOptionalEnhancements =
      Boolean(effFrom || effTo) ||
      Boolean(options?.top && options.top > 0) ||
      Boolean(options?.orderBy?.trim()) ||
      Boolean(options?.select && options.select.length > 0);

    let response;
    let usedClientDateFallback = false;
    try {
      response = await odataClient.get<ODataCollectionResponse<GasTestRecord>>(ODATA_ENTITIES.GAS_TEST, {
        signal,
        params: enhancedParams
      });
    } catch (err) {
      if (isAbortError(err, signal) || !hasOptionalEnhancements || !isODataQueryOptionUnsupported(err)) {
        throw err;
      }
      // Retry with only PermitNo $filter if SAP Gateway rejects TestDate/$top/$orderby/$select
      usedClientDateFallback = Boolean(effFrom || effTo);
      response = await odataClient.get<ODataCollectionResponse<GasTestRecord>>(ODATA_ENTITIES.GAS_TEST, {
        signal,
        params: baseParams
      });
    }

    if (!Array.isArray(response.data?.value)) {
      throw new Error('SAP did not return gas test records.');
    }

    let records = [...response.data.value];
    if (usedClientDateFallback && (effFrom || effTo)) {
      records = records.filter((r) => {
        const d = (r.TestDate || '').trim();
        if (!d) return false;
        if (effFrom && d < effFrom) return false;
        if (effTo && d > effTo) return false;
        return true;
      });
    }

    return records.sort((a, b) => {
      const dtA = `${a.TestDate || ''} ${a.TestTime || ''}`;
      const dtB = `${b.TestDate || ''} ${b.TestTime || ''}`;
      if (dtA && dtB && dtA !== dtB) return dtB.localeCompare(dtA);
      const seqA = parseInt(a.TestSeq, 10) || 0;
      const seqB = parseInt(b.TestSeq, 10) || 0;
      return seqB - seqA;
    });
  }

  /**
   * Computes the next TestSeq for a permit directly from live SAP GasTest records.
   */
  public async getNextTestSeq(
    permitNo: string,
    signal?: AbortSignal
  ): Promise<{ nextSeq: string; existingCount: number; tests: GasTestRecord[] }> {
    const cleanNo = permitNo.trim().toUpperCase();
    if (!cleanNo) return { nextSeq: '1', existingCount: 0, tests: [] };
    const tests = await this.list(cleanNo, signal);
    const completed = tests.filter((t) => Boolean(t.TestDate && t.TesterSigned === 'Y'));
    const source = completed.length > 0 ? completed : tests.filter((t) => Boolean(t.TestSeq));
    const maxSeq = source.reduce((max, t) => Math.max(max, parseInt(t.TestSeq, 10) || 0), 0);
    return {
      nextSeq: String(maxSeq + 1),
      existingCount: completed.length,
      tests
    };
  }

  /**
   * Reads lightweight permit metadata for any permit status (INTD, ISSU, ACTV, etc.).
   */
  public async getPermitContext(permitNo: string, signal?: AbortSignal): Promise<PermitInfoRecord | null> {
    const cleanNo = permitNo.trim().toUpperCase();
    if (!cleanNo) return null;
    const escapedKey = encodeURIComponent(cleanNo.replace(/'/g, "''")).replace(/'/g, '%27');
    const entityPath = `${ODATA_ENTITIES.PERMIT_INFO}('${escapedKey}')`;
    try {
      const response = await odataClient.get<PermitInfoRecord>(entityPath, {
        signal,
        params: { $select: PENDING_PERMIT_SELECT.join(',') }
      });
      return response.data?.Permit_No ? response.data : null;
    } catch (err) {
      if (isAbortError(err, signal)) throw err;
      if (isODataQueryOptionUnsupported(err)) {
        try {
          const fallbackResp = await odataClient.get<PermitInfoRecord>(entityPath, { signal });
          return fallbackResp.data?.Permit_No ? fallbackResp.data : null;
        } catch (fallbackErr) {
          if (isAbortError(fallbackErr, signal)) throw fallbackErr;
          return null;
        }
      }
      return null;
    }
  }

  public async read(permitNo: string, testSeq: string, signal?: AbortSignal): Promise<GasTestRecord | null> {
    const key = (value: string) => encodeURIComponent(value.replace(/'/g, "''")).replace(/'/g, '%27');
    try {
      const response = await odataClient.get<GasTestRecord>(`GasTest(PermitNo='${key(permitNo)}',TestSeq='${key(testSeq)}')`, { signal });
      if (response.data && response.data.TestSeq !== undefined) return response.data;
    } catch (e) {
      console.warn('[GasTesterApi] Read failed, finding in fallback:', e);
    }
    return null;
  }

  public async create(record: Partial<GasTestRecord>): Promise<GasTestRecord> {
    const permitNo = (record.PermitNo || '').trim().toUpperCase();
    if (!permitNo) {
      throw new Error('A valid Permit Number is mandatory. Recording a gas test without a Permit Number is not allowed.');
    }

    const rawType = (record.TestType || '').trim().toUpperCase();
    let testType = 'INITIAL';
    if (rawType === 'PERIODIC' || rawType === 'RETEST') {
      testType = 'PERIODIC';
    } else if (rawType === 'CONTINUOUS' || rawType === 'CONT') {
      testType = 'CONTINUOUS';
    } else if (rawType === 'INITIAL' || rawType === 'INIT') {
      testType = 'INITIAL';
    } else if (rawType) {
      testType = rawType;
    }

    const now = new Date();
    const defaultDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const defaultTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    const formatTime = (t?: string): string => {
      if (!t) return defaultTime;
      const parts = t.trim().split(':');
      if (parts.length === 2) return `${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}:00`;
      if (parts.length >= 3) return `${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}:${parts[2].padStart(2, '0')}`;
      return defaultTime;
    };

    const rawSampleLevel = (record.SampleLevel || '').trim().toUpperCase();
    const resolvedSampleLevel =
      rawSampleLevel && rawSampleLevel !== 'AUTO'
        ? rawSampleLevel
        : this.calibrateSamplingLevel({
            o2: Number(record.O2Pct !== undefined ? record.O2Pct : 20.9),
            lel: Number(record.LelPct || 0),
            co2: Number(record.CoVal || 0),
            h2s: Number(record.H2sVal || 0),
            otherVal: Number(record.OtherVal || 0),
          }).level;

    const payload: Omit<GasTestRecord, 'SAP__Messages'> = {
      PermitNo: record.PermitNo ? record.PermitNo.trim().toUpperCase() : '',
      TestSeq: String(record.TestSeq || '1').trim(),
      TestType: testType,
      TestDate: record.TestDate || defaultDate,
      TestTime: formatTime(record.TestTime),
      TestLocation: record.TestLocation?.trim() || '',
      SampleLevel: resolvedSampleLevel,
      TestedBy: requireTester(record.TestedBy),
      Cert: record.Cert?.trim() || '',
      MeterType: record.MeterType?.trim() || 'GAS_DETECTOR',
      MeterId: record.MeterId?.trim() || '',
      CalibDate: record.CalibDate && /^\d{4}-\d{2}-\d{2}$/.test(record.CalibDate.trim()) ? record.CalibDate.trim() : defaultDate,
      BumpTestOk: record.BumpTestOk === 'N' ? 'N' : (record.BumpTestOk || 'Y'),
      LelPct: Number(record.LelPct || 0),
      O2Pct: Number(record.O2Pct !== undefined ? record.O2Pct : 20.9),
      CoVal: Number(record.CoVal || 0),
      H2sVal: Number(record.H2sVal || 0),
      OtherGas: record.OtherGas?.trim() || '',
      OtherVal: Number(record.OtherVal || 0),
      OtherUnit: record.OtherUnit?.trim() || '',
      TesterSigned: record.TesterSigned === 'N' ? 'N' : (record.TesterSigned || 'Y'),
      Remarks: record.Remarks?.trim() || ''
    };

    const response = await odataClient.post<GasTestRecord>(ODATA_ENTITIES.GAS_TEST, payload, {
      headers: { Prefer: 'return=representation' }
    });

    if (response.data && response.data.TestSeq !== undefined) {
      return response.data;
    }
    return { ...payload, SAP__Messages: [] };
  }

  /**
   * Compatibility method for legacy modules
   */
  public async getTestsForPermit(permitId: string): Promise<PermitGasTest[]> {
    const records = await this.list(permitId);
    return records.map(r => ({
      TestId: `${r.PermitNo}-${r.TestSeq}`,
      PermitId: r.PermitNo,
      TestTimestamp: `${r.TestDate || ''} ${r.TestTime || ''}`.trim(),
      OxygenPct: r.O2Pct,
      FlammableLelPct: r.LelPct,
      H2sPpm: r.H2sVal,
      CoPpm: r.CoVal,
      TestedByUserId: r.TestedBy,
      TesterNotes: r.Remarks,
      Passed: r.O2Pct >= 19.5 && r.O2Pct <= 23.5 && r.LelPct === 0 && r.CoVal <= 5000 && r.H2sVal < 5
    }));
  }

  /**
   * Compatibility method for legacy caller
   */
  public async recordTest(testData: Omit<PermitGasTest, 'TestId'>): Promise<PermitGasTest> {
    // The legacy write contract is not the current GasTestType. Use a verified SAP action.
    void testData;
    throw new Error('Gas-test recording requires the approved site limits and SAP workflow action.');
  }

  /**
   * Limit validator comparing readings only against an explicitly supplied site policy
   */
  public validateLimits(
    readings: { oxygenPct: number; flammableLelPct: number; h2sPpm: number; coPpm: number },
    thresholds: GasSafetyThresholds | undefined = DEFAULT_GAS_THRESHOLDS
  ): { safe: boolean; violations: string[] } {
    if (!thresholds) return { safe: false, violations: ['HSE-approved gas limits are required; the source procedure contains conflicting values.'] };
    if ([readings.oxygenPct, readings.flammableLelPct, readings.h2sPpm, readings.coPpm].some(value => !Number.isFinite(value) || value < 0) || readings.oxygenPct > 100 || readings.flammableLelPct > 100) {
      return { safe: false, violations: ['All gas readings must be finite, nonnegative values with valid percentage ranges.'] };
    }
    if ([thresholds.minOxygen, thresholds.maxOxygen, thresholds.maxFlammableLel, thresholds.maxH2sPpm, thresholds.maxCoPpm].some(value => !Number.isFinite(value) || value < 0) || thresholds.minOxygen > thresholds.maxOxygen || thresholds.maxOxygen > 100 || thresholds.maxFlammableLel > 100) {
      return { safe: false, violations: ['The supplied gas limit policy is invalid.'] };
    }
    const violations: string[] = [];
    if (readings.oxygenPct < thresholds.minOxygen || readings.oxygenPct > thresholds.maxOxygen) violations.push('Oxygen is outside the approved range.');
    if (readings.flammableLelPct > thresholds.maxFlammableLel) violations.push('Flammable gas exceeds the approved limit.');
    if (readings.h2sPpm > thresholds.maxH2sPpm) violations.push('H2S exceeds the approved limit.');
    if (readings.coPpm > thresholds.maxCoPpm) violations.push('CO exceeds the approved limit.');
    return { safe: violations.length === 0, violations };
  }

  /**
   * Retrieves calibrated status for field gas sniffer detectors
   */
  public async getDeviceCalibration(deviceId: string): Promise<{ deviceId: string; validUntil: string; isCalibrated: boolean }> {
    const endpoint = `${ODATA_ENTITIES.GAS_TESTS}/GetCalibrationStatus(DeviceId='${encodeURIComponent(deviceId)}')`;
    try {
      const response = await odataClient.get<{ DeviceId: string; ValidUntil: string; IsCalibrated: boolean }>(endpoint);
      return {
        deviceId: response.data?.DeviceId || deviceId,
        validUntil: response.data?.ValidUntil || '',
        isCalibrated: response.data?.IsCalibrated === true && response.data?.DeviceId === deviceId && Number.isFinite(Date.parse(response.data?.ValidUntil || '')) && Date.parse(response.data.ValidUntil) > Date.now(),
      };
    } catch {
      return {
        deviceId,
        validUntil: '',
        isCalibrated: false,
      };
    }
  }

  /**
   * Retrieves permits in status INTD requiring gas testing (GasTestRequired = 'X' | 'Y')
   * Endpoint: PermitInfo?$filter=Status eq 'INTD' and (GasTestRequired eq 'X' or GasTestRequired eq 'Y')
   */
  public async listPendingPermits(plant?: string, signal?: AbortSignal): Promise<PermitInfoRecord[]> {
    const list: PermitInfoRecord[] = [];
    const baseFilters: string[] = ["Status eq 'INTD'"];
    if (plant?.trim() && plant.trim().toUpperCase() !== 'ALL') {
      baseFilters.push(`Werks eq '${plant.trim().replace(/'/g, "''")}'`);
    }

    const strictFilters = [
      ...baseFilters,
      "(GasTestRequired eq 'X' or GasTestRequired eq 'Y')"
    ];

    let response;
    try {
      response = await odataClient.get<ODataCollectionResponse<PermitInfoRecord>>(
        ODATA_ENTITIES.PERMIT_INFO,
        {
          signal,
          params: {
            $filter: strictFilters.join(' and '),
            $select: PENDING_PERMIT_SELECT.join(','),
            $top: '100',
            $orderby: 'Erdat desc,Erzet desc,Permit_No desc'
          }
        }
      );
    } catch (err) {
      if (isAbortError(err, signal)) {
        throw err;
      }
      if (isODataQueryOptionUnsupported(err)) {
        // Fallback when SAP Gateway rejects GasTestRequired filter or $select projection
        response = await odataClient.get<ODataCollectionResponse<PermitInfoRecord>>(
          ODATA_ENTITIES.PERMIT_INFO,
          {
            signal,
            params: {
              $filter: baseFilters.join(' and '),
              $top: '50',
              $orderby: 'Erdat desc,Erzet desc,Permit_No desc'
            }
          }
        );
      } else {
        throw err;
      }
    }

    if (Array.isArray(response.data?.value)) {
      response.data.value.forEach((p) => {
        const req = (p.GasTestRequired || '').toUpperCase();
        if (req === 'X' || req === 'Y') {
          list.push(p);
        }
      });
    }

    // 2. Merge recent permits cached in localStorage (e.g. newly created during active session)
    if (import.meta.env.DEV && typeof window !== 'undefined' && window.localStorage) {
      try {
        const cached = JSON.parse(window.localStorage.getItem('ptw_recent_created_permits') || '[]');
        if (Array.isArray(cached)) {
          cached.forEach((p: PermitInfoRecord) => {
            const req = (p.GasTestRequired || '').toUpperCase();
            if ((req === 'X' || req === 'Y') && p.Status === 'INTD') {
              if (!list.some(existing => existing.Permit_No === p.Permit_No)) {
                list.push(p);
              }
            }
          });
        }
      } catch {
        // ignore cache parse errors
      }
    }

    // No fallback mock permits: strictly live SAP INTD permits only

    // 4. Return sorted by creation date/time and latest permit number descending
    return list.sort((a, b) => {
      const dtA = `${a.Erdat || ''} ${a.Erzet || ''}`.trim();
      const dtB = `${b.Erdat || ''} ${b.Erzet || ''}`.trim();
      if (dtA && dtB && dtA !== dtB) {
        return dtB.localeCompare(dtA);
      }
      return (b.Permit_No || '').localeCompare(a.Permit_No || '', undefined, { numeric: true });
    });
  }
}

export const gasTesterApi = new GasTesterApiService();
export default gasTesterApi;
