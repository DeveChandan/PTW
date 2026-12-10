import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { build } from 'esbuild';

const bundled = await build({
  stdin: {
    contents: `
      export * from './src/core/offline/offlineDb';
      export * from './src/core/api/modules/permitWorkLookup.api';
      export * from './src/core/api/modules/admin.api';
      export * from './src/core/api/modules/config.api';
      export * from './src/core/api/modules/checklist.api';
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
  offlineDb,
  setOfflineStorageAdapter,
  createMemoryOfflineAdapter,
  permitWorkLookupApi,
  adminApi,
  configApi,
  checklistApi,
  odataClient
} = compiled.exports;

test('permitWorkLookupApi falls back to IndexedDB synced references on network error', async () => {
  setOfflineStorageAdapter(createMemoryOfflineAdapter());
  await offlineDb.replaceWorkReferences([
    {
      key: 'NOTIFICATION:000010002360',
      Plant: '1002',
      ReferenceSource: 'NOTIFICATION',
      WorkDate: '2026-12-08',
      syncedAt: Date.now(),
      row: {
        ReferenceId: '000010002360',
        ReferenceSource: 'NOTIFICATION',
        WorkCategory: 'Corrective',
        OrderNotifType: 'M2',
        JobDescription: 'Repair steam valve leak',
        WorkDate: '2026-12-08',
        Plant: '1002',
        EquipmentTag: '',
        FunctionalLocation: 'PL-01',
        PlannerGroup: '',
        Priority: '2',
        SystemStatus: '',
        WorkCenter: 'MECH-01',
        WorkCenterDesc: 'Mechanical',
        AreaLoc: 'Unit 1',
        LocationDesc: 'Unit 1',
        ColorNumber: 0
      }
    },
    {
      key: 'ORDER:000040009999',
      Plant: '1002',
      ReferenceSource: 'ORDER',
      WorkDate: '2026-12-08',
      syncedAt: Date.now(),
      row: {
        ReferenceId: '000040009999',
        ReferenceSource: 'ORDER',
        WorkCategory: 'Shutdown',
        OrderNotifType: 'PM03',
        JobDescription: 'Boiler overhaul',
        WorkDate: '2026-12-08',
        Plant: '1002',
        EquipmentTag: '',
        FunctionalLocation: 'PL-02',
        PlannerGroup: '',
        Priority: '1',
        SystemStatus: '',
        WorkCenter: 'UTIL-01',
        WorkCenterDesc: 'Utilities',
        AreaLoc: 'Boiler',
        LocationDesc: 'Boiler',
        ColorNumber: 0
      }
    }
  ]);

  const savedAdapter = odataClient.instance.defaults.adapter;
  odataClient.instance.defaults.adapter = async () => {
    const err = new Error('Network Error');
    err.code = 'ERR_NETWORK';
    throw err;
  };

  try {
    const notifs = await permitWorkLookupApi.search({
      category: 'Corrective',
      source: 'notification',
      allDates: true,
      orderType: ''
    });
    assert.equal(notifs.length, 1);
    assert.equal(notifs[0].ReferenceId, '000010002360');

    const shutdownOrders = await permitWorkLookupApi.search({
      category: 'Shutdown',
      source: 'shutdown',
      allDates: true,
      orderType: 'PM03'
    });
    assert.equal(shutdownOrders.length, 1);
    assert.equal(shutdownOrders[0].ReferenceId, '000040009999');
  } finally {
    odataClient.instance.defaults.adapter = savedAdapter;
  }
});

test('adminApi.getWorkCenters, configApi, and checklistApi serve cached IndexedDB data when SAP is unreachable', async () => {
  setOfflineStorageAdapter(createMemoryOfflineAdapter());
  await offlineDb.saveWorkCenters('1002', [
    { Plant: '1002', WorkCenter: 'DMEC-TF3', Description: 'Mechanical Tank Farm 3' }
  ]);
  await offlineDb.saveConfig('PPE', [
    { Config_Type: 'PPE', Config_Code: 'GLOVES', Config_Desc: 'Chemical Gloves' }
  ]);
  await offlineDb.saveChecklist('HOT', [
    {
      PermitType: 'HOT',
      QuesId: 'HOT-01',
      QuesText: 'Area cleared of flammables?',
      Mandatory: 'X'
    }
  ]);

  const savedAdapter = odataClient.instance.defaults.adapter;
  odataClient.instance.defaults.adapter = async () => {
    const err = new Error('Network Error');
    err.code = 'ERR_NETWORK';
    throw err;
  };

  try {
    const wcs = await adminApi.getWorkCenters('1002');
    assert.equal(wcs.length, 1);
    assert.equal(wcs[0].WorkCenter, 'DMEC-TF3');

    const ppe = await configApi.fetchPpeConfig();
    assert.ok(ppe.some((r) => r.Config_Code === 'GLOVES'));

    const hotChecklist = await checklistApi.fetchChecklist('HOT');
    assert.equal(hotChecklist[0].QuesId, 'HOT-01');
  } finally {
    odataClient.instance.defaults.adapter = savedAdapter;
  }
});
