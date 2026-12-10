import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { build } from 'esbuild';

const bundled = await build({
  stdin: {
    contents: `
      export * from './src/core/offline/offlineDb';
      export * from './src/core/offline/offlineOutboxService';
      export * from './src/core/offline/offlineNetwork';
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
  offlineDb,
  setOfflineStorageAdapter,
  createMemoryOfflineAdapter,
  OFFLINE_SESSION_TTL_MS,
  offlineOutboxService,
  isNetworkUnreachableError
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
    JobDesc: 'Repair centrifugal pump seal',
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
    CreatorComment: 'Offline shift test',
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

test('offlineDb saves and expires shift-scoped session by TTL', async () => {
  setOfflineStorageAdapter(createMemoryOfflineAdapter());
  const now = 1_700_000_000_000;
  await offlineDb.saveSession({
    client: '200',
    user: { id: 'U1', unlockedModules: ['permit-create'] },
    roleScopes: [],
    savedAt: now,
    expiresAt: now + OFFLINE_SESSION_TTL_MS
  });

  const valid = await offlineDb.getValidSession('200', now + 1000);
  assert.equal(valid?.user.id, 'U1');

  const expired = await offlineDb.getValidSession('200', now + OFFLINE_SESSION_TTL_MS + 1);
  assert.equal(expired, null);
});

test('offlineOutboxService queues multiple permits sequentially, updates existing draft, and keeps attachments across clears', async () => {
  setOfflineStorageAdapter(createMemoryOfflineAdapter());
  const fakeFile = new Blob(['test-pdf-bytes'], { type: 'application/pdf' });
  fakeFile.name = 'drawing.pdf';

  const first = await offlineOutboxService.queuePermit({
    userId: 'U1',
    payload: createValidPayload({ JobDesc: 'Job One' }),
    prepareOptions: { allowBlankReference: true },
    attachments: [fakeFile]
  });
  assert.equal(first.localId, 'OFFLINE-001');
  assert.equal(first.attachmentCount, 1);

  const second = await offlineOutboxService.queuePermit({
    userId: 'U1',
    payload: createValidPayload({ Aufnr: '000040001234', IsBlank: ' ' }),
    prepareOptions: { allowBlankReference: false }
  });
  assert.equal(second.localId, 'OFFLINE-002');
  assert.equal(second.referenceKey, 'ORDER:000040001234');

  // Re-editing OFFLINE-001 preserves same localId
  const updated = await offlineOutboxService.queuePermit({
    userId: 'U1',
    payload: createValidPayload({ JobDesc: 'Job One Updated' }),
    prepareOptions: { allowBlankReference: true },
    attachments: [fakeFile],
    existingLocalId: 'OFFLINE-001'
  });
  assert.equal(updated.localId, 'OFFLINE-001');

  const reloadedFiles = await offlineOutboxService.getAttachments('OFFLINE-001');
  assert.equal(reloadedFiles.length, 1);

  // clearReadCachesAndSession clears read caches & session, preserving outbox!
  await offlineDb.saveWorkCenters('1002', [{ Plant: '1002', WorkCenter: 'MECH-01', Description: 'Mech' }]);
  await offlineDb.clearReadCachesAndSession();
  assert.equal(await offlineDb.getWorkCenters('1002'), null);
  assert.equal((await offlineOutboxService.listAll()).length, 2);
});

test('isNetworkUnreachableError distinguishes 401/400 business errors from unreachable failures', () => {
  assert.equal(isNetworkUnreachableError(new TypeError('Failed to fetch')), true);
  assert.equal(isNetworkUnreachableError({ code: 'ERR_NETWORK', message: 'Network Error' }), true);
  assert.equal(isNetworkUnreachableError({ response: { status: 503 }, message: 'SAP_GATEWAY_OFFLINE' }), true);
  assert.equal(isNetworkUnreachableError({ response: { status: 401 }, message: 'Unauthorized' }), false);
  assert.equal(isNetworkUnreachableError({ response: { status: 400 }, message: 'Invalid field' }), false);
});
