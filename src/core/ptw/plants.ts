export interface PlantOption {
  code: string;
  name: string;
  label: string;
  location: string;
}

export const DEFAULT_PLANT_CODE = '1002';

export const PLANT_OPTIONS: readonly PlantOption[] = [
  { code: '1001', name: 'Ranjit Nagar', label: '1001 - Ranjit Nagar', location: 'Ranjit Nagar, Gujarat' },
  { code: '1002', name: 'Dahej', label: '1002 - Dahej', location: 'Dahej, Gujarat' },
  { code: '1003', name: 'Jolva', label: '1003 - Jolva', location: 'Jolva, Gujarat' },
  { code: '3001', name: 'Jolva-EV', label: '3001 - Jolva-EV', location: 'Jolva-EV, Gujarat' },
] as const;

export const DEFAULT_PLANT_CODES = ['1001', '1002', '1003', '3001'] as const;

/** Resolves the default plant filter code (`1002` unless user profile already specifies a plant). */
export function getDefaultPlantFilter(userPlant?: string | null): string {
  const trimmed = (userPlant || '').trim().toUpperCase();
  return trimmed || DEFAULT_PLANT_CODE;
}

/** Formats a SAP plant code into its canonical `CODE - Name` display label when known. */
export function formatPlantLabel(code?: string | null): string {
  const trimmed = (code || '').trim().toUpperCase();
  if (!trimmed) return DEFAULT_PLANT_CODE;
  if (trimmed === 'ALL') return 'All Plants';
  return PLANT_OPTIONS.find((p) => p.code === trimmed)?.label || trimmed;
}

/** Builds plant dropdown options (`1001 - Ranjit Nagar`, `1002 - Dahej`, `1003 - Jolva`) with optional `ALL`. */
export function buildPlantOptions(options?: {
  includeAll?: boolean;
  currentWerks?: string | null;
}): Array<{ value: string; label: string }> {
  const list = PLANT_OPTIONS.map((p) => ({ value: p.code, label: p.label }));
  const trimmed = (options?.currentWerks || '').trim().toUpperCase();
  if (trimmed && trimmed !== 'ALL' && !list.some((item) => item.value === trimmed)) {
    list.push({ value: trimmed, label: trimmed });
  }
  if (options?.includeAll) {
    list.push({ value: 'ALL', label: 'All Plants' });
  }
  return list;
}

/**
 * Builds plant code options ensuring 1001, 1002 & 1003 are always available
 * while preserving any additional plant code returned by SAP PM references.
 */
export function buildPlantSelectOptions(currentWerks?: string): string[] {
  const trimmed = (currentWerks || '').trim();
  const base: string[] = [...DEFAULT_PLANT_CODES];
  if (trimmed && !base.includes(trimmed)) {
    base.push(trimmed);
  }
  return base;
}
