import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { build } from 'esbuild';

const bundled = await build({
  stdin: {
    contents: `
      export * from './src/core/offline/offlineDb';
      export * from './src/core/offline/offlineOutboxService';
      export * from './src/core/offline/offlineSyncEngine';
      export { odataClient } from './src/core/api/odataClient';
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
  setOfflineStorageAdapter,
  createMemoryOfflineAdapter,
  offlineOutboxService,
  syncQueuedPermits,
  recoverInterruptedSyncingItems,
  odataClient
} = compiled.exports;

function createValidPayload(overrides = {}) {
  const futureDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  return {
    Permit_No: '',
    Aufnr: 'BLANK PERMIT',
    Qmnum: '',
    Auart: '',
    Ktext: '',
    Qmtxt: '',
    PersonResp: 'TESTUSER',
    PlannerGroup: '',
    PmBasicStartD: '',
    PmBasicFinishD: '',
    PmFinalDueD: '',
    Revision: '',
    Priority: '2',
    Assembly: '',
    Equnr: '',
    Tplnr: '',
    Werks: '1002',
    Arbpl: 'MECH-01',
    WorkCenterDesc: 'Mechanical',
    AreaLoc: 'Pump House 2',
    JobDesc: 'Offline pump repair',
    PermitType: 'COLD',
    ExecAgency: 'EMP',
    ExecDept: 'MECH',
    SupvName: 'Ramesh',
    SupvPhone: '9876543210',
    SafetyOfficer: 'Suresh',
    Shift: 'G',
    PersonsQty: 1,
    ValidFromD: futureDate,
    ValidFromT: '09:00:00',
    ValidToD: futureDate,
    ValidToT: '17:00:00',
    GasTestFreqHr: '2',
    CreatorComment: 'Test',
    GasTestRequired: 'N',
    IsolationRequired: ' ',
    IsolationRefType: '',
    IsolationNo: '',
    Status: 'APPR',
    IsBlank: 'X',
    IsTemplate: ' ',
    _WorkType: [{ SeqNo: '1', WorkType: 'COLD' }],
    _Worker: [{ ItemNo: '1', WorkerTypeCode: 'EMP', WorkerName: 'Worker 1', ContractorName: '', MobileNo: '9876543210' }],
    _PPE: [{ PpeCode: 'HELMET', PpeDesc: 'Safety Helmet', IsSelected: 'X' }],
    _HazardControl: [],
    _Safety: [],
    _CHK: [],
    _NATW: [],
    _Equipment: [],
    _Isolation: [],
    ...overrides
  };
}

test('syncQueuedPermits replays queued permits, marks SAP Permit_No, and preserves failed items cleanly', async () => {
  setOfflineStorageAdapter(createMemoryOfflineAdapter());
  await offlineOutboxService.queuePermit({
    userId: 'U1',
    payload: createValidPayload({ JobDesc: 'Permit One' }),
    prepareOptions: { allowBlankReference: true }
  });
  await offlineOutboxService.queuePermit({
    userId: 'U1',
    payload: createValidPayload({ JobDesc: 'Permit Two Fails Validation' }),
    prepareOptions: { allowBlankReference: true }
  });

  const savedAdapter = odataClient.instance.defaults.adapter;
  let createCalls = 0;
  odataClient.instance.defaults.adapter = async (config) => {
    const method = (config.method || 'get').toUpperCase();
    const url = config.url || '';
    if (method === 'GET' && config.headers?.['X-CSRF-Token'] === 'Fetch') {
      return { config, status: 200, statusText: 'OK', headers: { 'x-csrf-token': 'token-123' }, data: { value: [] } };
    }
    if (method === 'GET' && url.includes('PermitInfo')) {
      return { config, status: 200, statusText: 'OK', headers: {}, data: { value: [] } };
    }
    if (method === 'POST' && url.includes('PermitInfo')) {
      createCalls += 1;
      if (createCalls === 1) {
        return {
          config,
          status: 201,
          statusText: 'Created',
          headers: {},
          data: { Permit_No: 'PTW0000999', Status: 'APPR' }
        };
      }
      const err = new Error('Plant code invalid');
      err.response = { status: 400, data: { error: { message: 'Plant code invalid' } } };
      throw err;
    }
    return { config, status: 200, statusText: 'OK', headers: {}, data: { value: [] } };
  };

  try {
    const res = await syncQueuedPermits();
    assert.equal(res.synced.length, 1);
    assert.equal(res.synced[0].sapPermitNo, 'PTW0000999');
    assert.equal(res.failed.length, 1);
    assert.equal(res.failed[0].localId, 'OFFLINE-002');
    assert.match(res.failed[0].lastError || '', /Plant code invalid/);
  } finally {
    odataClient.instance.defaults.adapter = savedAdapter;
  }
});

test('syncQueuedPermits stops with authRequired on 401 and reverts remaining items to QUEUED', async () => {
  setOfflineStorageAdapter(createMemoryOfflineAdapter());
  await offlineOutboxService.queuePermit({
    userId: 'U1',
    payload: createValidPayload({ JobDesc: 'Needs Auth' }),
    prepareOptions: { allowBlankReference: true }
  });

  const savedAdapter = odataClient.instance.defaults.adapter;
  let authCallbackFired = false;
  odataClient.instance.defaults.adapter = async (config) => {
    const err = new Error('Unauthorized');
    err.response = { status: 401 };
    throw err;
  };

  try {
    const res = await syncQueuedPermits({
      callbacks: {
        onAuthRequired: () => {
          authCallbackFired = true;
        }
      }
    });
    assert.equal(res.authRequired, true);
    assert.equal(authCallbackFired, true);
    const stored = await offlineOutboxService.getByLocalId('OFFLINE-001');
    assert.equal(stored?.status, 'QUEUED');
  } finally {
    odataClient.instance.defaults.adapter = savedAdapter;
  }
});

test('syncQueuedPermits blocks sync when linked isolation is already normalized/closed', async () => {
  setOfflineStorageAdapter(createMemoryOfflineAdapter());
  await offlineOutboxService.queuePermit({
    userId: 'U1',
    payload: createValidPayload({
      IsolationRequired: 'X',
      IsolationRefType: 'HEADER',
      IsolationNo: 'ISO-900'
    }),
    prepareOptions: { allowBlankReference: true }
  });

  const savedAdapter = odataClient.instance.defaults.adapter;
  odataClient.instance.defaults.adapter = async (config) => {
    const url = config.url || '';
    if (url.includes('Isolation')) {
      return {
        config,
        status: 200,
        statusText: 'OK',
        headers: {},
        data: { value: [{ IsolationNo: 'ISO-900', Status: 'NORM' }] }
      };
    }
    return { config, status: 200, statusText: 'OK', headers: {}, data: { value: [] } };
  };

  try {
    const res = await syncQueuedPermits();
    assert.equal(res.synced.length, 0);
    assert.equal(res.failed.length, 1);
    assert.match(res.failed[0].lastError || '', /ISO-900.*NORM/);
  } finally {
    odataClient.instance.defaults.adapter = savedAdapter;
  }
});

test('recoverInterruptedSyncingItems resets interrupted SYNCING items back to QUEUED', async () => {
  setOfflineStorageAdapter(createMemoryOfflineAdapter());
  const queued = await offlineOutboxService.queuePermit({
    userId: 'U1',
    payload: createValidPayload({ JobDesc: 'Interrupted upload' }),
    prepareOptions: { allowBlankReference: true }
  });
  await offlineOutboxService.updateStatus(queued.localId, 'SYNCING');

  const recoveredCount = await recoverInterruptedSyncingItems();
  assert.equal(recoveredCount, 1);

  const restored = await offlineOutboxService.getByLocalId(queued.localId);
  assert.equal(restored?.status, 'QUEUED');
});
