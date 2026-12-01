import { apiPost } from './apiSession.js';

export async function tryApiPrinterControl(printerName, action, parsePrinters, post = apiPost) {
  const list = await post('/api/rest/print/cluster/devices/getLimitDeviceList', {});
  if (!list.ok) return null;
  const printer = parsePrinters({ code: 0, result: list.result }).find((item) => item.name === printerName);
  if (!printer?.deviceName || !printer.telemetryId) return null;
  const detail = await post('/api/rest/print/cluster/devices/getDeviceDetail', { dn: printer.deviceName });
  if (!detail.ok || !Array.isArray(detail.result?.iotAttr)) return null;
  const attributes = Object.fromEntries(detail.result.iotAttr.map((item) => [item.key, item.value]));
  const execution = { channel: 'api', label: 'API', fallbackUsed: false };
  const fail = (message) => Object.assign(new Error(message), { code: 'FINISH_PRINT_CONTROL_API_UNCONFIRMED', execution });
  if (Number(detail.result.deviceState) === -1 || attributes.active === false) throw fail('La impresora está desconectada.');
  const stateBefore = Number(attributes.state);
  if (![1, 5].includes(stateBefore)) throw fail('La impresora no tiene una impresión activa. Actualiza su estado.');
  const printId = String(attributes.printId || detail.result.givenPrintId || detail.result.latestPrintId || '');
  let recordCode = null;
  if (action === 'stop' && printId) {
    const record = await post('/api/cxy/v2/print/setState', { id: printId, state: 4 });
    if (!record.ok || (record.result?.code !== undefined && Number(record.result.code) !== 0)) throw fail('No se pudo confirmar la detención del registro. No se repetirá mediante el navegador.');
    recordCode = 0;
  }
  const device = await post(`/api/rest/iotrouter/rpc/twoway/${encodeURIComponent(printer.telemetryId)}`, { method: 'set', params: action === 'stop' ? { stop: 1 } : { pause: action === 'pause' ? 1 : 0 } });
  if (!device.ok || (device.result?.code !== undefined && Number(device.result.code) !== 0)) throw fail('No se pudo confirmar la orden de la impresora. No se repetirá mediante el navegador.');
  return { action, printerName: printer.name, deviceName: printer.deviceName, telemetryId: printer.telemetryId, printId, stateBefore, execution, responses: { recordCode, deviceCode: 0, deviceResultCode: device.result?.code ?? null } };
}
