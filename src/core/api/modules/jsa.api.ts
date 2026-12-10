import odataClient from '../odataClient';
import { ODATA_ENTITIES } from '../odataEndpoints';
import { offlineDb } from '../../offline/offlineDb';
import { isNetworkUnreachableError } from '../../offline/offlineNetwork';
import type { SapConfigRecord } from '../../types/config.types';

export interface SapJsaMasterRecord {
  Plant: string;
  StepSeq: string;
  JsaTemplateName: string;
  Location: string;
  BasicStep: string;
  PotentialHazard: string;
  RiskDetails: string;
  SafeguardCtrl: string;
  Responsibility: string;
  IsActive: string;
}

export interface JsaStepRow {
  stepSeq: string;
  basicStep: string;
  potentialHazard: string;
  riskDetails: string;
  safeguardCtrl: string;
  responsibility: string;
  templateName?: string;
  plant?: string;
  location?: string;
}

export interface JsaTemplateGroup {
  templateName: string;
  plant: string;
  location: string;
  steps: JsaStepRow[];
}

const JSA_OFFLINE_CONFIG_KEY = 'JSA_MASTER';
const CACHE_TTL_MS = 15 * 60 * 1000;

let memoryCache: { timestamp: number; plantScope: string; rows: SapJsaMasterRecord[] } | null = null;

function normalizeRecord(raw: Record<string, unknown>): SapJsaMasterRecord {
  return {
    Plant: String(raw.Plant ?? '').trim(),
    StepSeq: String(raw.StepSeq ?? '').trim(),
    JsaTemplateName: String(raw.JsaTemplateName ?? '').trim(),
    Location: String(raw.Location ?? '').trim(),
    BasicStep: String(raw.BasicStep ?? '').trim(),
    PotentialHazard: String(raw.PotentialHazard ?? '').trim(),
    RiskDetails: String(raw.RiskDetails ?? '').trim(),
    SafeguardCtrl: String(raw.SafeguardCtrl ?? '').trim(),
    Responsibility: String(raw.Responsibility ?? '').trim(),
    IsActive: String(raw.IsActive ?? '').trim()
  };
}

function encodeCachedRecords(rows: SapJsaMasterRecord[]): SapConfigRecord[] {
  return rows.map((row, idx) => ({
    Config_Type: JSA_OFFLINE_CONFIG_KEY as unknown as SapConfigRecord['Config_Type'],
    Config_Code: `${row.Plant}_${row.StepSeq || idx + 1}`,
    Config_Desc: JSON.stringify(row),
    Parent_Code: '',
    Active: 'X'
  }));
}

function decodeCachedRecords(records: SapConfigRecord[] | null): SapJsaMasterRecord[] {
  if (!Array.isArray(records)) return [];
  const out: SapJsaMasterRecord[] = [];
  for (const r of records) {
    try {
      const parsed = JSON.parse(r.Config_Desc || '');
      if (parsed && typeof parsed === 'object') {
        out.push(normalizeRecord(parsed));
      }
    } catch {
      // ignore malformed row
    }
  }
  return out;
}

export function groupJsaTemplates(
  records: SapJsaMasterRecord[],
  plant?: string
): JsaTemplateGroup[] {
  const cleanPlant = (plant || '').trim().toUpperCase();
  const filtered = records.filter((r) => {
    if ((r.IsActive || '').trim().toUpperCase() !== 'X') return false;
    if (!r.JsaTemplateName) return false;
    if (cleanPlant && r.Plant && r.Plant.toUpperCase() !== cleanPlant) return false;
    return true;
  });

  const effective = filtered.length > 0
    ? filtered
    : records.filter((r) => (r.IsActive || '').trim().toUpperCase() === 'X' && Boolean(r.JsaTemplateName));

  const map = new Map<string, JsaTemplateGroup>();
  for (const row of effective) {
    const key = `${row.JsaTemplateName.toUpperCase()}__${row.Plant}`;
    let group = map.get(key);
    if (!group) {
      group = {
        templateName: row.JsaTemplateName,
        plant: row.Plant,
        location: row.Location,
        steps: []
      };
      map.set(key, group);
    }
    group.steps.push({
      stepSeq: row.StepSeq,
      basicStep: row.BasicStep,
      potentialHazard: row.PotentialHazard,
      riskDetails: row.RiskDetails,
      safeguardCtrl: row.SafeguardCtrl,
      responsibility: row.Responsibility,
      templateName: row.JsaTemplateName,
      plant: row.Plant,
      location: row.Location
    });
  }

  const groups = Array.from(map.values());
  for (const g of groups) {
    g.steps.sort((a, b) => {
      const na = Number.parseInt(a.stepSeq, 10);
      const nb = Number.parseInt(b.stepSeq, 10);
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
      return a.stepSeq.localeCompare(b.stepSeq);
    });
  }

  return groups.sort((a, b) => a.templateName.localeCompare(b.templateName));
}

export const jsaApi = {
  clearCache(): void {
    memoryCache = null;
  },

  async fetchJsaMaster(options?: {
    plant?: string;
    forceRefresh?: boolean;
    signal?: AbortSignal;
  }): Promise<JsaTemplateGroup[]> {
    const plantScope = (options?.plant || '').trim().toUpperCase();

    if (
      !options?.forceRefresh &&
      memoryCache &&
      memoryCache.plantScope === plantScope &&
      Date.now() - memoryCache.timestamp < CACHE_TTL_MS
    ) {
      return groupJsaTemplates(memoryCache.rows, plantScope);
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const cached = decodeCachedRecords(await offlineDb.getConfig(JSA_OFFLINE_CONFIG_KEY));
      return groupJsaTemplates(cached, plantScope);
    }

    try {
      const response = await odataClient.get<{ value?: Record<string, unknown>[] }>(
        `${ODATA_ENTITIES.JSA}?$filter=${encodeURIComponent("IsActive eq 'X'")}`,
        { signal: options?.signal }
      );
      const rows = Array.isArray(response.data?.value)
        ? response.data.value.map(normalizeRecord)
        : [];

      memoryCache = { timestamp: Date.now(), plantScope, rows };
      void offlineDb.saveConfig(JSA_OFFLINE_CONFIG_KEY, encodeCachedRecords(rows)).catch(() => undefined);
      return groupJsaTemplates(rows, plantScope);
    } catch (err) {
      if (isNetworkUnreachableError(err)) {
        const cached = decodeCachedRecords(await offlineDb.getConfig(JSA_OFFLINE_CONFIG_KEY));
        if (cached.length > 0) {
          return groupJsaTemplates(cached, plantScope);
        }
      }
      throw err;
    }
  }
};
