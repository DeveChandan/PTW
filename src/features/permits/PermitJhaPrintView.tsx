import React from 'react';
import type { PermitDeepInsertResponse, PermitInfoRecord } from '../../core/types/ptw.types';
import { JhaTemplate, detectBestJhaTemplate } from '../../core/ptw/jhaTemplates';
import type { JsaStepRow } from '../../core/api/modules/jsa.api';
import { extractPermitJsaRows } from '../../core/ptw/jsaHazardMapper';
import { useUserDirectory } from '../../core/utils/authorityFormatter';

interface PermitJhaPrintViewProps {
  permit: PermitDeepInsertResponse | PermitInfoRecord | any;
  template?: JhaTemplate;
  jsaRows?: JsaStepRow[];
  workTypeBadge?: string;
  sourceLabel?: string;
}

function formatDatePart(val?: string | null): string {
  if (!val) return '';
  const clean = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(clean)) {
    const [y, m, d] = clean.slice(0, 10).split('-');
    return `${d}.${m}.${y}`;
  }
  return clean;
}

function formatTimePart(val?: string | null): string {
  if (!val) return '';
  const clean = String(val).trim();
  if (/^\d{2}:\d{2}/.test(clean)) return clean.slice(0, 5);
  return clean;
}

function findApprovalEntry(permit: any, stages: string[]) {
  const approvals = Array.isArray(permit?._Approval) ? permit._Approval : [];
  return approvals.find((a: any) =>
    stages.includes(String(a?.Stage || a?.ApprovalType || '').trim().toUpperCase())
  );
}

