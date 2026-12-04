import React, { useMemo, useState } from 'react';
import { SapConfigRecord } from '../../core/types/config.types';
import { PPERecord } from '../../core/types/ptw.types';

export type PpeSortMode = 'category' | 'desc' | 'code' | 'selected';

interface UnifiedPpeRow {
  rowKey: string;
  code: string;
  description: string;
  category: string;
  isCustom: boolean;
  customItemNo?: string;
  selectedRecord?: PPERecord;
}

interface PpeMatrixCatalogSectionProps {
  ppeCatalog: SapConfigRecord[];
  ppeItems: PPERecord[];
  setPpeItems: React.Dispatch<React.SetStateAction<PPERecord[]>>;
  setNewPpeCode: (val: string) => void;
  newPpeDescription: string;
  setNewPpeDescription: (val: string) => void;
  onOpenValueHelp: () => void;
  onJumpToField: (fieldId: string, tab: 'ppe') => void;
  onWarning: (msg: string, title: string) => void;
  onSuccess: (msg: string, title: string) => void;
}

const reindexPpe = (items: PPERecord[]): PPERecord[] =>
  items.map((item, idx) => ({ ...item, ItemNo: String(idx + 1) }));

export const PpeMatrixCatalogSection: React.FC<PpeMatrixCatalogSectionProps> = ({
  ppeCatalog,
  ppeItems,
  setPpeItems,
  setNewPpeCode,
  newPpeDescription,
  setNewPpeDescription,
  onOpenValueHelp,
  onJumpToField,
  onWarning,
  onSuccess
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState<PpeSortMode>('category');

  const selectedByCode = useMemo(() => {
    const map = new Map<string, PPERecord>();
    for (const item of ppeItems) {
      map.set(item.PpeCode.trim().toUpperCase(), item);
    }
    return map;
  }, [ppeItems]);

  const unifiedRows = useMemo<UnifiedPpeRow[]>(() => {
    const catalogCodes = new Set<string>();
    const rows: UnifiedPpeRow[] = [];

    for (const cfg of ppeCatalog) {
      const code = cfg.Config_Code.trim().toUpperCase();
      if (!code || catalogCodes.has(code)) continue;
      catalogCodes.add(code);
      rows.push({
        rowKey: `CAT:${code}`,
        code,
        description: cfg.Config_Desc || code,
        category: (cfg.Parent_Code || 'GENERAL').trim().toUpperCase(),
        isCustom: false,
        selectedRecord: selectedByCode.get(code)
      });
    }

    const seenCatalogMatched = new Set<string>();
    for (const item of ppeItems) {
      const code = item.PpeCode.trim().toUpperCase();
      if (!code) continue;
      // If this item matches a catalog entry and hasn't been claimed yet, skip adding a duplicate row
      if (catalogCodes.has(code) && !seenCatalogMatched.has(code)) {
        seenCatalogMatched.add(code);
        continue;
      }
      // Custom items (including multiple OTHER entries) each get their own row keyed by ItemNo
      rows.push({
        rowKey: `ITEM:${item.ItemNo}:${code}`,
        code,
        description: item.PpeDesc || code,
        category: 'CUSTOM',
        isCustom: true,
        customItemNo: item.ItemNo,
        selectedRecord: item
      });
    }

    return rows;
  }, [ppeCatalog, ppeItems, selectedByCode]);

  const categories = useMemo(() => {
    const counts = new Map<string, { total: number; selected: number }>();
    for (const row of unifiedRows) {
      const entry = counts.get(row.category) || { total: 0, selected: 0 };
      entry.total += 1;
      if (row.selectedRecord) entry.selected += 1;
      counts.set(row.category, entry);
    }
    return Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, stat]) => ({ name, ...stat }));
  }, [unifiedRows]);

  const filteredRows = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const filtered = unifiedRows.filter((row) => {
      if (selectedCategory !== 'ALL' && row.category !== selectedCategory) return false;
      if (!term) return true;
      return (
        row.code.toLowerCase().includes(term) ||
        row.description.toLowerCase().includes(term) ||
        row.category.toLowerCase().includes(term)
      );
    });

    return filtered.sort((a, b) => {
      if (sortBy === 'selected') {
        const aSel = a.selectedRecord ? 0 : 1;
        const bSel = b.selectedRecord ? 0 : 1;
        if (aSel !== bSel) return aSel - bSel;
      }
      if (sortBy === 'desc') return a.description.localeCompare(b.description);
      if (sortBy === 'code') return a.code.localeCompare(b.code);
      const catCmp = a.category.localeCompare(b.category);
      return catCmp !== 0 ? catCmp : a.description.localeCompare(b.description);
    });
  }, [unifiedRows, selectedCategory, searchTerm, sortBy]);

  const matchesRow = (item: PPERecord, row: UnifiedPpeRow) =>
    row.customItemNo
      ? item.ItemNo === row.customItemNo
      : item.PpeCode.trim().toUpperCase() === row.code;

  const toggleRequired = (row: UnifiedPpeRow) => {
    setPpeItems((prev) => {
      const exists = prev.some((p) => matchesRow(p, row));
      if (exists) {
        return reindexPpe(prev.filter((p) => !matchesRow(p, row)));
      }
      return reindexPpe([
        ...prev,
        {
          PermitNo: '',
          ItemNo: String(prev.length + 1),
          PpeCode: row.code,
          PpeDesc: row.description,
          IsRequired: 'Y',
          IsAvailable: 'N',
          IsIssued: 'N',
          CheckedBy: '',
          CheckedAt: null,
          Remarks: ''
        }
      ]);
    });
  };

  const updateRowField = (
    row: UnifiedPpeRow,
    patch: Partial<Pick<PPERecord, 'IsRequired' | 'IsAvailable' | 'IsIssued' | 'Remarks'>>
  ) => {
    setPpeItems((prev) => {
      const idx = prev.findIndex((p) => matchesRow(p, row));
      if (idx === -1) {
        return reindexPpe([
          ...prev,
          {
            PermitNo: '',
            ItemNo: String(prev.length + 1),
            PpeCode: row.code,
            PpeDesc: row.description,
            IsRequired: 'Y',
            IsAvailable: 'N',
            IsIssued: 'N',
            CheckedBy: '',
            CheckedAt: null,
            Remarks: '',
            ...patch
          }
        ]);
      }
      return prev.map((item, i) => (i === idx ? { ...item, ...patch } : item));
    });
  };

  const toggleSelectAllVisible = () => {
    if (filteredRows.length === 0) return;
    const allVisibleSelected = filteredRows.every((r) => Boolean(r.selectedRecord));
    setPpeItems((prev) => {
      const visibleCodes = new Set(filteredRows.map((r) => r.code));
      if (allVisibleSelected) {
        return reindexPpe(prev.filter((p) => !visibleCodes.has(p.PpeCode.trim().toUpperCase())));
      }
      const existingCodes = new Set(prev.map((p) => p.PpeCode.trim().toUpperCase()));
      const additions: PPERecord[] = filteredRows
        .filter((r) => !existingCodes.has(r.code))
        .map((r, idx) => ({
          PermitNo: '',
          ItemNo: String(prev.length + idx + 1),
          PpeCode: r.code,
          PpeDesc: r.description,
          IsRequired: 'Y',
          IsAvailable: 'N',
          IsIssued: 'N',
          CheckedBy: '',
          CheckedAt: null,
          Remarks: ''
        }));
      return reindexPpe([...prev, ...additions]);
    });
  };

  const allVisibleSelected =
    filteredRows.length > 0 && filteredRows.every((r) => Boolean(r.selectedRecord));

  const handleAddCustomPpe = () => {
    if (!newPpeDescription.trim()) {
      onWarning('PPE Description is mandatory.', 'Mandatory Field Missing');
      onJumpToField('field-ppe-desc', 'ppe');
      return;
    }
    const code = 'OTHER';
    const desc = newPpeDescription.trim();
    if (
      ppeItems.some(
        (p) =>
          p.PpeCode.trim().toUpperCase() === 'OTHER' &&
          p.PpeDesc.trim().toUpperCase() === desc.toUpperCase()
      )
    ) {
      onWarning(`Custom PPE "${desc}" (OTHER) is already added.`, 'Duplicate PPE');
      return;
    }
    setPpeItems((prev) =>
      reindexPpe([
        ...prev,
        {
          PermitNo: '',
          ItemNo: String(prev.length + 1),
          PpeCode: code,
          PpeDesc: desc,
          IsRequired: 'Y',
          IsAvailable: 'N',
          IsIssued: 'N',
          CheckedBy: '',
          CheckedAt: null,
          Remarks: ''
        }
      ])
    );
    setNewPpeCode('');
    setNewPpeDescription('');
    onSuccess(`Added PPE: ${code} - ${desc}`, 'PPE Added');
  };

  let lastGroupCategory = '';

  return (
    <div className="space-y-4">
      {/* Toolbar: Search, Sort, Quick Actions */}
      <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display font-bold text-sm sm:text-base text-slate-900 flex items-center gap-2">
              <span className="material-symbols-outlined text-[#006398] text-[18px]">shield</span>
              <span>Personal Protective Equipment Checklist (_PPE)</span>
              <span className="px-2 py-0.5 rounded-full bg-blue-100 text-[#006398] font-mono text-[10px] font-bold">
                {ppeItems.length} Selected / {unifiedRows.length} Total
              </span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Check the required PPE items from the catalog below, filter by category, and add remarks if needed.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenValueHelp}
              className="px-3 py-1.5 bg-[#006398] hover:bg-[#004f7a] text-white rounded-lg font-mono font-bold text-xs flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer"
              title="Open SAP PPE Catalog Value Help Modal"
            >
              <span className="material-symbols-outlined text-[15px]">search</span>
              <span>F4 Value Help</span>
            </button>
          </div>
        </div>

        {/* Search & Sort Controls */}
        <div className="grid gap-2.5 sm:grid-cols-12 items-center">
          <div className="sm:col-span-6 relative">
            <span className="material-symbols-outlined text-[16px] text-slate-400 absolute left-3 top-2.5">
              search
            </span>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search PPE by code, name, or category..."
              className="w-full pl-9 pr-8 py-2 bg-white border border-slate-300 rounded-lg text-xs focus:outline-hidden focus:border-[#006398]"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600"
                title="Clear search"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            )}
          </div>

          <div className="sm:col-span-3">
            <select
              aria-label="Sort PPE list"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as PpeSortMode)}
              className="w-full py-2 px-2.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-700"
            >
              <option value="category">Sort: Category (A–Z)</option>
              <option value="desc">Sort: Name (A–Z)</option>
              <option value="code">Sort: Code (A–Z)</option>
              <option value="selected">Sort: Selected First</option>
            </select>
          </div>

          <div className="sm:col-span-3 flex justify-end">
            <button
              type="button"
              onClick={toggleSelectAllVisible}
              disabled={filteredRows.length === 0}
              className="w-full sm:w-auto px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-mono font-semibold text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
            >
              {allVisibleSelected ? 'Clear Visible' : `Select All Visible (${filteredRows.length})`}
            </button>
          </div>
        </div>

        {/* Category Filter Pills */}
        {categories.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => setSelectedCategory('ALL')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-mono font-bold border transition-colors cursor-pointer ${
                selectedCategory === 'ALL'
                  ? 'bg-[#006398] text-white border-[#006398]'
                  : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
              }`}
            >
              ALL ({unifiedRows.length})
            </button>
            {categories.map((cat) => {
              const active = selectedCategory === cat.name;
              return (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => setSelectedCategory(active ? 'ALL' : cat.name)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-mono font-bold border transition-colors cursor-pointer flex items-center gap-1 ${
                    active
                      ? 'bg-[#006398] text-white border-[#006398]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <span>{cat.name}</span>
                  <span className={active ? 'text-sky-100' : 'text-slate-400'}>({cat.total})</span>
                  {cat.selected > 0 && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                        active ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {cat.selected} ✓
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Unified PPE Checklist Table */}
      <div className="border border-slate-200 rounded-xl overflow-x-auto shadow-xs bg-white">
        <table className="w-full text-left border-collapse text-xs font-sans">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-slate-700 font-mono text-[11px] uppercase">
              <th className="py-2.5 px-3 text-center w-16">Select</th>
              <th className="py-2.5 px-3">Category</th>
              <th className="py-2.5 px-3">PPE Code</th>
              <th className="py-2.5 px-3">Description</th>
              <th className="py-2.5 px-3 min-w-[200px]">Remarks</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-400 text-xs font-mono">
                  {unifiedRows.length === 0
                    ? 'Loading PPE catalog from SAP... Use Add Custom PPE below or F4 Value Help.'
                    : 'No PPE items match your category or search filter.'}
                </td>
              </tr>
            ) : (
              filteredRows.map((row) => {
                const isSelected = Boolean(row.selectedRecord);
                const showGroupHeader =
                  sortBy === 'category' &&
                  selectedCategory === 'ALL' &&
                  row.category !== lastGroupCategory;
                lastGroupCategory = row.category;

                return (
                  <React.Fragment key={row.rowKey}>
                    {showGroupHeader && (
                      <tr className="bg-slate-100/80 border-y border-slate-200">
                        <td
                          colSpan={5}
                          className="py-1.5 px-3 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-600"
                        >
                          Category: {row.category}
                        </td>
                      </tr>
                    )}
                    <tr
                      className={`transition-colors ${
                        isSelected ? 'bg-sky-50/60 hover:bg-sky-50' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <td className="py-2 px-3 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Select ${row.code} ${row.description}`}
                          checked={isSelected}
                          onChange={() => toggleRequired(row)}
                          className="h-4 w-4 rounded text-[#006398] focus:ring-[#006398] cursor-pointer"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${
                            row.isCustom
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {row.category}
                        </span>
                      </td>
                      <td
                        onClick={() => toggleRequired(row)}
                        className="py-2 px-3 font-mono font-bold text-[#006398] cursor-pointer"
                      >
                        {row.code}
                      </td>
                      <td
                        onClick={() => toggleRequired(row)}
                        className="py-2 px-3 font-semibold text-slate-800 cursor-pointer"
                      >
                        {row.description}
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          aria-label={`${row.code} remarks`}
                          value={row.selectedRecord?.Remarks || ''}
                          placeholder={isSelected ? 'Optional remarks...' : 'Check to add remarks'}
                          onChange={(e) =>
                            updateRowField(row, {
                              IsRequired: 'Y',
                              Remarks: e.target.value
                            })
                          }
                          className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-xs focus:outline-hidden focus:border-[#006398]"
                        />
                      </td>
                    </tr>
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Custom PPE Inline Entry */}
      <div className="p-3.5 bg-slate-50/70 border border-dashed border-slate-300 rounded-xl">
        <div className="text-[11px] font-mono font-bold text-slate-700 uppercase mb-2 flex items-center gap-1.5">
          <span className="material-symbols-outlined text-[15px] text-[#006398]">add_circle</span>
          <span>Add Custom PPE (Not Listed Above)</span>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-12 items-end">
          <div className="sm:col-span-4">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              PPE Code
            </label>
            <input
              id="field-ppe-code"
              type="text"
              value="OTHER"
              readOnly
              autoComplete="off"
              className="block w-full border border-slate-300 rounded-lg p-2 text-xs font-mono font-bold uppercase bg-slate-100 text-slate-700 cursor-not-allowed"
            />
          </div>
          <div className="sm:col-span-6">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Description *
            </label>
            <input
              id="field-ppe-desc"
              value={newPpeDescription}
              onChange={(e) => setNewPpeDescription(e.target.value)}
              placeholder="e.g. SAFETY HELMET"
              className="block w-full border border-slate-300 rounded-lg p-2 text-xs bg-white"
            />
          </div>
          <div className="sm:col-span-2">
            <button
              type="button"
              id="btn-add-ppe"
              onClick={handleAddCustomPpe}
              className="w-full rounded-lg bg-[#006398] hover:bg-[#004f7a] p-2 text-xs font-mono font-bold text-white transition-colors flex items-center justify-center gap-1 shadow-2xs cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px]">add</span>
              <span>Add</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PpeMatrixCatalogSection;
