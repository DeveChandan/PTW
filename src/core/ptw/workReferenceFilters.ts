import type { WorkReference } from '../api/modules/permitWorkLookup.api';

export type WorkSortOption =
  | 'plant-asc'
  | 'plant-desc'
  | 'date-desc'
  | 'date-asc'
  | 'priority'
  | 'reference'
  | 'work-center';

export interface WorkReferenceFilterState {
  plant: string;
  typeCategory: string;
  workCenter: string;
  area: string;
  dateFilter: string;
  priority: string;
  keyword: string;
}

export const defaultWorkReferenceFilters = (): WorkReferenceFilterState => ({
  plant: 'all',
  typeCategory: 'all',
  workCenter: 'all',
  area: 'all',
  dateFilter: 'all',
  priority: 'all',
  keyword: '',
});

export interface WorkFacetOption {
  value: string;
  label: string;
  count: number;
}

export interface TypeCategoryFacet {
  key: string;
  orderNotifType: string;
  workCategory: string;
  count: number;
}

export interface WorkReferenceFacets {
  plants: WorkFacetOption[];
  typeCategories: TypeCategoryFacet[];
  workCenters: WorkFacetOption[];
  areas: WorkFacetOption[];
  dates: { date: string; count: number }[];
  hasUndated: boolean;
  priorities: WorkFacetOption[];
}

function toIsoDate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getWorkCenterKey(row: WorkReference): string {
  return (row.WorkCenter || row.WorkCenterDesc || '').trim();
}

function getAreaKey(row: WorkReference): string {
  return (row.AreaLoc || row.LocationDesc || '').trim();
}

/** Counts active local filters applied to Step 1.3 work reference results. */
export function countActiveWorkFilters(filters: WorkReferenceFilterState): number {
  let count = 0;
  if (filters.plant !== 'all') count++;
  if (filters.typeCategory !== 'all') count++;
  if (filters.workCenter !== 'all') count++;
  if (filters.area !== 'all') count++;
  if (filters.dateFilter !== 'all') count++;
  if (filters.priority !== 'all') count++;
  if (filters.keyword.trim()) count++;
  return count;
}

/** Extracts sorted filter facets with item counts from loaded SAP work references. */
export function extractWorkReferenceFacets(rows: WorkReference[]): WorkReferenceFacets {
  const plantCounts = new Map<string, number>();
  const tcMap = new Map<string, TypeCategoryFacet>();
  const wcMap = new Map<string, WorkFacetOption>();
  const areaMap = new Map<string, WorkFacetOption>();
  const dateMap = new Map<string, number>();
  const priorityMap = new Map<string, number>();
  let hasUndated = false;

  rows.forEach((row) => {
    const plant = (row.Plant || '').trim();
    if (plant) {
      plantCounts.set(plant, (plantCounts.get(plant) || 0) + 1);
    }

    const type = (row.OrderNotifType || 'Unknown Type').trim();
    const cat = (row.WorkCategory || 'General').trim();
    const tcKey = `${type}__${cat}`;
    const existingTc = tcMap.get(tcKey);
    if (existingTc) {
      existingTc.count++;
    } else {
      tcMap.set(tcKey, { key: tcKey, orderNotifType: type, workCategory: cat, count: 1 });
    }

    const wcKey = getWorkCenterKey(row);
    if (wcKey) {
      const existingWc = wcMap.get(wcKey);
      if (existingWc) {
        existingWc.count++;
      } else {
        const wcLabel = row.WorkCenter && row.WorkCenterDesc
          ? `${row.WorkCenter.trim()} — ${row.WorkCenterDesc.trim()}`
          : wcKey;
        wcMap.set(wcKey, { value: wcKey, label: wcLabel, count: 1 });
      }
    }

    const areaKey = getAreaKey(row);
    if (areaKey) {
      const existingArea = areaMap.get(areaKey);
      if (existingArea) {
        existingArea.count++;
      } else {
        const areaLabel = row.AreaLoc && row.LocationDesc
          ? `${row.AreaLoc.trim()} — ${row.LocationDesc.trim()}`
          : areaKey;
        areaMap.set(areaKey, { value: areaKey, label: areaLabel, count: 1 });
      }
    }

    if (row.WorkDate && row.WorkDate.trim()) {
      const d = row.WorkDate.trim();
      dateMap.set(d, (dateMap.get(d) || 0) + 1);
    } else {
      hasUndated = true;
    }

    const priority = (row.Priority || '').trim();
    if (priority) {
      priorityMap.set(priority, (priorityMap.get(priority) || 0) + 1);
    }
  });

  return {
    plants: Array.from(plantCounts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, count]) => ({ value: code, label: `Plant ${code}`, count })),
    typeCategories: Array.from(tcMap.values()),
    workCenters: Array.from(wcMap.values()).sort((a, b) => a.label.localeCompare(b.label)),
    areas: Array.from(areaMap.values()).sort((a, b) => a.label.localeCompare(b.label)),
    dates: Array.from(dateMap.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([date, count]) => ({ date, count })),
    hasUndated,
    priorities: Array.from(priorityMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, count]) => ({ value: code, label: `Priority ${code}`, count })),
  };
}

