import {
  approvalGuidance,
  DOCUMENT_DECISIONS,
  fieldsFor,
  LIFECYCLE,
  NATURE_OF_WORK,
  PERMIT_CATEGORIES,
  preparationsFor,
  PROCEDURE,
  selectedTypes,
  SitePlan,
  TOOLS
} from '../../core/ptw/siteProcedure';
import { SectionCard } from '../../shared/components/SectionCard';
import { validatePhoneNumber, sanitizePhoneNumber } from '../../core/utils/phoneValidation';
import { PermitTypeIcon } from '../../shared/components/PermitTypeIcon';

const toggle = (values: string[], value: string) =>
  values.includes(value) ? values.filter((item) => item !== value) : [...values, value];

export function SiteProcedureStep({
  primary,
  plan,
  startTime,
  onChange,
  onOpenChecklist,
  checklistProgress
}: {
  primary: string;
  plan: SitePlan;
  startTime: string;
  onChange: (plan: SitePlan) => void;
  onOpenChecklist?: (categoryCode: string) => void;
  checklistProgress?: Record<string, { answered: number; total: number; verified: number }>;
}) {
  const types = selectedTypes(primary, plan);

  return (
    <div className="space-y-4">
      {/* Hero Header: Client Procedure Document Context */}
      <div className="ptw-card p-3 sm:p-4 bg-gradient-to-r from-blue-50/90 via-sky-50/50 to-white border-blue-200/90 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#006398] text-white flex items-center justify-center shrink-0 shadow-2xs">
              <span className="material-symbols-outlined text-[20px] sm:text-[22px]">verified_user</span>
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display font-bold text-sm sm:text-base text-slate-900 tracking-tight">
                  Client Procedure & Site Preparation
                </h2>
                <span className="px-1.5 py-0.2 rounded font-mono text-[10px] font-bold bg-[#006398]/10 text-[#006398] border border-[#006398]/20">
                  {PROCEDURE.id} · Rev {PROCEDURE.revision}
                </span>
                <span className="px-1.5 py-0.2 rounded font-mono text-[10px] font-medium bg-slate-100 text-slate-700 border border-slate-200">
                  {PROCEDURE.form}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600 font-sans leading-relaxed max-w-3xl">
                Record the job plan, combined hazard categories, and preparation checks. Proposed personnel and preparation responses do not constitute verified signatures or field authorization.
              </p>
            </div>
          </div>
          <div className="hidden lg:flex flex-col items-end text-right font-mono text-[10px] text-slate-500 shrink-0">
            <span className="font-bold text-slate-700">Site: Dahej Complex</span>
            <span>Standard: Corporate EHS</span>
          </div>
        </div>
      </div>

      {/* Active Work Categories & Compliance Checklists */}
      {types.length > 0 && (
        <SectionCard
          theme="blue"
          sectionTag="COMPLIANCE"
          title="Active Work Categories & Compliance Checklists"
          subtitle="Work categories configured in Section 2.1 (General Details). Optional at creation — if left blank, the Work Center Permit Acceptor will complete these checklists before accepting the permit."
          icon="checklist"
          badge={
            <span className="px-2 py-0.5 rounded-full font-mono text-[11px] font-bold bg-blue-100 text-[#006398]">
              {types.length} Active {types.length === 1 ? 'Category' : 'Categories'} (_WorkType)
            </span>
          }
        >
          {(() => {
            const activeWithChecklists = types.filter((typeCode) => {
              const cat = PERMIT_CATEGORIES.find((c) => c.code === typeCode || c.sapCode === typeCode);
              const sap = cat?.sapCode || typeCode;
              return (checklistProgress?.[sap]?.total || 0) > 0;
            });

            if (activeWithChecklists.length === 0) {
              return (
                <div className="p-3.5 rounded-xl border border-sky-100 bg-sky-50/40 text-xs text-slate-600 flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px] text-[#006398]">verified</span>
                    <span>No separate checklist questionnaires required for the selected work categories.</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500">
                    Categories: {types.map(c => PERMIT_CATEGORIES.find(x => x.code === c || x.sapCode === c)?.label || c).join(', ')}
                  </span>
                </div>
              );
            }

            return (
              <div id="procedure-chk-modal-btn" className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 pb-2 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-md bg-[#006398] text-white flex items-center justify-center shrink-0 shadow-2xs">
                      <span className="material-symbols-outlined text-[15px]">checklist</span>
                    </div>
                    <h4 className="font-display font-bold text-xs text-slate-900 uppercase tracking-wider">
                      Compliance Questionnaires ({activeWithChecklists.length} of {types.length} Active {types.length === 1 ? 'Category' : 'Categories'})
                    </h4>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500">
                    Verify safety questionnaire for each applicable work activity
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {activeWithChecklists.map((typeCode) => {
                    const cat = PERMIT_CATEGORIES.find((c) => c.code === typeCode || c.sapCode === typeCode);
                    const isCatPrimary = primary === typeCode || (cat && (primary === cat.code || primary === cat.sapCode));
                    const progress = checklistProgress?.[cat?.sapCode || typeCode];
                    const answered = progress?.answered || 0;
                    const total = progress?.total || 0;
                    const percent = total > 0 ? Math.round((answered / total) * 100) : 0;
                    const isComplete = total > 0 && answered === total;

                    return (
                      <div
                        key={typeCode}
                        className={`p-3.5 rounded-xl border flex flex-col justify-between transition-all shadow-xs ${
                          isComplete
                            ? 'bg-emerald-50/70 border-emerald-300'
                            : answered > 0
                            ? 'bg-sky-50/60 border-sky-300'
                            : 'bg-amber-50/60 border-amber-300'
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2 mb-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div
                                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                  isComplete
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-[#006398] text-white'
                                }`}
                              >
                                <PermitTypeIcon icon={cat?.icon} type={cat?.code || typeCode} size={18} />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-xs text-slate-900 truncate">
                                    {cat?.label || typeCode}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.2 rounded font-mono text-[9px] font-bold ${
                                      isCatPrimary
                                        ? 'bg-blue-100 text-[#006398]'
                                        : 'bg-slate-200 text-slate-700'
                                    }`}
                                  >
                                    {isCatPrimary ? 'PRIMARY' : 'ADDITIONAL'}
                                  </span>
                                </div>
                                <span className="font-mono text-[10px] text-slate-500 block truncate">
                                  SAP: {cat?.sapCode || typeCode}
                                </span>
                              </div>
                            </div>

                            {isComplete && (
                              <span className="material-symbols-outlined text-[18px] text-emerald-600 shrink-0">
                                check_circle
                              </span>
                            )}
                          </div>

                          {/* Progress bar and metrics */}
                          <div className="space-y-1 my-2">
                            <div className="flex items-center justify-between text-[11px] font-mono">
                              <span className="text-slate-600 font-medium">
                                {total > 0 ? `${answered}/${total} questions` : 'Checklist pending'}
                              </span>
                              <span
                                className={`font-bold ${
                                  isComplete ? 'text-emerald-700' : 'text-slate-700'
                                }`}
                              >
                                {percent}%
                              </span>
                            </div>
                            <div className="w-full bg-slate-200/80 rounded-full h-1.5 overflow-hidden">
                              <div
                                className={`h-1.5 rounded-full transition-all duration-300 ${
                                  isComplete ? 'bg-emerald-500' : 'bg-[#006398]'
                                }`}
                                style={{ width: `${percent}%` }}
                              ></div>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onOpenChecklist?.(cat?.sapCode || typeCode)}
                          className={`mt-2 w-full py-1.5 px-3 rounded-lg text-xs font-mono font-bold flex items-center justify-center gap-1.5 transition-all shadow-xs ${
                            isComplete
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              : 'bg-[#006398] hover:bg-[#004f7a] text-white'
                          }`}
                        >
                          <span className="material-symbols-outlined text-[15px]">
                            {isComplete ? 'edit' : 'assignment_turned_in'}
                          </span>
                          <span>
                            {isComplete ? 'Review Answers' : 'Open Checklist'}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </SectionCard>
      )}

      {/* SECTION B: Nature of Work */}
      <SectionCard
        id="field-nature-of-work"
        theme="indigo"
        sectionTag="SECTION B"
        title="Nature of Work *"
        subtitle="Specify all physical tasks, hot operations, line breaking, and fabrication planned on site (At least 1 required)."
        icon="engineering"
        badge={
          plan.nature.length === 0 ? (
            <span className="px-2 py-0.5 rounded-full font-mono text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
              Required * (Select at least 1)
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full font-mono text-[11px] font-bold bg-indigo-100 text-indigo-700">
              {plan.nature.length} Selected ✓
            </span>
          )
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {NATURE_OF_WORK.map((choice) => {
            const isChecked = plan.nature.includes(choice);
            const isOther = choice === 'Other';

            if (isOther) {
              return (
                <div
                  key={choice}
                  className={`p-3 rounded-xl border text-xs font-medium transition-all ${
                    isChecked
                      ? 'bg-indigo-50/70 border-indigo-300 text-indigo-950 font-semibold shadow-xs sm:col-span-2 lg:col-span-3'
                      : 'bg-white border-slate-200/90 text-slate-700 hover:border-slate-300 hover:bg-slate-50/50'
                  }`}
                >
                  <label className="flex items-center justify-between gap-3 cursor-pointer select-none">
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => {
                          const nextNature = toggle(plan.nature, choice);
                          onChange({
                            ...plan,
                            nature: nextNature
                          });
                        }}
                        className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300 transition-colors cursor-pointer shrink-0"
                      />
                      <span className="leading-snug">{choice}</span>
                    </div>
                    {isChecked && (
                      <span className="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold bg-indigo-100 text-indigo-700 border border-indigo-200 shrink-0">
                        Input Required
                      </span>
                    )}
                  </label>

                  {isChecked && (
                    <div className="mt-2.5 pt-2 border-t border-indigo-200/80">
                      <label className="block text-[11px] font-semibold text-indigo-900 mb-1">
                        Specify Other Nature of Work <span className="text-red-500 font-bold">*</span>
                      </label>
                      <input
                        id="procedure-other-nature"
                        type="text"
                        value={plan.fields.OTHER_NATURE || ''}
                        onChange={(event) => {
                          const val = event.target.value;
                          onChange({
                            ...plan,
                            fields: {
                              ...plan.fields,
                              OTHER_NATURE: val
                            }
                          });
                        }}
                        onClick={(e) => e.stopPropagation()}
                        placeholder="Please specify nature of work (e.g. Scaffolding erection, refractory repair, hydro-test)..."
                        maxLength={255}
                        className="w-full px-3 py-1.5 text-xs bg-white border border-indigo-300 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 font-sans shadow-2xs"
                        autoFocus
                      />
                    </div>
                  )}
                </div>
              );
            }

            return (
              <label
                key={choice}
                className={`flex items-center gap-3 p-3 rounded-xl border text-xs font-medium transition-all cursor-pointer select-none ${
                  isChecked
                    ? 'bg-indigo-50/70 border-indigo-300 text-indigo-950 font-semibold shadow-xs'
                    : 'bg-white border-slate-200/90 text-slate-700 hover:border-slate-300 hover:bg-slate-50/50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() =>
                    onChange({
                      ...plan,
                      nature: toggle(plan.nature, choice)
                    })
                  }
                  className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300 transition-colors cursor-pointer shrink-0"
                />
                <span className="leading-snug">{choice}</span>
              </label>
            );
          })}
        </div>
      </SectionCard>

      {/* SECTION C: Tools and Equipment */}
      <SectionCard
        id="field-tools-equipment"
        theme="amber"
        sectionTag="SECTION C"
        title="Tools & Equipment *"
        subtitle="Declare all mechanical, electrical, pneumatic, and heavy equipment brought to the permit area (At least 1 required)."
        icon="construction"
        badge={
          plan.tools.length === 0 ? (
            <span className="px-2 py-0.5 rounded-full font-mono text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
              Required * (Declare at least 1)
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full font-mono text-[11px] font-bold bg-amber-100 text-amber-800">
              {plan.tools.length} Declared ✓
            </span>
          )
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {TOOLS.map((choice) => {
            const isChecked = plan.tools.includes(choice);
            const isOther = choice === 'Other';

            if (isOther) {
              return (
                <div
                  key={choice}
                  className={`p-3 rounded-xl border text-xs font-medium transition-all ${
                    isChecked
                      ? 'bg-amber-50/70 border-amber-300 text-amber-950 font-semibold shadow-xs sm:col-span-2 lg:col-span-3'
                      : 'bg-white border-slate-200/90 text-slate-700 hover:border-slate-300 hover:bg-slate-50/50'
                  }`}
                >
                  <label className="flex items-center justify-between gap-3 cursor-pointer select-none">
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => {
                          const nextTools = toggle(plan.tools, choice);
                          onChange({
                            ...plan,
                            tools: nextTools
                          });
                        }}
                        className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500 border-slate-300 transition-colors cursor-pointer shrink-0"
                      />
                      <span className="leading-snug">{choice}</span>
                    </div>
                    {isChecked && (
                      <span className="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200 shrink-0">
                        Input Required
                      </span>
                    )}
                  </label>

                  {isChecked && (
                    <div className="mt-2.5 pt-2 border-t border-amber-200/80">
                      <label className="block text-[11px] font-semibold text-amber-950 mb-1">
                        Specify Other Tools &amp; Equipment <span className="text-red-500 font-bold">*</span>
                      </label>
                      <input
                        id="procedure-other-tools"
                        type="text"
                        value={plan.fields.OTHER_TOOLS || ''}
                        onChange={(event) => {
                          const val = event.target.value;
                          onChange({
                            ...plan,
                            fields: {
                              ...plan.fields,
                              OTHER_TOOLS: val
                            }
                          });
                        }}
                        onClick={(e) => e.stopPropagation()}
                        placeholder="Please specify tools & equipment (e.g. Torque wrench, air blower, vacuum truck)..."
                        maxLength={255}
                        className="w-full px-3 py-1.5 text-xs bg-white border border-amber-300 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-600 font-sans shadow-2xs"
                        autoFocus
                      />
                    </div>
                  )}
                </div>
              );
            }

            return (
              <label
                key={choice}
                className={`flex items-center gap-3 p-3 rounded-xl border text-xs font-medium transition-all cursor-pointer select-none ${
                  isChecked
                    ? 'bg-amber-50/70 border-amber-300 text-amber-950 font-semibold shadow-xs'
                    : 'bg-white border-slate-200/90 text-slate-700 hover:border-slate-300 hover:bg-slate-50/50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() =>
                    onChange({
                      ...plan,
                      tools: toggle(plan.tools, choice)
                    })
                  }
                  className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500 border-slate-300 transition-colors cursor-pointer shrink-0"
                />
                <span className="leading-snug">{choice}</span>
              </label>
            );
          })}
        </div>
      </SectionCard>

      {/* SECTION D: JSA, Shift and Proposed Responsibilities */}
      <SectionCard
        id="section-procedure-d"
        theme="emerald"
        sectionTag="SECTION D"
        title="JSA, Shift & Proposed Responsibilities"
        subtitle="Times use Dahej site time (IST). Initial validity is limited to eight hours or shift end, whichever is earlier. Proposed signatories must match the approved permit matrix."
        icon="assignment_ind"
      >
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {fieldsFor(types).map((field) => {
              const isRequired = 'required' in field && field.required;
              const isDateTime = 'datetime' in field;
              const isPhone = field.code === 'FWCT' || field.code === 'SBCT' || ('phone' in field && Boolean((field as any).phone));
              const isReference = 'reference' in field && Boolean((field as any).reference);
              const hasCharCounter = isReference || field.code === 'RESC';
              const charLimit = isReference ? 30 : 255;
              const maxLen = isPhone ? 16 : 'user' in field ? 12 : hasCharCounter ? charLimit : 255;
              let value = plan.fields[field.code] || '';
              if (field.code === 'FWNM' && !value && plan.fields.FWAT) value = plan.fields.FWAT;
              if (field.code === 'SBNM' && !value && plan.fields.STBY) value = plan.fields.STBY;

              const phoneTrimmed = value.trim();
              const hasPhoneInput = isPhone && phoneTrimmed.length > 0 && phoneTrimmed !== '0';
              const phoneValidation = isPhone ? validatePhoneNumber(phoneTrimmed, false) : { isValid: true, digitCount: 0 };
              const isPhoneValid = !hasPhoneInput || phoneValidation.isValid;
              const refLength = value.trim().length;
              const isRefTooLong = hasCharCounter && refLength > charLimit;

              let placeholder = `Enter ${field.label.toLowerCase()}...`;
              if (field.code === 'FWNM') placeholder = 'Enter fire watch person name (Mandatory for Hot Work)...';
              else if (field.code === 'FWCT') placeholder = 'Enter 10-digit mobile number (optional)...';
              else if (field.code === 'SBNM') placeholder = 'Enter standby person name (Mandatory for Confined Space)...';
              else if (field.code === 'SBCT') placeholder = 'Enter 10-digit mobile number (optional)...';
              else if (field.code === 'RESC') placeholder = 'Enter rescue plan reference (Mandatory for Confined Space)...';
              else if (field.code === 'RIGP') placeholder = 'Enter rigging plan approval reference (Mandatory for Rigging)...';
              else if (field.code === 'CHEM') placeholder = 'Enter chemicals / contents of line or equipment...';

              return (
                <div key={field.code} className="space-y-1.5">
                  <label className="flex items-center justify-between text-xs font-semibold text-slate-700">
                    <span className="flex items-center gap-1">
                      <span>{field.label}</span>
                      {isRequired && <span className="text-red-500 font-bold">*</span>}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {isPhone && (
                        <span
                          className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold ${
                            hasPhoneInput && phoneValidation.isValid
                              ? 'bg-emerald-100 text-emerald-700'
                              : hasPhoneInput
                              ? 'bg-rose-100 text-rose-700'
                              : isRequired
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {hasPhoneInput && phoneValidation.isValid
                            ? `✓ ${phoneValidation.digitCount} digits`
                            : hasPhoneInput
                            ? `${phoneValidation.digitCount}/10 digits`
                            : isRequired
                            ? '10 digits required'
                            : '10 digits (default: 0)'}
                        </span>
                      )}
                      {hasCharCounter && (
                        <span
                          className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold ${
                            isRefTooLong
                              ? 'bg-rose-100 text-rose-700'
                              : refLength >= charLimit - 4
                              ? 'bg-amber-100 text-amber-800'
                              : refLength > 0
                              ? 'bg-sky-100 text-[#006398]'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                          title={
                            isReference
                              ? 'SAP _Safety.ReferenceNo maximum length is 30 characters'
                              : 'Maximum length is 255 characters'
                          }
                        >
                          {refLength > 0 ? `${refLength}/${charLimit} chars` : `Max ${charLimit} chars`}
                        </span>
                      )}
                      <span className="font-mono text-[10px] text-slate-400">
                        Code: {field.code}
                      </span>
                    </div>
                  </label>
                  <div className="relative">
                    <input
                      id={`procedure-field-${field.code}`}
                      type={isPhone ? 'tel' : isDateTime ? 'datetime-local' : 'text'}
                      maxLength={maxLen}
                      value={value}
                      placeholder={placeholder}
                      onChange={(event) => {
                        const nextVal = isPhone
                          ? sanitizePhoneNumber(event.target.value, 16)
                          : event.target.value;
                        onChange({
                          ...plan,
                          fields: { ...plan.fields, [field.code]: nextVal }
                        });
                      }}
                      className={`ptw-input font-sans ${
                        isPhone && hasPhoneInput
                          ? isPhoneValid
                            ? 'border-emerald-400 focus:border-emerald-500 pr-8'
                            : 'border-rose-400 focus:border-rose-500 bg-rose-50/20 pr-8'
                          : isRefTooLong
                          ? 'border-rose-400 focus:border-rose-500 bg-rose-50/20'
                          : ''
                      }`}
                    />
                    {isPhone && hasPhoneInput && (
                      <div className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
                        <span
                          className={`material-symbols-outlined text-[16px] ${
                            isPhoneValid ? 'text-emerald-600' : 'text-amber-500'
                          }`}
                        >
                          {isPhoneValid ? 'check_circle' : 'error'}
                        </span>
                      </div>
                    )}
                  </div>
                  {isRefTooLong && (
                    <p className="mt-1 text-[11px] text-rose-600 font-sans flex items-center gap-1">
                      <span className="material-symbols-outlined text-[13px]">error</span>
                      <span>
                        Exceeds maximum limit (max {charLimit} characters). Shorten by {refLength - charLimit} character{refLength - charLimit === 1 ? '' : 's'}.
                      </span>
                    </p>
                  )}
                  {isPhone && hasPhoneInput && !isPhoneValid && phoneValidation.error && (
                    <p className="mt-1 text-[11px] text-rose-600 font-sans flex items-center gap-1">
                      <span className="material-symbols-outlined text-[13px]">error</span>
                      <span>{phoneValidation.error}</span>
                    </p>
                  )}
                  {isPhone && !hasPhoneInput && (
                    <span className={`text-[10px] mt-0.5 block ${isRequired ? 'text-amber-700 font-medium' : 'text-slate-400'}`}>
                      {isRequired
                        ? 'Mandatory 10-digit mobile number (e.g. 9825012345).'
                        : 'Standard 10-digit Indian mobile number (e.g. 9825012345). Transmits "0" to SAP if omitted.'}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Approval Planning Guidance Box */}
          <div className="ptw-card p-4 bg-slate-50/80 border-slate-200/90">
            <div className="flex items-center gap-2 mb-2.5">
              <span className="material-symbols-outlined text-[18px] text-[#006398]">route</span>
              <h4 className="font-display font-bold text-xs sm:text-sm text-slate-900">
                Approval Planning Guidance
              </h4>
            </div>
            <ul className="space-y-2 font-sans text-xs text-slate-700 pl-1">
              {approvalGuidance(types, startTime).map((item, index) => (
                <li key={index} className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-[15px] text-emerald-600 shrink-0 mt-0.5">
                    check_circle
                  </span>
                  <span className="leading-relaxed">{item}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 pt-2.5 border-t border-slate-200/80 text-[11px] text-slate-500 leading-normal">
              This guidance does not establish legal authorization. Confirm the current permit matrix, plant holiday schedule, delegation of authority, and client clarifications before starting.
            </p>
          </div>
        </div>
      </SectionCard>

      {/* SECTION E: Job & Equipment Preparation */}
      {(() => {
        const prepItems = preparationsFor(types);
        const reviewedCount = prepItems.filter((i) =>
          ['YES', 'NO', 'NA'].includes(plan.checks[i.code]?.response || '')
        ).length;
        const isAllReviewed = prepItems.length > 0 && reviewedCount === prepItems.length;
        const bulkOptions = [
          {
            value: 'YES' as const,
            label: 'All Reported complete',
            activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs',
            inactiveClass: 'bg-white text-emerald-800 border-emerald-200 hover:bg-emerald-50 hover:border-emerald-300',
          },
          {
            value: 'NO' as const,
            label: 'All Outstanding',
            activeClass: 'bg-rose-600 text-white border-rose-600 shadow-xs',
            inactiveClass: 'bg-white text-rose-800 border-rose-200 hover:bg-rose-50 hover:border-rose-300',
          },
          {
            value: 'NA' as const,
            label: 'All Not applicable',
            activeClass: 'bg-slate-700 text-white border-slate-700 shadow-xs',
            inactiveClass: 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100 hover:border-slate-300',
          },
        ];

        const applyBulkResponse = (response: 'YES' | 'NO' | 'NA') => {
          const allAlreadySelected =
            prepItems.length > 0 &&
            prepItems.every((item) => plan.checks[item.code]?.response === response);
          const nextResponse = allAlreadySelected ? '' : response;
          const nextChecks = { ...plan.checks };
          for (const item of prepItems) {
            const existing = nextChecks[item.code] || { response: '', remarks: '' };
            nextChecks[item.code] = {
              ...existing,
              response: nextResponse,
            };
          }
          onChange({
            ...plan,
            checks: nextChecks,
          });
        };

        return (
      <SectionCard
        theme="rose"
        sectionTag="SECTION E"
        title="Job & Equipment Preparation *"
        subtitle="“Reported complete” is a requester statement awaiting field verification. All checks must be reviewed (YES, NO, or NA with mandatory justification)."
        icon="checklist_rtl"
        badge={
          <span
            className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-bold border ${
              isAllReviewed
                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                : 'bg-rose-100 text-rose-800 border-rose-300'
            }`}
          >
            {reviewedCount}/{prepItems.length} Checks Reviewed {isAllReviewed ? '✓' : '*'}
          </span>
        }
        actions={
          prepItems.length > 0 ? (
            <div role="group" aria-label="Bulk set Job & Equipment Preparation checks" className="flex flex-wrap items-center gap-1.5">
              {bulkOptions.map((opt) => {
                const isAllSelected = prepItems.every(
                  (item) => plan.checks[item.code]?.response === opt.value
                );
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={isAllSelected}
                    onClick={() => applyBulkResponse(opt.value)}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-all cursor-pointer select-none whitespace-nowrap ${
                      isAllSelected ? opt.activeClass : opt.inactiveClass
                    }`}
                  >
                    {isAllSelected ? `✓ ${opt.label}` : opt.label}
                  </button>
                );
              })}
            </div>
          ) : undefined
        }
      >
        <div id="procedure-prep-checklist" className="space-y-3">
          {prepItems.map((item) => {
            const check = plan.checks[item.code] || { response: '', remarks: '' };
            const responseOptions = [
              {
                value: 'YES' as const,
                label: 'Reported complete',
                activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs',
                inactiveClass: 'bg-white text-emerald-800 border-emerald-200 hover:bg-emerald-50 hover:border-emerald-300',
              },
              {
                value: 'NO' as const,
                label: 'Outstanding',
                activeClass: 'bg-rose-600 text-white border-rose-600 shadow-xs',
                inactiveClass: 'bg-white text-rose-800 border-rose-200 hover:bg-rose-50 hover:border-rose-300',
              },
              {
                value: 'NA' as const,
                label: 'Not applicable',
                activeClass: 'bg-slate-700 text-white border-slate-700 shadow-xs',
                inactiveClass: 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100 hover:border-slate-300',
              },
            ];

            return (
              <div
                key={item.code}
                id={`procedure-prep-${item.code}`}
                className={`ptw-card p-3.5 sm:p-4 transition-all grid gap-3 lg:grid-cols-[1.15fr_auto_1fr] items-center ${
                  check.response === 'YES'
                    ? 'border-emerald-200/90 bg-emerald-50/15'
                    : check.response === 'NO'
                    ? 'border-rose-200/90 bg-rose-50/15'
                    : check.response === 'NA'
                    ? 'border-slate-200/90 bg-slate-50/40'
                    : 'border-amber-200/80 hover:border-slate-300'
                }`}
              >
                {/* Preparation Requirement Name & Doc Reference */}
                <div>
                  <div className="text-xs sm:text-sm font-semibold text-slate-900 leading-tight flex items-center gap-1">
                    <span>{item.label}</span>
                    <span className="text-red-500 font-bold">*</span>
                  </div>
                  <div className="flex items-center gap-2 mt-1 flex-wrap">
                    <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                      Code: {item.code}
                    </span>
                    <span className="text-[11px] text-slate-500 font-sans">
                      Procedure p. {item.page}
                    </span>
                    {!check.response && (
                      <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                        Pending assessment
                      </span>
                    )}
                  </div>
                </div>

                {/* Open Inline Selectable Response Options */}
                <div
                  role="group"
                  aria-label={item.label + ' response'}
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {responseOptions.map((opt) => {
                    const isSelected = check.response === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() =>
                          onChange({
                            ...plan,
                            checks: {
                              ...plan.checks,
                              [item.code]: {
                                ...check,
                                response: isSelected ? '' : opt.value
                              }
                            }
                          })
                        }
                        className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-all cursor-pointer select-none whitespace-nowrap ${
                          isSelected ? opt.activeClass : opt.inactiveClass
                        }`}
                      >
                        {isSelected ? `✓ ${opt.label}` : opt.label}
                      </button>
                    );
                  })}
                </div>

                {/* Remarks & Evidence Input */}
                <div>
                  <input
                    aria-label={item.label + ' evidence or reason'}
                    className={`ptw-input text-xs ${
                      check.response === 'NA' && !check.remarks.trim()
                        ? 'border-amber-400 focus:border-amber-500 bg-amber-50/20'
                        : ''
                    }`}
                    placeholder={
                      check.response === 'NA'
                        ? 'Mandatory reason why NA *'
                        : 'Evidence reference / reason / action...'
                    }
                    maxLength={255}
                    value={check.remarks}
                    onChange={(event) =>
                      onChange({
                        ...plan,
                        checks: {
                          ...plan.checks,
                          [item.code]: { ...check, remarks: event.target.value }
                        }
                      })
                    }
                  />
                </div>
              </div>
            );
          })}
        </div>
      </SectionCard>
        );
      })()}

      {/* Lifecycle Guidance & Mandatory Clarifications */}
      <ProcedureGuidance />
    </div>
  );
}

export function ProcedureGuidance() {
  return (
    <div className="space-y-4 pt-2">
      {/* Required Permit Lifecycle Pipeline */}
      <section className="ptw-card p-5 border-slate-200/90">
        <div className="flex items-center gap-2 mb-3">
          <span className="material-symbols-outlined text-[20px] text-[#006398]">timeline</span>
          <h3 className="font-display font-bold text-sm sm:text-base text-slate-900">
            Required Permit Lifecycle Pipeline
          </h3>
        </div>
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {LIFECYCLE.map((stage, index) => (
            <li
              key={stage.title}
              className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 flex flex-col justify-between hover:bg-slate-50 transition-colors"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-[#006398] text-white flex items-center justify-center font-mono text-[10px] font-bold shrink-0">
                    {index + 1}
                  </span>
                  <span className="text-xs font-bold text-slate-900">{stage.title}</span>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-600 leading-relaxed font-sans">
                  {stage.detail}
                </p>
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-4 pt-3 border-t border-slate-200/80 text-xs text-slate-500 font-sans leading-relaxed">
          Cold / height extensions: up to seven days with unchanged conditions and daily signed JSA review. Other listed activities: the procedure specifies same-day extension with each shift revalidated. Special exceptions require documented authorization.
        </p>
      </section>

      {/* Client Clarifications Alert Box */}
      <details className="ptw-card border-amber-200/90 bg-amber-50/50 p-4 sm:p-5 group">
        <summary className="cursor-pointer font-display font-bold text-xs sm:text-sm text-amber-900 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[18px] text-amber-600">warning</span>
            <span>Client Clarifications Required Before Field Release</span>
          </div>
          <span className="material-symbols-outlined text-[18px] text-amber-600 group-open:rotate-180 transition-transform">
            expand_more
          </span>
        </summary>
        <div className="mt-3 pt-3 border-t border-amber-200/60 font-sans">
          <ul className="list-disc space-y-2 pl-5 text-xs text-amber-900">
            {DOCUMENT_DECISIONS.map((item, index) => (
              <li key={index} className="leading-relaxed">
                {item}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11px] text-amber-800/90 leading-relaxed">
            The separate format revision DOCX is rights-managed and was not readable. This screen follows the supplied procedure and its embedded form. Current individual safety standards take precedence where the procedure states they do.
          </p>
        </div>
      </details>
    </div>
  );
}

export default SiteProcedureStep;
