import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { build } from 'esbuild';

const bundled = await build({
  stdin: {
    contents: `
      export * from './src/core/api/modules/jsa.api';
      export * from './src/core/ptw/jsaHazardMapper';
      export * from './src/core/offline/offlineDb';
      export { odataClient } from './src/core/api/odataClient';
      export { preparePermitCreate } from './src/core/api/modules/permitCreate.validation';
    `,
    resolveDir: process.cwd(),
    loader: 'tsx'
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  define: { 'import.meta.env': '{}' }
});

const compiled = { exports: {} };
new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(
  createRequire(import.meta.url),
  compiled,
  compiled.exports
);

const {
  jsaApi,
  jsaRowToHazardControl,
  hazardControlToJsaRow,
  extractPermitJsaRows,
  isJsaHazardRow,
  setOfflineStorageAdapter,
  createMemoryOfflineAdapter,
  odataClient,
  preparePermitCreate
} = compiled.exports;

test('jsaApi.fetchJsaMaster groups /JSA rows by JsaTemplateName, sorts by StepSeq, and caches for offline F4 help', async () => {
  setOfflineStorageAdapter(createMemoryOfflineAdapter());
  jsaApi.clearCache();

  const savedAdapter = odataClient.instance.defaults.adapter;
  odataClient.instance.defaults.adapter = async (config) => {
    assert.match(config.url || '', /^JSA\?/);
    return {
      config,
      status: 200,
      statusText: 'OK',
      headers: {},
      data: {
        value: [
          {
            Plant: '1002',
            StepSeq: '4',
            JsaTemplateName: 'COLD WORK',
            Location: 'CMS PLANT',
            BasicStep: 'HOUSEKEEPING & CLOSE PERMIT',
            PotentialHazard: 'PHYSICAL HAZARD',
            RiskDetails: 'SLIP/TRIP',
            SafeguardCtrl: 'REMOVE UNWANTED OBJECTS',
            Responsibility: 'PERMIT APPROVER',
            IsActive: 'X'
          },
          {
            Plant: '1002',
            StepSeq: '1',
            JsaTemplateName: 'COLD WORK',
            Location: 'CMS PLANT',
            BasicStep: 'MATERIAL HANDLING',
            PotentialHazard: 'PHYSICAL HAZARD',
            RiskDetails: 'CUT INJURY/BLUNT INJURY',
            SafeguardCtrl: 'HELMET, COTTON GLOVES, GOGGLES, SAFETY SHOES',
            Responsibility: 'PROCESS',
            IsActive: 'X'
          },
          {
            Plant: '1002',
            StepSeq: '99',
            JsaTemplateName: 'INACTIVE TEMPLATE',
            Location: 'CMS PLANT',
            BasicStep: 'OLD STEP',
            PotentialHazard: 'NONE',
            RiskDetails: '',
            SafeguardCtrl: '',
            Responsibility: 'PROCESS',
            IsActive: ''
          }
        ]
      }
    };
  };

  try {
    const groups = await jsaApi.fetchJsaMaster({ plant: '1002', forceRefresh: true });
    assert.equal(groups.length, 1);
    assert.equal(groups[0].templateName, 'COLD WORK');
    assert.deepEqual(
      groups[0].steps.map((s) => s.stepSeq),
      ['1', '4']
    );

    // Clear memory cache and simulate network outage -> falls back to IndexedDB offlineDb
    jsaApi.clearCache();
    odataClient.instance.defaults.adapter = async () => {
      const err = new Error('Network Error');
      err.code = 'ERR_NETWORK';
      throw err;
    };

    const offlineGroups = await jsaApi.fetchJsaMaster({ plant: '1002', forceRefresh: true });
    assert.equal(offlineGroups.length, 1);
    assert.equal(offlineGroups[0].steps[0].basicStep, 'MATERIAL HANDLING');
  } finally {
    odataClient.instance.defaults.adapter = savedAdapter;
  }
});

test('jsaHazardMapper round-trips 5-column JSA steps inside SAP _HazardControl within schema limits', () => {
  const row = {
    stepSeq: '1',
    basicStep: 'MATERIAL HANDLING',
    potentialHazard: 'PHYSICAL HAZARD',
    riskDetails: 'CUT INJURY/BLUNT INJURY',
    safeguardCtrl: 'HELMET, COTTON GLOVES, GOGGLES, SAFETY SHOES',
    responsibility: 'PROCESS, PERMIT ACCEPTER',
    templateName: 'COLD WORK',
    plant: '1002',
    location: 'CMS PLANT'
  };

  const hazardRecord = jsaRowToHazardControl(row, 0, {
    riskScore: '8',
    templateName: 'COLD WORK',
    plant: '1002',
    location: 'CMS PLANT'
  });
  assert.equal(isJsaHazardRow(hazardRecord), true);
  assert.equal(hazardRecord.HazardCode, 'JSA');
  assert.equal(hazardRecord.RiskLevel, undefined);
  assert.equal(hazardRecord.Plant, '1002');
  assert.equal(hazardRecord.JsaTemplateName, 'COLD WORK');
  assert.equal(hazardRecord.Location, 'CMS PLANT');
  assert.equal(hazardRecord.BasicStep, 'MATERIAL HANDLING');
  assert.equal(hazardRecord.Responsibility, 'PROCESS, PERMIT ACCEPTER');
  assert.equal(hazardRecord.RiskDetails, 'CUT INJURY/BLUNT INJURY');
  assert.ok(hazardRecord.ResponsibleUser.length <= 12);
  assert.ok((hazardRecord.Remarks || '').length <= 255);
  assert.ok(hazardRecord.HazardDesc.length <= 255);
  assert.ok(hazardRecord.ControlDesc.length <= 255);

  const decoded = hazardControlToJsaRow(hazardRecord, 0);
  assert.equal(decoded.basicStep, 'MATERIAL HANDLING');
  assert.equal(decoded.potentialHazard, 'PHYSICAL HAZARD');
  assert.equal(decoded.riskDetails, 'CUT INJURY/BLUNT INJURY');
  assert.equal(decoded.safeguardCtrl, 'HELMET, COTTON GLOVES, GOGGLES, SAFETY SHOES');
  assert.equal(decoded.responsibility, 'PROCESS, PERMIT ACCEPTER');
  assert.equal(decoded.templateName, 'COLD WORK');
  assert.equal(decoded.plant, '1002');
  assert.equal(decoded.location, 'CMS PLANT');

  const extracted = extractPermitJsaRows({
    _HazardControl: [
      { HazardCode: 'FIRE', HazardDesc: 'Matrix hazard', ControlCode: 'FIRE01', ControlDesc: 'Extinguisher', RiskLevel: '16' },
      hazardRecord
    ]
  });
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].basicStep, 'MATERIAL HANDLING');
});

