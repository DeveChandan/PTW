import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { jsaApi, type JsaStepRow, type JsaTemplateGroup } from '../../core/api/modules/jsa.api';
import { toast } from '../../shared/context/ToastContext';

export interface JsaF4ValueHelpModalProps {
  isOpen: boolean;
  onClose: () => void;
  plant?: string;
  permitType?: string;
  jobDesc?: string;
  existingJsaCount?: number;
  onApplyTemplateSteps: (steps: JsaStepRow[], templateName: string, mode: 'replace' | 'append') => void;
  onImportSingleStep: (step: JsaStepRow, templateName: string) => void;
  onOpenLegacyJha?: () => void;
}

export const JsaF4ValueHelpModal: React.FC<JsaF4ValueHelpModalProps> = ({
  isOpen,
  onClose,
  plant,
  permitType,
  jobDesc,
  existingJsaCount = 0,
  onApplyTemplateSteps,
  onImportSingleStep,
  onOpenLegacyJha
}) => {
  const [templates, setTemplates] = useState<JsaTemplateGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedName, setSelectedName] = useState<string>('');

  const loadTemplates = async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const groups = await jsaApi.fetchJsaMaster({ plant, forceRefresh });
      setTemplates(groups);
      if (groups.length > 0 && !groups.some((g) => g.templateName === selectedName)) {
        const hint = `${permitType || ''} ${jobDesc || ''}`.trim().toUpperCase();
        const bestMatch =
          groups.find((g) => hint && g.templateName.toUpperCase().includes((permitType || '').toUpperCase())) ||
          groups.find((g) => {
            if (!hint) return false;
            const words = g.templateName.toUpperCase().split(/\s+/).filter((w) => w.length > 2);
            return words.some((w) => hint.includes(w));
          }) ||
          groups[0];
        setSelectedName(bestMatch.templateName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load SAP /JSA master templates.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void loadTemplates(false);
  }, [isOpen, plant]);

  const filteredTemplates = useMemo(() => {
    const q = searchTerm.trim().toUpperCase();
    if (!q) return templates;
    return templates.filter(
      (t) =>
        t.templateName.toUpperCase().includes(q) ||
        t.location.toUpperCase().includes(q) ||
        t.steps.some(
          (s) =>
            s.basicStep.toUpperCase().includes(q) ||
            s.potentialHazard.toUpperCase().includes(q) ||
            s.safeguardCtrl.toUpperCase().includes(q)
        )
    );
  }, [templates, searchTerm]);

  const activeTemplate = useMemo(
    () =>
      filteredTemplates.find((t) => t.templateName === selectedName) ||
      filteredTemplates[0] ||
      null,
    [filteredTemplates, selectedName]
  );

  if (!isOpen) return null;

  const modalContent = (
    <div
      className="fixed inset-0 z-[9999] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="JSA Master F4 Value Help"
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-[#006398] to-teal-700 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[22px]">security</span>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display font-bold text-base sm:text-lg leading-tight">
                  JSA Master Presets — SAP F4 Value Help
                </h2>
                <span className="px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-mono font-bold">
                  Format: HSE/SAF/F/05
                </span>
              </div>
              <p className="text-xs text-sky-100 mt-0.5 truncate">
                Select a master JSA template from SAP (/JSA) to load into your permit, then customize, add, or delete steps.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadTemplates(true)}
              disabled={loading}
              className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-medium flex items-center gap-1 disabled:opacity-50"
              title="Refresh master JSA templates from SAP"
            >
              <span className={`material-symbols-outlined text-[15px] ${loading ? 'animate-spin' : ''}`}>
                refresh
              </span>
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white transition-colors"
              title="Close F4 Help"
            >
              <span className="material-symbols-outlined text-[20px]">close</span>
            </button>
          </div>
        </div>

        {/* Search & Toolbar */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1 max-w-md">
            <span className="material-symbols-outlined text-[18px] text-slate-400 absolute left-3 top-1/2 -translate-y-1/2">
              search
            </span>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search JSA template name, step, hazard, or safeguard..."
              className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs focus:border-[#006398] focus:outline-none"
              autoFocus
            />
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="font-mono text-slate-600">
              {filteredTemplates.length} template(s) · Plant {plant || 'ALL'}
            </span>
            {onOpenLegacyJha && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenLegacyJha();
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold flex items-center gap-1"
              >
                <span className="material-symbols-outlined text-[14px]">menu_book</span>
                <span>Standard JHA (11)</span>
              </button>
            )}
          </div>
        </div>

        {/* Body: Left Template List + Right 5-Column Preview */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Left Panel: Master Template Names */}
          <div className="w-full md:w-72 border-b md:border-b-0 md:border-r border-slate-200 bg-slate-50/60 overflow-y-auto p-3 space-y-1.5 max-h-56 md:max-h-none">
            {loading && templates.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                <span className="material-symbols-outlined text-[24px] animate-spin text-[#006398]">sync</span>
                <p className="mt-1">Loading SAP /JSA templates...</p>
              </div>
            ) : error && templates.length === 0 ? (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 space-y-2">
                <p className="font-semibold">Could not load /JSA</p>
                <p>{error}</p>
              </div>
            ) : filteredTemplates.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">No matching JSA templates found.</p>
            ) : (
              filteredTemplates.map((tpl) => {
                const isSelected = activeTemplate?.templateName === tpl.templateName;
                return (
                  <button
                    key={`${tpl.templateName}_${tpl.plant}`}
                    type="button"
                    onClick={() => setSelectedName(tpl.templateName)}
                    className={`w-full text-left px-3 py-2.5 rounded-xl border transition-all ${
                      isSelected
                        ? 'bg-[#006398] border-[#006398] text-white shadow-xs'
                        : 'bg-white border-slate-200 hover:border-sky-300 text-slate-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-bold leading-snug">{tpl.templateName}</span>
                      <span
                        className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold shrink-0 ${
                          isSelected ? 'bg-white/20 text-white' : 'bg-sky-50 text-[#006398] border border-sky-200'
                        }`}
                      >
                        {tpl.steps.length}
                      </span>
                    </div>
                    <p className={`text-[10px] font-mono mt-1 ${isSelected ? 'text-sky-100' : 'text-slate-500'}`}>
                      Plant {tpl.plant || '—'} · {tpl.location || 'Site'}
                    </p>
                  </button>
                );
              })
            )}
          </div>

          {/* Right Panel: Selected Template Steps */}
          <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-white">
            {activeTemplate ? (
              <>
                <div className="px-5 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">{activeTemplate.templateName}</h3>
                    <p className="text-[11px] text-slate-500 font-mono">
                      Plant {activeTemplate.plant} · {activeTemplate.location || 'General'} ·{' '}
                      {activeTemplate.steps.length} JSA step(s)
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {existingJsaCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          onApplyTemplateSteps(activeTemplate.steps, activeTemplate.templateName, 'append');
                          toast.success(
                            `Appended ${activeTemplate.steps.length} step(s) from "${activeTemplate.templateName}".`,
                            { title: 'JSA Steps Appended' }
                          );
                          onClose();
                        }}
                        className="px-3 py-1.5 rounded-xl border border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-900 text-xs font-semibold flex items-center gap-1"
                      >
                        <span className="material-symbols-outlined text-[15px]">add_circle</span>
                        <span>Append ({activeTemplate.steps.length})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onApplyTemplateSteps(activeTemplate.steps, activeTemplate.templateName, 'replace');
                        toast.success(
                          `Loaded ${activeTemplate.steps.length} step(s) from "${activeTemplate.templateName}" into Permit JSA.`,
                          { title: 'JSA Template Loaded' }
                        );
                        onClose();
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs"
                    >
                      <span className="material-symbols-outlined text-[16px]">check_circle</span>
                      <span>
                        {existingJsaCount > 0
                          ? `Replace Current JSA (${activeTemplate.steps.length})`
                          : `Use This JSA Template (${activeTemplate.steps.length})`}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-auto p-4">
                  <table className="w-full text-left border-collapse border border-slate-300 text-xs">
                    <thead>
                      <tr className="bg-sky-50 text-slate-800 font-bold text-[11px]">
                        <th className="border border-slate-300 p-2 w-10 text-center">#</th>
                        <th className="border border-slate-300 p-2 w-[24%]">Sequence of Basic Job Steps</th>
                        <th className="border border-slate-300 p-2 w-[17%]">Potential Hazards</th>
                        <th className="border border-slate-300 p-2 w-[17%]">Risk</th>
                        <th className="border border-slate-300 p-2 w-[26%]">Safeguard / Control to be Place</th>
                        <th className="border border-slate-300 p-2 w-[16%]">Responsibility</th>
                        <th className="border border-slate-300 p-2 w-16 text-center">Add</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeTemplate.steps.map((step, idx) => (
                        <tr key={`${step.stepSeq}_${idx}`} className="hover:bg-slate-50 align-top">
                          <td className="border border-slate-300 p-2 text-center font-mono font-bold text-slate-600">
                            {idx + 1}
                          </td>
                          <td className="border border-slate-300 p-2 font-medium text-slate-900">
                            {step.basicStep || '—'}
                          </td>
                          <td className="border border-slate-300 p-2 text-slate-700">
                            {step.potentialHazard || '—'}
                          </td>
                          <td className="border border-slate-300 p-2 text-slate-700">
                            {step.riskDetails || '—'}
                          </td>
                          <td className="border border-slate-300 p-2 text-slate-800">
                            {step.safeguardCtrl || '—'}
                          </td>
                          <td className="border border-slate-300 p-2 font-mono text-[11px] text-slate-700">
                            {step.responsibility || '—'}
                          </td>
                          <td className="border border-slate-300 p-2 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                onImportSingleStep(step, activeTemplate.templateName);
                                toast.success(`Added JSA step "${step.basicStep.slice(0, 35)}..."`);
                              }}
                              className="p-1 rounded-lg bg-sky-50 hover:bg-[#006398] text-[#006398] hover:text-white border border-sky-200 transition-colors"
                              title="Add this step to Permit JSA"
                            >
                              <span className="material-symbols-outlined text-[16px]">add_circle</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-10 text-slate-500 text-xs">
                <span className="material-symbols-outlined text-[32px] text-slate-400">security</span>
                <p className="mt-2 font-semibold">Select a JSA template from the list to preview its steps.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
