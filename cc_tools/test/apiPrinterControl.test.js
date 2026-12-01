import test from 'node:test';
import assert from 'node:assert/strict';
import { tryApiPrinterControl } from '../src/apiPrinterControl.js';

const parse = () => [{ name: 'Printer', deviceName: 'device', telemetryId: 'telemetry' }];
test('pausa y reanuda por API con los parámetros oficiales', async () => {
  for (const action of ['pause', 'resume']) {
    const payloads = [];
    const result = await tryApiPrinterControl('Printer', action, parse, async (endpoint, body) => {
      if (endpoint.endsWith('getLimitDeviceList')) return { ok: true, result: {} };
      if (endpoint.endsWith('getDeviceDetail')) return { ok: true, result: { iotAttr: [{ key: 'state', value: action === 'pause' ? 1 : 5 }, { key: 'active', value: true }] } };
      payloads.push(body); return { ok: true, result: { code: 0 } };
    });
    assert.equal(result.execution.channel, 'api');
    assert.deepEqual(payloads, [{ method: 'set', params: { pause: action === 'pause' ? 1 : 0 } }]);
  }
});

test('una orden de stop incierta no se repite ni devuelve permiso para respaldo', async () => {
  let mutations = 0;
  await assert.rejects(tryApiPrinterControl('Printer', 'stop', parse, async (endpoint) => {
    if (endpoint.endsWith('getLimitDeviceList')) return { ok: true, result: {} };
    if (endpoint.endsWith('getDeviceDetail')) return { ok: true, result: { givenPrintId: 'print', iotAttr: [{ key: 'state', value: 1 }] } };
    mutations++; return { ok: false, reason: 'NETWORK_ERROR' };
  }), { code: 'FINISH_PRINT_CONTROL_API_UNCONFIRMED' });
  assert.equal(mutations, 1);
});