test('preparePermitCreate preserves dedicated JSA columns on _HazardControl during serialization', () => {
  const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const jsaRow = jsaRowToHazardControl(
    {
      stepSeq: '1',
      basicStep: 'ISOLATE MOTOR',
      potentialHazard: 'ELECTRICAL',
      riskDetails: 'SHOCK',
      safeguardCtrl: 'LOTO LOCK',
      responsibility: 'AREA OPERATOR',
      templateName: 'MECH PM WORK',
      plant: '1002',
      location: 'CMS PLANT'
    },
    0,
    { riskScore: '4' }
  );

  const prepared = preparePermitCreate({
    PermitType: 'COLD',
    Werks: '1002',
    Location: 'CMS PLANT',
    ExecDept: 'MAINT',
    Aufnr: '40000123',
    JobDesc: 'MOTOR PM',
    ValidFromD: futureDate,
    ValidFromT: '09:00:00',
    ValidToD: futureDate,
    ValidToT: '17:00:00',
    PersonsQty: 0,
    IsolationRequired: 'N',
    GasTestRequired: 'N',
    Status: 'CRTD',
    _HazardControl: [jsaRow]
  });

  const serializedRow = prepared._HazardControl[0];
  assert.equal(serializedRow.RiskLevel, undefined);
  assert.equal(serializedRow.Plant, '1002');
  assert.equal(serializedRow.JsaTemplateName, 'MECH PM WORK');
  assert.equal(serializedRow.Location, 'CMS PLANT');
  assert.equal(serializedRow.BasicStep, 'ISOLATE MOTOR');
  assert.equal(serializedRow.Responsibility, 'AREA OPERATOR');
  assert.equal(serializedRow.RiskDetails, 'SHOCK');
});
