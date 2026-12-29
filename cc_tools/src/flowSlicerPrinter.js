import { flowError } from './flowSlicerSelection.js';

const identity = device => String(device?.deviceName || device?.dn || '').trim();
const code = device => String(device?.deviceType?.internalName || device?.printerInterName || device?.internalName || '').trim();
function failure(errorCode, message, deviceName, device, api) {
  return Object.assign(flowError(errorCode, message), { technical: JSON.stringify({ deviceName, detected: device ? { deviceName: identity(device), model: String(device.model || device.deviceType?.name || ''), printerInternalName: code(device) } : null, api: api?.diagnostic || { responseCode: api?.code ?? null, reason: api?.reason || '' } }) });
}
function session(response) {
  if (['LOGIN_REQUIRED', 'NO_SESSION'].includes(response?.reason)) throw flowError('LOGIN_REQUIRED', 'Inicia sesión en Creality Cloud para consultar tus impresoras.');
}

export async function resolveFlowPrinter(value, { post }) {
  const deviceName = String(value || '').trim();
  if (!deviceName) throw flowError('FLOWSLICER_PRINTER_REQUIRED', 'No se recibió el identificador de la impresora. Actualiza Mis impresoras y vuelve a seleccionarla.');
  let device, last, cursor = '', pages = new Set();
  for (let page = 1; page <= 100; page++) {
    last = await post('/api/rest/print/cluster/devices/getDevices', { page, pageSize: 20, ...(cursor ? { cursor } : {}) });
    session(last);
    if (!last.ok || !Array.isArray(last.result?.list)) break;
    const list = last.result.list;
    device = list.find(d => identity(d) === deviceName);
    if (device) break;
    const signature = list.map(identity).join('|');
    if (!list.length || pages.has(signature)) break;
    pages.add(signature);
    const next = last.result.nextCursor;
    if (next !== undefined && next !== null) {
      if (next === '' || String(next) === cursor) break;
      cursor = String(next);
    } else if (list.length < 20) break;
  }
  // Lists may be filtered or cursor-paginated. Verify the exact device before
  // reporting it as missing or incompatible; never infer its model from an alias.
  if (!device || !code(device)) {
    last = await post('/api/rest/print/cluster/devices/getDeviceDetail', { dn: deviceName });
    session(last);
    if (last.ok && identity(last.result) === deviceName) device = last.result;
  }
  if (!device) throw failure('FLOWSLICER_PRINTER_NOT_FOUND', 'No se pudo encontrar esta impresora en tu cuenta. Actualiza Mis impresoras; no se ha determinado que sea un modelo incompatible.', deviceName, device, last);
  if (!code(device)) throw failure('FLOWSLICER_PRINTER_MODEL_UNCONFIRMED', 'Creality no devolvió el modelo interno de esta impresora. Actualiza su estado para volver a comprobarlo.', deviceName, device, last);
  if (code(device) !== 'F001') throw failure('FLOWSLICER_PRINTER_UNSUPPORTED', `La impresora «${String(device.aliasName || device.model || device.deviceType?.name || deviceName).slice(0, 100)}» está identificada como «${code(device).slice(0, 100)}». La impresión desde perfiles admite Ender-3 V3 (F001).`, deviceName, device, last);
  return device;
}