/** Filters and sorts SAP work references according to Step 1.3 toolbar state. */
export function filterAndSortWorkReferences(
  rows: WorkReference[],
  filters: WorkReferenceFilterState,
  sortBy: WorkSortOption,
  referenceNow: Date = new Date()
): WorkReference[] {
  const kw = filters.keyword.trim().toLowerCase();
  const todayIso = toIsoDate(referenceNow);
  const twoDaysAgoIso = toIsoDate(new Date(referenceNow.getTime() - 2 * 24 * 60 * 60 * 1000));
  const sevenDaysAgoIso = toIsoDate(new Date(referenceNow.getTime() - 7 * 24 * 60 * 60 * 1000));

  const list = rows.filter((r) => {
    if (filters.plant !== 'all' && (r.Plant || '').trim() !== filters.plant) {
      return false;
    }
    if (filters.typeCategory !== 'all') {
      const tcKey = `${(r.OrderNotifType || 'Unknown Type').trim()}__${(r.WorkCategory || 'General').trim()}`;
      if (tcKey !== filters.typeCategory) return false;
    }
    if (filters.workCenter !== 'all' && getWorkCenterKey(r) !== filters.workCenter) {
      return false;
    }
    if (filters.area !== 'all' && getAreaKey(r) !== filters.area) {
      return false;
    }
    if (filters.priority !== 'all' && (r.Priority || '').trim() !== filters.priority) {
      return false;
    }
    if (filters.dateFilter !== 'all') {
      const rowDate = (r.WorkDate || '').trim();
      if (filters.dateFilter === 'no-date') {
        if (rowDate) return false;
      } else if (filters.dateFilter === 'today') {
        if (rowDate !== todayIso) return false;
      } else if (filters.dateFilter === 'last-2-days') {
        if (!rowDate || rowDate < twoDaysAgoIso || rowDate > todayIso) return false;
      } else if (filters.dateFilter === 'last-7-days') {
        if (!rowDate || rowDate < sevenDaysAgoIso || rowDate > todayIso) return false;
      } else if (rowDate !== filters.dateFilter) {
        return false;
      }
    }
    if (kw) {
      const haystack = [
        r.ReferenceId,
        r.JobDescription,
        r.OrderNotifType,
        r.WorkCategory,
        r.Plant,
        r.WorkCenter,
        r.WorkCenterDesc,
        r.AreaLoc,
        r.LocationDesc,
        r.EquipmentTag,
        r.FunctionalLocation,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(kw)) return false;
    }
    return true;
  });

  list.sort((a, b) => {
    if (sortBy === 'plant-asc') {
      const cmp = (a.Plant || '').localeCompare(b.Plant || '');
      if (cmp !== 0) return cmp;
      return (b.WorkDate || '').localeCompare(a.WorkDate || '');
    }
    if (sortBy === 'plant-desc') {
      const cmp = (b.Plant || '').localeCompare(a.Plant || '');
      if (cmp !== 0) return cmp;
      return (b.WorkDate || '').localeCompare(a.WorkDate || '');
    }
    if (sortBy === 'date-desc') {
      return (b.WorkDate || '').localeCompare(a.WorkDate || '');
    }
    if (sortBy === 'date-asc') {
      return (a.WorkDate || '').localeCompare(b.WorkDate || '');
    }
    if (sortBy === 'priority') {
      return (a.Priority || '9').localeCompare(b.Priority || '9');
    }
    if (sortBy === 'work-center') {
      const cmp = getWorkCenterKey(a).localeCompare(getWorkCenterKey(b));
      if (cmp !== 0) return cmp;
      return (b.WorkDate || '').localeCompare(a.WorkDate || '');
    }
    if (sortBy === 'reference') {
      return (a.ReferenceId || '').localeCompare(b.ReferenceId || '');
    }
    return 0;
  });

  return list;
}