export const PermitJhaPrintView: React.FC<PermitJhaPrintViewProps> = ({
  permit,
  template,
  jsaRows
}) => {
  const { formatAuthority } = useUserDirectory();
  const permitNo = permit?.Permit_No || permit?.PermitNo || '';
  const savedJsaRows = jsaRows && jsaRows.length > 0 ? jsaRows : extractPermitJsaRows(permit);

  const activeTemplate = template || detectBestJhaTemplate(permit);
  const displayRows: JsaStepRow[] =
    savedJsaRows.length > 0
      ? savedJsaRows
      : activeTemplate.rows.map((r, idx) => ({
          stepSeq: String(idx + 1),
          basicStep: r.activity,
          potentialHazard: r.hazard,
          riskDetails: r.consequence || `${r.initialRisk.score} ${r.initialRisk.level}`,
          safeguardCtrl: r.mitigationMeasures.join('; '),
          responsibility: 'PROCESS / PERMIT ACCEPTER'
        }));

  // Pad with blank ruled rows up to 10 lines like the official HSE/SAF/F/05 paper form
  const minFormRows = 10;
  const paddedRows: Array<JsaStepRow | null> = [
    ...displayRows,
    ...Array.from({ length: Math.max(0, minFormRows - displayRows.length) }, () => null)
  ];

  const ptDate = formatDatePart(permit?.ValidFromD || permit?.Erdat);
  const ptTime = formatTimePart(permit?.ValidFromT || permit?.Erzet);

  const issuerAppr = findApprovalEntry(permit, ['IS', 'ISS', 'ISSU', 'AP', 'APPR']);
  const accepterAppr = findApprovalEntry(permit, ['AC', 'ACCP']);
  const areaOppAppr = findApprovalEntry(permit, ['AO', 'AOPR', 'AREA']);

  const issuerName = permit?.PermitIssuer || permit?.IssuedBy || issuerAppr?.SignedBy || permit?.Ernam || '';
  const accepterName = permit?.PermitAccepter || accepterAppr?.SignedBy || '';
  const areaOppName = permit?.AreaOperator || areaOppAppr?.SignedBy || '';
  const vendorName = permit?.SupvName || '';

  return (
    <div className="jha-official-print font-sans text-black leading-tight bg-white w-full">
      <div className="print-page border-2 border-black bg-white max-w-[210mm] w-full mx-auto flex flex-col justify-between box-border mb-6 shadow-xl print:m-0 print:max-w-none print:w-full print:shadow-none">
        {/* 1. Top Header Banner (Matches HSE/SAF/F/05 Photo) */}
        <table className="w-full border-collapse text-[10px]">
          <tbody>
            <tr>
              <td className="border-b border-r border-black p-2 w-28 text-center align-middle">
                <img
                  src="./GFL-Logo.webp"
                  alt="GFL Logo"
                  className="h-10 w-auto mx-auto object-contain"
                />
              </td>
              <td className="border-b border-r border-black p-2 text-center align-middle">
                <h1 className="text-base sm:text-lg font-black uppercase tracking-wide text-black">
                  PTW - JOB SAFETY ANALYSIS
                </h1>
              </td>
              <td className="border-b border-black p-0 w-44 align-top text-[9.5px]">
                <table className="w-full border-collapse">
                  <tbody>
                    <tr>
                      <td className="border-b border-r border-black px-1.5 py-0.5 font-bold w-20">Doc. No.</td>
                      <td className="border-b border-black px-1.5 py-0.5 font-mono font-bold">: HSE/SAF/F/05</td>
                    </tr>
                    <tr>
                      <td className="border-b border-r border-black px-1.5 py-0.5 font-bold">Issue Date</td>
                      <td className="border-b border-black px-1.5 py-0.5 font-mono">: 01.09.2023</td>
                    </tr>
                    <tr>
                      <td className="border-r border-black px-1.5 py-0.5 font-bold">Rev. No</td>
                      <td className="px-1.5 py-0.5 font-mono">: 00</td>
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>
          </tbody>
        </table>

        {/* 2. Permit Reference & Job Description Row */}
        <table className="w-full border-collapse text-[10px]">
          <tbody>
            <tr>
              <td className="border-b border-r border-black p-0 w-56 align-top">
                <table className="w-full border-collapse">
                  <tbody>
                    <tr>
                      <td className="border-b border-r border-black px-1.5 py-1 font-bold w-20">PTW No.</td>
                      <td className="border-b border-black px-1.5 py-1 font-mono font-bold">
                        : {permitNo || '—'}
                      </td>
                    </tr>
                    <tr>
                      <td className="border-b border-r border-black px-1.5 py-1 font-bold">Date</td>
                      <td className="border-b border-black px-1.5 py-1 font-mono">
                        : {ptDate || '—'}
                      </td>
                    </tr>
                    <tr>
                      <td className="border-r border-black px-1.5 py-1 font-bold">Time</td>
                      <td className="px-1.5 py-1 font-mono">
                        : {ptTime || '—'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </td>
              <td className="border-b border-black px-2 py-1.5 align-top">
                <div className="font-bold">Job Description :</div>
                <div className="mt-1 text-[10px] leading-snug">
                  {permit?.JobDesc || '—'}
                </div>
                {(permit?.AreaLoc || permit?.Werks) && (
                  <div className="mt-1 text-[9px] font-mono text-slate-700">
                    Plant: {permit?.Werks || '—'} · Area: {permit?.AreaLoc || '—'}
                  </div>
                )}
              </td>
            </tr>
          </tbody>
        </table>

        {/* 3. Main 5-Column JSA Table (Exact Column Order from Photo & /JSA) */}
        <table className="w-full border-collapse text-[9.5px]">
          <thead>
            <tr className="bg-slate-100 text-center font-bold uppercase">
              <th className="border-b border-r border-black p-1.5 w-[24%]">
                SEQUENCE OF BASIC JOB STEPS
              </th>
              <th className="border-b border-r border-black p-1.5 w-[18%]">
                POTENTIAL HAZARDS
              </th>
              <th className="border-b border-r border-black p-1.5 w-[15%]">
                RISK
              </th>
              <th className="border-b border-r border-black p-1.5 w-[27%]">
                SAFEGUARD / CONTROL TO BE PLACE
              </th>
              <th className="border-b border-black p-1.5 w-[16%]">
                RESPONSIBILITY
              </th>
            </tr>
          </thead>
          <tbody>
            {paddedRows.map((row, idx) => (
              <tr
                key={idx}
                className="align-top jha-avoid-break break-inside-avoid"
                style={{ pageBreakInside: 'avoid', breakInside: 'avoid' }}
              >
                <td className="border-b border-r border-black px-1.5 py-1.5 min-h-[24px] h-7 font-medium">
                  {row ? row.basicStep || '' : '\u00A0'}
                </td>
                <td className="border-b border-r border-black px-1.5 py-1.5">
                  {row ? row.potentialHazard || '' : '\u00A0'}
                </td>
                <td className="border-b border-r border-black px-1.5 py-1.5">
                  {row ? row.riskDetails || '' : '\u00A0'}
                </td>
                <td className="border-b border-r border-black px-1.5 py-1.5">
                  {row ? row.safeguardCtrl || '' : '\u00A0'}
                </td>
                <td className="border-b border-black px-1.5 py-1.5 font-mono text-[9px]">
                  {row ? row.responsibility || '' : '\u00A0'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* 4. Bottom Authorization Table (Exact Layout from Photo) */}
        <table className="w-full border-collapse text-[9.5px] jha-avoid-break">
          <thead>
            <tr className="bg-slate-100 font-bold text-center">
              <th className="border-b border-r border-black px-2 py-1 text-left w-28">Authorization</th>
              <th className="border-b border-r border-black px-2 py-1 w-1/5">Issuer</th>
              <th className="border-b border-r border-black px-2 py-1 w-1/5">Accepter</th>
              <th className="border-b border-r border-black px-2 py-1 w-1/5">Area Operator</th>
              <th className="border-b border-black px-2 py-1 w-1/5">Vendor/contractor</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="border-b border-r border-black px-2 py-1.5 font-bold">Name</td>
              <td className="border-b border-r border-black px-2 py-1.5 font-mono text-[9px]">
                {issuerName ? formatAuthority(issuerName) : ''}
              </td>
              <td className="border-b border-r border-black px-2 py-1.5 font-mono text-[9px]">
                {accepterName ? formatAuthority(accepterName) : ''}
              </td>
              <td className="border-b border-r border-black px-2 py-1.5 font-mono text-[9px]">
                {areaOppName ? formatAuthority(areaOppName) : ''}
              </td>
              <td className="border-b border-black px-2 py-1.5 font-mono text-[9px]">
                {vendorName || ''}
              </td>
            </tr>
            <tr>
              <td className="border-b border-r border-black px-2 py-2 font-bold">Signature</td>
              <td className="border-b border-r border-black px-2 py-2 text-[9px] font-mono">
                {issuerAppr?.SignedBy ? 'Signed (SAP)' : ''}
              </td>
              <td className="border-b border-r border-black px-2 py-2 text-[9px] font-mono">
                {accepterAppr?.SignedBy ? 'Signed (SAP)' : ''}
              </td>
              <td className="border-b border-r border-black px-2 py-2 text-[9px] font-mono">
                {areaOppAppr?.SignedBy ? 'Signed (SAP)' : ''}
              </td>
              <td className="border-b border-black px-2 py-2 text-[9px] font-mono" />
            </tr>
            <tr>
              <td className="border-b border-r border-black px-2 py-1 font-bold">Date</td>
              <td className="border-b border-r border-black px-2 py-1 font-mono text-[9px]">
                {formatDatePart(issuerAppr?.SignedDate || permit?.Erdat)}
              </td>
              <td className="border-b border-r border-black px-2 py-1 font-mono text-[9px]">
                {formatDatePart(accepterAppr?.SignedDate)}
              </td>
              <td className="border-b border-r border-black px-2 py-1 font-mono text-[9px]">
                {formatDatePart(areaOppAppr?.SignedDate)}
              </td>
              <td className="border-b border-black px-2 py-1 font-mono text-[9px]" />
            </tr>
            <tr>
              <td className="border-b border-r border-black px-2 py-1 font-bold">Time</td>
              <td className="border-b border-r border-black px-2 py-1 font-mono text-[9px]">
                {formatTimePart(issuerAppr?.SignedTime || permit?.Erzet)}
              </td>
              <td className="border-b border-r border-black px-2 py-1 font-mono text-[9px]">
                {formatTimePart(accepterAppr?.SignedTime)}
              </td>
              <td className="border-b border-r border-black px-2 py-1 font-mono text-[9px]">
                {formatTimePart(areaOppAppr?.SignedTime)}
              </td>
              <td className="border-b border-black px-2 py-1 font-mono text-[9px]" />
            </tr>
          </tbody>
        </table>

        {/* 5. Footer Notes (Exact wording from HSE/SAF/F/05 photo) */}
        <div className="px-2 py-1.5 text-[9px] leading-snug bg-white jha-avoid-break">
          <p className="font-semibold">
            Note: (1) PTW - JSA to be done by issuer and accepter jointly, if required include other cross functional members.
          </p>
          <p className="pl-7 font-semibold">
            (2) Area Operator is responsible for all the control measures and the effective implementation by signing this &ldquo;JSA&rdquo; before start of the activity.
          </p>
        </div>
      </div>
    </div>
  );
};
