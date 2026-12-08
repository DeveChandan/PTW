import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { build } from 'esbuild';

const result = await build({
  stdin: { contents: `export * from './src/core/ptw/siteProcedure'; export * from './src/core/api/modules/permitCreate.validation'; export * from './src/core/api/modules/sitePermit.api'; export * from './src/core/api/modules/gasTester.api'; export * from './src/core/api/modules/auditLog.api'; export { odataClient } from './src/core/api/odataClient';`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', define: { 'import.meta.env': '{}' },
});
const compiled = { exports: {} };
new Function('require', 'module', 'exports', result.outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const { emptySitePlan, sitePlanRows, preparePermitCreate, preparationsFor, PERMIT_CATEGORIES, approvalGuidance, getPermitValidityState, formatValidityDuration, sitePermitApi, gasTesterApi, auditLogApi, odataClient, toNatwCode, toEquipCode, toSapPermitType } = compiled.exports;
const completePlan = () => ({
  ...emptySitePlan(),
  nature: ['Welding'],
  tools: ['Welding machine'],
  fields: {
    JSA1: 'JSA-001',
    JSA2: 'Issuer, acceptor and contractor visited site',
    SHFT: '2099-01-01T16:00',
    ISSR: 'ISSUER',
    ACCP: 'ACCEPTOR',
    OPER: 'OPERATOR',
    OTHR: 'Special work scope',
    FWNM: 'Fire Watcher 01',
    FWCT: '9876543210',
    SBNM: 'Standby Person 01',
    SBCT: '9876543211',
    RESC: 'Rescue Plan RP-01',
    RIGP: 'Rigging Plan RG-01',
    CHEM: 'Nitrogen purge'
  }
});

function payload(primary = 'HOT', plan = completePlan()) {
  return {
    PermitType: primary, Werks: '1000', JobDesc: 'Maintain equipment', SupvName: 'Supervisor', Aufnr: '000000000123', Qmnum: '', AreaLoc: 'Area A', ExecDept: 'Maintenance',
    ValidFromD: '2099-01-01', ValidFromT: '08:00', ValidToD: '2099-01-01', ValidToT: '16:00', GasTestRequired: 'Y', GasTestFreqHr: '2', PersonsQty: 1, IsolationRequired: 'Y',
    FireWatchName: (plan.fields.FWNM || plan.fields.FWAT || '').trim(),
    FireWatchContact: (plan.fields.FWCT || '').trim() || '0',
    StandByName: (plan.fields.SBNM || plan.fields.STBY || '').trim(),
    StandByContact: (plan.fields.SBCT || '').trim() || '0',
    ChemicalContent: (plan.fields.CHEM || '').trim(),
    RiggingPlanRescuePlan: (() => {
      const rig = (plan.fields.RIGP || '').trim();
      const resc = (plan.fields.RESC || '').trim();
      if (rig && resc) return `${rig} / ${resc}`;
      return rig || resc || '';
    })(),
    _Worker: [{ WorkerName: 'Worker', WorkerTypeCode: 'EMP', EmpId: 'W1' }], _HazardControl: [{ HazardDesc: 'Stored energy', ControlDesc: 'Isolate' }],
    _Isolation: [],
    _WorkType: [primary, ...plan.additionalTypes].map((t, i) => ({ ItemNo: String(i + 1), WorkType: toSapPermitType(t) })),
    _NATW: plan.nature.map((n, i) => {
      const isOther = n === 'Other' && Boolean((plan.fields.OTHER_NATURE || '').trim());
      const desc = isOther ? `Other: ${plan.fields.OTHER_NATURE.trim()}` : n;
      return { ItemNo: String(i + 1), NatwCode: toNatwCode(n), NatwDesc: desc, OtherText: isOther ? plan.fields.OTHER_NATURE.trim() : '' };
    }),
    _Equipment: plan.tools.map((t, i) => {
      const isOther = t === 'Other' && Boolean((plan.fields.OTHER_TOOLS || '').trim());
      const desc = isOther ? `Other: ${plan.fields.OTHER_TOOLS.trim()}` : t;
      return { ItemNo: String(i + 1), EquipCode: toEquipCode(t), EquipDesc: desc, OtherText: isOther ? plan.fields.OTHER_TOOLS.trim() : '' };
    }),
    _Safety: sitePlanRows(primary, plan)
  };
}

test('permit creation allows blank supervisor details and no crew with site procedure completed', () => {
  for (const crew of [[], undefined]) {
    const body = preparePermitCreate({
      ...payload(), SupvName: '', SupvPhone: '', PersonsQty: 0, _Worker: crew
    });
    assert.equal(body.SupvName, '');
    assert.equal(body.SupvPhone, '');
    assert.ok(!('_Worker' in body));
  }
  assert.throws(() => preparePermitCreate({ ...payload(), PersonsQty: 1, _Worker: [] }), /crew quantity/);
  assert.throws(() => preparePermitCreate({
    ...payload(), _Worker: [{ WorkerName: '', WorkerTypeCode: 'EMP', EmpId: 'W1' }]
  }), /Each worker needs/);
  // Employee workers can be added without EmpId or PhoneNo
  const empNoIdBody = preparePermitCreate({
    ...payload(),
    _Worker: [{ WorkerName: 'Ramesh Patel', WorkerTypeCode: 'EMP', EmpId: '', PhoneNo: '' }]
  });
  assert.equal(empNoIdBody._Worker[0].WorkerName, 'Ramesh Patel');
  assert.equal(empNoIdBody._Worker[0].EmpId, '');
  assert.equal(empNoIdBody._Worker[0].PhoneNo, '');
});

test('every procedure category and combined work fits the SAP creation schema without fabricated signatures', () => {
  for (const category of PERMIT_CATEGORIES) {
    const plan = completePlan(); plan.additionalTypes = ['HOT', 'CONF', 'EXCV', 'HGHT', 'LINE', 'RIGG', 'RAD', 'HYPN', 'ELEC', 'OTHER'];
    const body = preparePermitCreate(payload(category.code, plan));
    assert.equal(body.Status, 'INTD');
    assert.ok(body._Safety.some(row => row.ItemCode === 'DOCV'));
    assert.ok(!body._Safety.some(row => row.ItemCode === 'JSA1'));
    assert.ok(body._Safety.some(row => row.ItemCode === 'DRAW'));
    assert.ok(body._Safety.some(row => row.ItemCode === 'FC02'));
    assert.ok(body._Safety.every(row => row.VerifiedBy === '' && row.VerifiedAt === null));
    assert.equal(new Set(body._Safety.map(row => row.ItemNo)).size, body._Safety.length);
    for (const key of ['_Approval', '_GasTest', '_ShiftRenewal', '_AuditLog']) assert.ok(!(key in body));
  }
});

test('confined space entry maps CONF to CSE in outbound SAP payload and accepts CSE directly', () => {
  const plan = completePlan();
  const bodyConf = preparePermitCreate(payload('CONF', plan));
  assert.equal(bodyConf.PermitType, 'CSE');

  const bodyCse = preparePermitCreate(payload('CSE', plan));
  assert.equal(bodyCse.PermitType, 'CSE');
  assert.throws(() => preparePermitCreate({ ...payload('CSE', plan), IsolationRequired: 'N' }), /positive isolation/);
  assert.throws(() => preparePermitCreate({ ...payload('CSE', plan), GasTestFreqHr: '8' }), /two hours/);
});

test('primary permit type and multiple additional work categories are mapped to SAP child table _WorkType', () => {
  // Single category (primary only, no additional categories): primary permit type is passed in _WorkType
  const singlePlan = completePlan();
  const singleBody = preparePermitCreate(payload('HOT', singlePlan));
  assert.equal(singleBody.PermitType, 'HOT');
  assert.ok(Array.isArray(singleBody._WorkType));
  assert.equal(singleBody._WorkType.length, 1);
  assert.deepEqual(singleBody._WorkType, [
    { SeqNo: '1', WorkType: 'HOT' }
  ]);

  // Multiple categories selected in Section A: primary HOT, additional CONF (CSE) and EXCV
  const multiPlan = completePlan();
  multiPlan.additionalTypes = ['CONF', 'EXCV'];
  const multiBody = preparePermitCreate(payload('HOT', multiPlan));
  assert.equal(multiBody.PermitType, 'HOT');
  assert.ok(Array.isArray(multiBody._WorkType));
  assert.equal(multiBody._WorkType.length, 3);
  assert.deepEqual(multiBody._WorkType, [
    { SeqNo: '1', WorkType: 'HOT' },
    { SeqNo: '2', WorkType: 'CSE' },
    { SeqNo: '3', WorkType: 'EXCV' }
  ]);

  // Explicit payload._WorkType takes precedence with sequential SeqNo
  const elecPlan = completePlan();
  elecPlan.additionalTypes = ['ELEC'];
  const explicitBody = preparePermitCreate({
    ...payload('COLD', elecPlan),
    _WorkType: [
      { WorkType: 'COLD' },
      { WorkType: 'ELEC' }
    ]
  });
  assert.equal(explicitBody.PermitType, 'COLD');
  assert.deepEqual(explicitBody._WorkType, [
    { SeqNo: '1', WorkType: 'COLD' },
    { SeqNo: '2', WorkType: 'ELEC' }
  ]);
});

test('compliance checklist responses across categories are validated and serialized into SAP child table _CHK', () => {
  const plan = completePlan();

  // Omitted when empty
  const emptyBody = preparePermitCreate(payload('HOT', plan));
  assert.equal(emptyBody._CHK, undefined);

  // Serialized with uppercase answer, mapped SAP permit type, and trimmed fields
  const bodyWithChk = preparePermitCreate({
    ...payload('HOT', plan),
    _CHK: [
      {
        QuestionnaireId: 'Q001',
        PermitType: 'HOT',
        Answer: 'YES',
        Remarks: 'Fire blankets inspected'
      },
      {
        QuestionnaireId: 'Q002',
        PermitType: 'CONF', // Maps to CSE
        Answer: 'no', // Normalizes to NO
        Remarks: 'Forced air blower pending'
      },
      {
        QuestionnaireId: 'Q003',
        PermitType: 'CSE',
        Answer: 'NA',
        Remarks: ''
      }
    ]
  });

  assert.ok(Array.isArray(bodyWithChk._CHK));
  assert.equal(bodyWithChk._CHK.length, 3);
  assert.deepEqual(bodyWithChk._CHK, [
    {
      QuestionnaireId: 'Q001',
      PermitType: 'HOT',
      Answer: 'YES',
      Remarks: 'Fire blankets inspected'
    },
    {
      QuestionnaireId: 'Q002',
      PermitType: 'CSE',
      Answer: 'NO',
      Remarks: 'Forced air blower pending'
    },
    {
      QuestionnaireId: 'Q003',
      PermitType: 'CSE',
      Answer: 'NA',
      Remarks: ''
    }
  ]);
  assert.ok(!bodyWithChk._Safety.some(r => r.ItemCode?.startsWith('Q')), 'Compliance checklist items must not be added to _Safety entity');

  // Validation: Missing QuestionnaireId rejected
  assert.throws(() => preparePermitCreate({
    ...payload('HOT', plan),
    _CHK: [{ QuestionnaireId: '', PermitType: 'HOT', Answer: 'YES', Remarks: '' }]
  }), /QuestionnaireId/);

  // Validation: Missing Answer rejected
  assert.throws(() => preparePermitCreate({
    ...payload('HOT', plan),
    _CHK: [{ QuestionnaireId: 'Q001', PermitType: 'HOT', Answer: '', Remarks: '' }]
  }), /Answer/);

  // Validation: Duplicate composite key (PermitType + QuestionnaireId) rejected
  assert.throws(() => preparePermitCreate({
    ...payload('HOT', plan),
    _CHK: [
      { QuestionnaireId: 'Q001', PermitType: 'HOT', Answer: 'YES', Remarks: '' },
      { QuestionnaireId: 'Q001', PermitType: 'HOT', Answer: 'NO', Remarks: '' }
    ]
  }), /Duplicate _CHK/);
});

test('initial site validity checks eight-hour and actual shift boundaries, including midnight', () => {
  assert.doesNotThrow(() => preparePermitCreate(payload()));
  assert.throws(() => preparePermitCreate({ ...payload(), ValidToT: '16:01' }), /eight hours/);
  const overnight = completePlan();
  assert.doesNotThrow(() => preparePermitCreate({ ...payload('HOT', overnight), ValidFromT: '22:00', ValidToD: '2099-01-02', ValidToT: '06:00' }));
  assert.throws(() => preparePermitCreate({ ...payload('HOT', overnight), ValidFromT: '22:00', ValidToD: '2099-02-30', ValidToT: '06:00' }), /valid/);
});

test('combined activities cannot bypass gas interval or isolation planning checks', () => {
  const plan = completePlan(); plan.additionalTypes = ['CONF'];
  assert.throws(() => preparePermitCreate({ ...payload('COLD', plan), GasTestFreqHr: '8' }), /two hours/);
  assert.throws(() => preparePermitCreate({ ...payload('CONF'), IsolationRequired: 'N' }), /positive isolation/);
  assert.equal(preparePermitCreate({ ...payload(), _Isolation: [] }).Status, 'INTD');
});

test('optional JSA reference, mandatory scope and NA reasons are checked without sending Section D to _Safety', () => {
  const plan = completePlan();
  plan.fields.JSA1 = '';
  // JSA document reference (JSA1) is optional and Section D is not sent to _Safety
  const prepared = preparePermitCreate(payload('HOT', plan));
  assert.ok(!prepared._Safety.some(r => r.ItemCode === 'JSA1' || r.ItemCode === 'ISSR' || r.ItemCode === 'ACCP'));
  plan.checks.F004 = { response: 'NA', remarks: '' };
  assert.throws(() => preparePermitCreate(payload('HOT', plan)), /not applicable/);
  plan.checks.F004.remarks = 'No process equipment opened';
  assert.doesNotThrow(() => preparePermitCreate(payload('HOT', plan)));
  assert.throws(() => preparePermitCreate({ ...payload(), AreaLoc: '' }), /work area/);
});

test('changing category excludes obsolete conditional data and omits TYPE/NATR/TOOL/Section D/header duplicates from _Safety', () => {
  const plan = completePlan(); plan.fields.STBY = 'Standby A'; plan.checks.FC02 = { response: 'YES', remarks: 'Entry plan ready' };
  const confRows = sitePlanRows('CONF', plan);
  assert.ok(confRows.some(row => row.ItemCode === 'FC02'));
  assert.ok(confRows.some(row => row.ItemCode === 'RESC'));
  assert.ok(!sitePlanRows('COLD', plan).some(row => row.ItemCode === 'RESC' || row.ItemCode === 'FC02'));
  const excludedCodes = new Set(['TYPE', 'NATR', 'TOOL', 'FWNM', 'FWCT', 'SBNM', 'SBCT', 'FWAT', 'STBY', 'JSA1', 'JSA2', 'SHFT', 'ISSR', 'ACCP', 'OPER', 'AP01', 'AP02', 'AP03', 'DIST']);
  assert.ok(!confRows.some(row => excludedCodes.has(row.ItemCode)));
  assert.ok(preparationsFor(['COLD']).some(row => row.code === 'F001'));
});

test('new general safety category fits SAP and retains reported evidence', () => {
  const p = payload(); p._Safety.push({ Category: 'GEN', ItemCode: 'S001', ValueText: 'Additional preparation', Response: 'NO', Remarks: 'Pending' });
  assert.equal(preparePermitCreate(p)._Safety.find(row => row.ItemCode === 'S001').Category, 'GEN');
});

test('approval planning respects time boundaries and exposes unresolved routes', () => {
  assert.match(approvalGuidance(['CONF'], '22:59')[0], /Approvers I and II/);
  assert.match(approvalGuidance(['CONF'], '23:00')[0], /Approver III/);
  assert.match(approvalGuidance(['HOT'], '08:59')[0], /Approver II/);
  assert.match(approvalGuidance(['HOT'], '09:00')[0], /Approvers I and II/);
  assert.match(approvalGuidance(['RAD'], '17:30')[0], /Approvers I and II/);
  assert.match(approvalGuidance(['LINE'], '12:00')[0], /conflict/);
  assert.match(approvalGuidance(['HOT'], 'bad')[0], /start time/);
});

test('gas evaluation never silently chooses disputed thresholds or accepts invalid readings', () => {
  const reading = { oxygenPct: 20.9, flammableLelPct: 0, h2sPpm: 0, coPpm: 0 };
  assert.equal(gasTesterApi.validateLimits(reading).safe, false);
  const limits = { minOxygen: 19.5, maxOxygen: 23.5, maxFlammableLel: 0, maxH2sPpm: 0, maxCoPpm: 0 };
  assert.equal(gasTesterApi.validateLimits(reading, limits).safe, true);
  for (const value of [NaN, Infinity, -1, undefined]) assert.equal(gasTesterApi.validateLimits({ ...reading, coPpm: value }, limits).safe, false);
  assert.equal(gasTesterApi.validateLimits({ ...reading, flammableLelPct: 1 }, limits).safe, false);
  assert.equal(gasTesterApi.validateLimits(reading, { ...limits, minOxygen: 30 }).safe, false);
  assert.equal(gasTesterApi.validateLimits({}, limits).safe, false);
});

test('calibration errors, absent flags, wrong device and expiry never produce calibrated=true', async () => {
  const original = odataClient.get;
  try {
    odataClient.get = async () => { throw new Error('Unavailable'); };
    assert.deepEqual(await gasTesterApi.getDeviceCalibration('M1'), { deviceId: 'M1', validUntil: '', isCalibrated: false });
    for (const data of [{}, { DeviceId: 'M1', IsCalibrated: true, ValidUntil: '2000-01-01' }, { DeviceId: 'M2', IsCalibrated: true, ValidUntil: '2099-01-01' }]) {
      odataClient.get = async () => ({ data }); assert.equal((await gasTesterApi.getDeviceCalibration('M1')).isCalibrated, false);
    }
    odataClient.get = async () => ({ data: { DeviceId: 'M1', IsCalibrated: true, ValidUntil: '2099-01-01' } });
    assert.equal((await gasTesterApi.getDeviceCalibration('M1')).isCalibrated, true);
  } finally { odataClient.get = original; }
});

test('SAP record read uses metadata field names and escapes OData literals', async () => {
  const original = odataClient.get; const calls = [];
  try {
    odataClient.get = async url => { calls.push(url); return { data: { value: [], Permit_No: 'P1' } }; };
    await sitePermitApi.list('1000', "O'Brien", 25);
    const url = new URL(calls[0], 'http://local/');
    assert.match(url.searchParams.get('$filter'), /Werks eq '1000'/);
    assert.match(url.searchParams.get('$filter'), /O''Brien/);
    assert.equal(url.searchParams.get('$skip'), '25');
    await sitePermitApi.read("P'1");
    assert.match(decodeURIComponent(calls[1]), /PermitInfo\('P''1'\)/);
    assert.ok(!new URL(calls[1], 'http://local/').searchParams.get('$expand').includes('_GasTest'));
    assert.ok(!new URL(calls[1], 'http://local/').searchParams.get('$expand').includes('_AuditLog'));
    assert.ok(new URL(calls[1], 'http://local/').searchParams.get('$expand').includes('_Isolation($expand=_Item)'));
    assert.ok(new URL(calls[1], 'http://local/').searchParams.get('$expand').includes('_WorkType'));
    assert.ok(new URL(calls[1], 'http://local/').searchParams.get('$expand').includes('_CHK'));
    assert.ok(new URL(calls[1], 'http://local/').searchParams.get('$expand').includes('_Equipment'));
    assert.ok(new URL(calls[1], 'http://local/').searchParams.get('$expand').includes('_NATW'));
    assert.equal(calls[2], 'GasTest');
    assert.doesNotMatch(calls[1], /GasTests|Hazards|PpeItems/);
    odataClient.get = async () => ({ data: {} });
    await assert.rejects(sitePermitApi.list('', ''), /permit list/);
    await assert.rejects(sitePermitApi.read('P1'), /requested permit/);
  } finally { odataClient.get = original; }
});

test('sitePermitApi.list generates backend Erdat date filter, $select projection, and $orderby matching SAP OData V4 specification', async () => {
  const original = odataClient.get;
  const calls = [];
  try {
    odataClient.get = async (url) => {
      calls.push(url);
      return { data: { value: [], '@odata.count': 0 } };
    };

    // 1. Using options object
    await sitePermitApi.list({
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
      select: ['Permit_No', 'Status', 'PermitType', 'Werks', 'Erdat'],
      orderBy: 'Erdat desc,Permit_No desc',
      top: 50,
      expand: []
    });

    const call1 = calls[0];
    const url1 = new URL(call1, 'http://local/');
    assert.equal(url1.searchParams.get('$filter'), 'Erdat ge 2026-11-01 and Erdat le 2026-11-30');
    assert.equal(url1.searchParams.get('$select'), 'Permit_No,Status,PermitType,Werks,Erdat');
    assert.equal(url1.searchParams.get('$orderby'), 'Erdat desc,Permit_No desc');
    assert.equal(url1.searchParams.get('$top'), '50');
    assert.equal(url1.searchParams.get('$count'), 'true');
    assert.ok(!url1.searchParams.has('$expand'));

    // 2. Using positional parameters
    await sitePermitApi.list(
      '1002',
      '',
      0,
      undefined,
      'HOT',
      'ISSU',
      25,
      ['_WorkType'],
      ['Permit_No', 'Status'],
      '2026-11-15',
      '2026-11-20'
    );

    const call2 = calls[1];
    const url2 = new URL(call2, 'http://local/');
    assert.match(url2.searchParams.get('$filter'), /Werks eq '1002'/);
    assert.match(url2.searchParams.get('$filter'), /PermitType eq 'HOT'/);
    assert.match(url2.searchParams.get('$filter'), /Status eq 'ISSU' or Status eq 'ACTV'/);
    assert.match(url2.searchParams.get('$filter'), /Erdat ge 2026-11-15 and Erdat le 2026-11-20/);
    assert.equal(url2.searchParams.get('$select'), 'Permit_No,Status');
    assert.equal(url2.searchParams.get('$top'), '25');

    // 3. Single date filter
    await sitePermitApi.list({
      plant: '1000',
      dateFrom: '2026-11-17',
      dateTo: '2026-11-17'
    });
    const call3 = calls[2];
    const url3 = new URL(call3, 'http://local/');
    assert.equal(url3.searchParams.get('$filter'), "Werks eq '1000' and Erdat eq 2026-11-17");

    // 4. getPlantSummary with date range
    calls.length = 0;
    odataClient.get = async (url) => {
      calls.push(url);
      return {
        data: {
          value: [
            { Permit_No: 'P1', PermitType: 'HOT', Status: 'ISSU' },
            { Permit_No: 'P2', PermitType: 'COLD', Status: 'CRTD' },
            { Permit_No: 'P3', PermitType: 'CONF', Status: 'INTD' }
          ]
        }
      };
    };

    const summary = await sitePermitApi.getPlantSummary('1002', undefined, true, '2026-11-10', '2026-11-17');
    assert.equal(summary.total, 3);
    assert.equal(summary.active, 1);
    assert.equal(summary.draft, 1);
    assert.equal(summary.intended, 1);
    assert.equal(summary.categoryCounts.HOT, 1);
    assert.equal(summary.categoryCounts.COLD, 1);
    assert.equal(summary.categoryCounts.CONF, 1);
    assert.equal(summary.dateFrom, '2026-11-10');
    assert.equal(summary.dateTo, '2026-11-17');

    const summaryUrl = new URL(calls[0], 'http://local/');
    assert.match(summaryUrl.searchParams.get('$filter'), /Werks eq '1002'/);
    assert.match(summaryUrl.searchParams.get('$filter'), /Erdat ge 2026-11-10 and Erdat le 2026-11-17/);
  } finally {
    odataClient.get = original;
  }
});

test('nature of work and tools/equipment are serialized into SAP child tables _NATW and _Equipment with unique ItemNo keys', () => {
  const plan = completePlan();
  plan.nature = ['Welding', 'Gas cutting', 'Opening line', 'Opening equipment'];
  plan.tools = ['Welding machine', 'Gas cylinders / cutting set'];
  const body = preparePermitCreate(payload('HOT', plan));

  assert.ok(Array.isArray(body._NATW));
  assert.equal(body._NATW.length, 4);
  assert.deepEqual(body._NATW, [
    { ItemNo: '1', NatwCode: 'WELD', NatwDesc: 'Welding', OtherText: '' },
    { ItemNo: '2', NatwCode: 'GAS_CUT', NatwDesc: 'Gas cutting', OtherText: '' },
    { ItemNo: '3', NatwCode: 'OPEN_LINE', NatwDesc: 'Opening line', OtherText: '' },
    { ItemNo: '4', NatwCode: 'OPEN_EQUIP', NatwDesc: 'Opening equipment', OtherText: '' }
  ]);

  assert.ok(Array.isArray(body._Equipment));
  assert.equal(body._Equipment.length, 2);
  assert.deepEqual(body._Equipment, [
    { ItemNo: '1', EquipCode: 'WELD_MCH', EquipDesc: 'Welding machine', OtherText: '' },
    { ItemNo: '2', EquipCode: 'GAS_CYL', EquipDesc: 'Gas cylinders / cutting set', OtherText: '' }
  ]);

  // Explicit payload with single item and custom text
  const explicitBody = preparePermitCreate({
    ...payload('HOT', completePlan()),
    _NATW: [
      { NatwCode: 'WELD', NatwDesc: 'Welding', OtherText: 'Field pipe weld' }
    ],
    _Equipment: [
      { EquipCode: 'WELD_MCH', EquipDesc: 'Welding machine', OtherText: 'Inverter 400A' }
    ]
  });
  assert.equal(explicitBody._NATW.length, 1);
  assert.equal(explicitBody._NATW[0].ItemNo, '1');
  assert.equal(explicitBody._NATW[0].OtherText, 'Field pipe weld');
  assert.equal(explicitBody._Equipment.length, 1);
  assert.equal(explicitBody._Equipment[0].ItemNo, '1');
  assert.equal(explicitBody._Equipment[0].OtherText, 'Inverter 400A');
});

test('other checkboxes in nature and tools capture user input into OtherText without duplicating into _Safety', () => {
  const plan = completePlan();
  plan.nature = ['Welding', 'Other'];
  plan.tools = ['Welding machine', 'Other'];
  plan.fields.OTHER_NATURE = 'Refractory lining repair';
  plan.fields.OTHER_TOOLS = 'Special diamond wire cutter';

  const body = preparePermitCreate(payload('HOT', plan));

  assert.ok(Array.isArray(body._NATW));
  assert.equal(body._NATW.length, 2);
  const otherNatw = body._NATW.find(n => n.NatwCode === 'OTHER');
  assert.ok(otherNatw);
  assert.equal(otherNatw.OtherText, 'Refractory lining repair');
  assert.equal(otherNatw.NatwDesc, 'Other: Refractory lining repair');

  assert.ok(Array.isArray(body._Equipment));
  assert.equal(body._Equipment.length, 2);
  const otherEquip = body._Equipment.find(e => e.EquipCode === 'OTHER');
  assert.ok(otherEquip);
  assert.equal(otherEquip.OtherText, 'Special diamond wire cutter');
  assert.equal(otherEquip.EquipDesc, 'Other: Special diamond wire cutter');

  // Verify _Safety does NOT duplicate NATR or TOOL rows (stored in _NATW and _Equipment instead)
  assert.ok(!body._Safety.some(s => s.ItemCode === 'NATR' || s.ItemCode === 'TOOL'));
});

test('legacy gas writes cannot silently persist a manufactured pass flag', async () => {
  await assert.rejects(gasTesterApi.recordTest({}), /SAP workflow action/);
});

test('special safety roles and plan references are validated and serialized into OData payload', () => {
  const plan = completePlan();

  // 1. Valid payload serializes all 6 fields
  const body = preparePermitCreate(payload('HOT', plan));
  assert.equal(body.FireWatchName, 'Fire Watcher 01');
  assert.equal(body.FireWatchContact, '9876543210');
  assert.equal(body.StandByName, 'Standby Person 01');
  assert.equal(body.StandByContact, '9876543211');
  assert.equal(body.ChemicalContent, 'Nitrogen purge');
  assert.equal(body.RiggingPlanRescuePlan, 'Rigging Plan RG-01 / Rescue Plan RP-01');

  // 2. Default contacts serialize as "0" when not applicable (e.g. COLD permit)
  const defaultContactPayload = payload('COLD', plan);
  defaultContactPayload.FireWatchContact = '0';
  defaultContactPayload.StandByContact = '0';
  const serializedDefaults = preparePermitCreate(defaultContactPayload);
  assert.equal(serializedDefaults.FireWatchContact, '0');
  assert.equal(serializedDefaults.StandByContact, '0');

  // 3. Hot work enforces mandatory FireWatchName while FireWatchContact is optional (defaults to "0")
  const noFwPayload = payload('HOT', plan);
  noFwPayload.FireWatchName = '';
  noFwPayload._Safety = noFwPayload._Safety.filter(r => r.ItemCode !== 'FWNM' && r.ItemCode !== 'FWAT');
  assert.throws(() => preparePermitCreate(noFwPayload), /FireWatchName/);

  const noFwPhonePayload = payload('HOT', plan);
  noFwPhonePayload.FireWatchContact = '0';
  noFwPhonePayload._Safety = noFwPhonePayload._Safety.filter(r => r.ItemCode !== 'FWCT');
  const hotOptionalPhone = preparePermitCreate(noFwPhonePayload);
  assert.equal(hotOptionalPhone.FireWatchContact, '0');

  // 4. Confined Space Entry enforces mandatory StandByName and Rescue plan while StandByContact is optional (defaults to "0")
  const confPlan = completePlan();
  const confPayload = payload('CONF', confPlan);
  confPayload.StandByName = '';
  confPayload._Safety = confPayload._Safety.filter(r => r.ItemCode !== 'SBNM' && r.ItemCode !== 'STBY');
  assert.throws(() => preparePermitCreate(confPayload), /StandByName/);

  const confNoPhonePayload = payload('CONF', confPlan);
  confNoPhonePayload.StandByContact = '0';
  confNoPhonePayload._Safety = confNoPhonePayload._Safety.filter(r => r.ItemCode !== 'SBCT');
  const confOptionalPhone = preparePermitCreate(confNoPhonePayload);
  assert.equal(confOptionalPhone.StandByContact, '0');

  const confNoRescuePayload = payload('CONF', confPlan);
  confNoRescuePayload.RiggingPlanRescuePlan = '';
  confNoRescuePayload._Safety = confNoRescuePayload._Safety.filter(r => r.ItemCode !== 'RESC');
  assert.throws(() => preparePermitCreate(confNoRescuePayload), /Rescue plan/);

  // 5. Rigging enforces mandatory Rigging plan
  const rigPlan = completePlan();
  const rigPayload = payload('RIGG', rigPlan);
  rigPayload.RiggingPlanRescuePlan = '';
  rigPayload._Safety = rigPayload._Safety.filter(r => r.ItemCode !== 'RIGP');
  assert.throws(() => preparePermitCreate(rigPayload), /Rigging plan/);

  // 6. 10-digit phone number validation for FireWatchContact and StandByContact (< 10 digits rejected)
  const invalidFwPhone = payload('HOT', plan);
  invalidFwPhone.FireWatchContact = '9825';
  assert.throws(() => preparePermitCreate(invalidFwPhone), /10 digits required/);

  const invalidSbPhone = payload('CONF', confPlan);
  invalidSbPhone.StandByContact = '12345';
  assert.throws(() => preparePermitCreate(invalidSbPhone), /10 digits required/);
});

test('AuditLog is queried directly from standalone AuditLog entity set and sorted chronologically without fallback mock data', async () => {
  const original = odataClient.get;
  const calls = [];
  try {
    odataClient.get = async (url) => {
      calls.push(url);
      if (url.includes('AuditLog')) {
        return {
          data: {
            value: [
              {
                PermitNo: 'PTW0000085',
                AuditId: '025C0C2FEE661FE1B4D6795455BDE994',
                Action: 'CREATE',
                NewStatus: '',
                Actor: 'VERTIF-V',
                EventAt: '2026-10-28T09:41:46.966958Z',
                Comments: 'CREATE: 1 field(s) changed.'
              },
              {
                PermitNo: 'PTW0000085',
                AuditId: '025C0C2FEE661FE1B4D730EEA217E994',
                Action: 'GAS_CREATE',
                NewStatus: 'CRTD',
                Actor: 'VERTIF-V',
                EventAt: '2026-10-28T10:22:51.794988Z',
                Comments: 'Gas Test record(s) created'
              }
            ]
          }
        };
      }
      return { data: { value: [] } };
    };

    const logs = await auditLogApi.getAuditLogs('PTW0000085');
    assert.equal(logs.length, 2);
    // Should sort newest first (GAS_CREATE at 10:22 before CREATE at 09:41)
    assert.equal(logs[0].Action, 'GAS_CREATE');
    assert.equal(logs[1].Action, 'CREATE');
    assert.match(calls[0], /AuditLog/);
    assert.match(decodeURIComponent(calls[0]), /PermitNo(\+| )eq(\+| )'PTW0000085'/);

    // Test empty response returns [] without fake records
    calls.length = 0;
    odataClient.get = async () => ({ data: { value: [] } });
    const emptyLogs = await auditLogApi.getAuditLogs('PTW0000099');
    assert.deepEqual(emptyLogs, []);

    // Test error returns [] without fake records
    odataClient.get = async () => { throw new Error('SAP Gateway 500'); };
    const errorLogs = await auditLogApi.getAuditLogs('PTW0000099');
    assert.deepEqual(errorLogs, []);
  } finally {
    odataClient.get = original;
  }
});

test('non-Section-D reference fields mapping to _Safety.ReferenceNo reject values over 30 characters and Section D fields are omitted from _Safety', () => {
  const plan = completePlan();
  plan.fields.JSA1 = 'JSA-DOCUMENT-REFERENCE-EXCEEDING-30';
  const preparedWithLongJsa = preparePermitCreate(payload('HOT', plan));
  assert.ok(!preparedWithLongJsa._Safety.some(r => r.ItemCode === 'JSA1'));

  const drawPlan = completePlan();
  drawPlan.fields.DRAW = 'ISO-DRAWING-REFERENCE-LONGER-THAN-30-CHARS';
  assert.throws(
    () => preparePermitCreate(payload('LINE', drawPlan)),
    /Isolation drawing reference \(DRAW\) ReferenceNo must be at most 30 characters/
  );

  const okPlan = completePlan();
  okPlan.fields.DRAW = '123456789012345678901234567890'; // exactly 30 chars
  assert.doesNotThrow(() => preparePermitCreate(payload('LINE', okPlan)));

  // RESC supports up to 255 characters in _Safety.Remarks (with header RiggingPlanRescuePlan capped at 100 chars)
  const longRescuePlan = completePlan();
  longRescuePlan.fields.RESC = 'R'.repeat(255);
  const rescuePayload = payload('CONF', longRescuePlan);
  rescuePayload.RiggingPlanRescuePlan = longRescuePlan.fields.RESC.slice(0, 100);
  const preparedRescue = preparePermitCreate(rescuePayload);
  assert.equal(preparedRescue._Safety.find(r => r.ItemCode === 'RESC').Remarks.length, 255);
});

test('getPermitValidityState accurately detects expired, expiring soon, valid, and unknown IST validity windows', () => {
  const nowIst1730 = Date.parse('2026-12-04T17:30:00+05:30');

  const expired = getPermitValidityState({ ValidToD: '2026-12-04', ValidToT: '17:00:00' }, nowIst1730);
  assert.equal(expired.isExpired, true);
  assert.equal(expired.severity, 'expired');
  assert.equal(expired.shortLabel, 'Validity Ended');
  assert.equal(expired.label, 'Expired 30m ago');

  const expiringSoon = getPermitValidityState({ ValidToD: '2026-12-04', ValidToT: '17:50:00' }, nowIst1730);
  assert.equal(expiringSoon.isExpired, false);
  assert.equal(expiringSoon.isExpiringSoon, true);
  assert.equal(expiringSoon.severity, 'expiring_soon');
  assert.equal(expiringSoon.label, 'Expires in 20m');

  const valid = getPermitValidityState({ ValidToD: '2026-12-04', ValidToT: '20:00:00' }, nowIst1730);
  assert.equal(valid.isExpired, false);
  assert.equal(valid.isExpiringSoon, false);
  assert.equal(valid.severity, 'valid');
  assert.equal(valid.label, '2h 30m left');

  const unknown = getPermitValidityState({ ValidToD: '', ValidToT: '' }, nowIst1730);
  assert.equal(unknown.isExpired, false);
  assert.equal(unknown.severity, 'unknown');

  assert.equal(formatValidityDuration(90 * 60 * 1000), '1h 30m');
});

test('shift handover API fetches HO_PENDING/HO_DONE rows and posts SignerRole to signShiftHandover', async () => {
  const originalGet = odataClient.get;
  const originalPost = odataClient.post;
  const calls = [];
  try {
    odataClient.get = async (url) => {
      calls.push({ method: 'GET', url });
      return {
        data: {
          value: [
            {
              RenewalNo: '0002',
              Status: 'HO_DONE',
              IssuerSignedBy: 'ISSU01',
              IssuerSignedAt: '2026-12-05T10:30:00Z',
              AreaOpSignedBy: 'AOPR01',
              AreaOpSignedAt: '2026-12-05T10:32:00Z'
            }
          ]
        }
      };
    };
    odataClient.post = async (url, body) => {
      calls.push({ method: 'POST', url, body });
      return { data: {} };
    };

    const result = await sitePermitApi.signShiftHandover('0000000123', 'AREA_OP');
    assert.equal(result?.Status, 'HO_DONE');
    assert.equal(result?.AreaOpSignedBy, 'AOPR01');

    const postCall = calls.find((c) => c.method === 'POST');
    assert.ok(postCall);
    assert.equal(
      postCall.url,
      "PermitInfo(Permit_No='0000000123')/com.sap.gateway.srvd_a2x.zptw_services.v0001.signShiftHandover"
    );
    assert.deepEqual(postCall.body, { SignerRole: 'AREA_OP' });

    const getCall = calls.find((c) => c.method === 'GET');
    assert.ok(getCall);
    assert.match(getCall.url, /ShiftRenewal\?/);
    assert.match(getCall.url, /HO_PENDING/);
    assert.match(getCall.url, /HO_DONE/);
    assert.match(getCall.url, /RenewalNo%20desc|RenewalNo\+desc/);

    await assert.rejects(
      () => sitePermitApi.signShiftHandover('0000000123', 'INVALID'),
      /SignerRole must be ISSUER or AREA_OP/
    );
  } finally {
    odataClient.get = originalGet;
    odataClient.post = originalPost;
  }
});


