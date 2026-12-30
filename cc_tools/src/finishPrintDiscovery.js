import { withAutomationBrowser } from './browserManager.js';
import { apiPost } from './apiSession.js';
import { resolvePrinter } from '../public/assets/printerIdentity.js';
import { summarizeApiResponse } from './apiDiagnostics.js';

export const WORKBENCH_URL = 'https://www.crealitycloud.com/en/workbench-beta/?type=1';
const DEVICE_GROUPS_PATH = '/api/rest/print/cluster/devices/getDeviceGroups';
export const LIMIT_DEVICE_LIST_PATH = '/api/rest/print/cluster/devices/getLimitDeviceList';
const GCODE_SELECT_PATH = '/api/cxy/v2/gcodev2/selectForPrinter';
const GCODE_OWNER_LIST_PATH = '/api/cxy/v2/gcode/ownerList';
const GCODE_PAGE_SIZE = 3;
const GCODE_LIBRARY_PAGE_SIZE = 12;
const MAX_GCODE_PAGES = 50;
const DEVICE_DISCOVERY_WAIT_MS = 8000;

export async function discoverPrinters() {
  const response = await apiPost(LIMIT_DEVICE_LIST_PATH, {});
  if (response.ok && Array.isArray(response.result?.limitList)) return parsePrinterResponse({ code: 0, result: response.result });
  return withAutomationBrowser({}, async (context) => {
    const page = context.pages()[0] || await context.newPage();
    const deviceListResponse = waitForEndpoint(page, LIMIT_DEVICE_LIST_PATH);
    const deviceGroupsResponse = waitForDeviceGroups(page);
    await page.goto(WORKBENCH_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    ensureWorkbenchSession(page, await collectSurfaceText(page));

    let [response, groupsResponse] = await Promise.all([
      settleWithin(deviceListResponse, DEVICE_DISCOVERY_WAIT_MS),
      settleWithin(deviceGroupsResponse, DEVICE_DISCOVERY_WAIT_MS)
    ]);
    let responsePrinters = await printersFromResponses(response, groupsResponse);
    if (!responsePrinters.length && (!response || !groupsResponse)) {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1500);
      ensureWorkbenchSession(page, await collectSurfaceText(page));
      [response, groupsResponse] = await Promise.all([
        settleWithin(deviceListResponse, DEVICE_DISCOVERY_WAIT_MS),
        settleWithin(deviceGroupsResponse, DEVICE_DISCOVERY_WAIT_MS)
      ]);
      responsePrinters = await printersFromResponses(response, groupsResponse);
    }
    if (responsePrinters.length) return responsePrinters;

    const sources = await collectTextSources(page);
    const printers = parsePrinterNames(sources.join('\n'));
    if (!printers.length) {
      if (!response && !groupsResponse) {
        throw discoveryError(
          'FINISH_PRINT_DEVICE_QUERY_NOT_OBSERVED',
          'Creality Cloud no realizó la consulta de impresoras del Banco de trabajo.'
        );
      }
      throw discoveryError('FINISH_PRINT_PRINTERS_NOT_FOUND', 'Creality Cloud no devolvió impresoras vinculadas en el Banco de trabajo.');
    }
    return printers;
  });
}

async function printersFromResponses(response, groupsResponse) {
  const [payload, groupsPayload] = await Promise.all([
    response?.json().catch(() => null),
    groupsResponse?.json().catch(() => null)
  ]);
  return mergeDiscoveredPrinters([
    ...parsePrinterResponse(payload),
    ...parsePrinterResponse(groupsPayload)
  ]);
}

export async function inspectPrinterGcodeLibrary(printer = {}, { post = apiPost } = {}) {
  const inventory = await post(LIMIT_DEVICE_LIST_PATH, {});
  if (!inventory.ok || !Array.isArray(inventory.result?.limitList)) {
    throw Object.assign(discoveryError('FINISH_PRINT_PRINTER_QUERY_UNAVAILABLE', 'No se pudo consultar la lista de impresoras. Inténtalo de nuevo.'), { technical: { stage: 'printer-inventory', api: summarizeApiResponse(inventory, LIMIT_DEVICE_LIST_PATH) } });
  }
  const devices = parsePrinterResponse({ code: 0, result: inventory.result });
  const selected = resolvePrinter(printer, devices);
  if (!selected?.deviceName) throw Object.assign(discoveryError('FINISH_PRINT_PRINTER_NOT_FOUND', 'No se encontró la impresora configurada. Actualiza las impresoras o vuelve a seleccionarla.'), { technical: { stage: 'printer-resolution', knownPrinterCount: devices.length } });
  let libraryFailure;
  const library = await apiGcodeLibrary(post, response => { libraryFailure = response; });
  if (library === null) throw Object.assign(discoveryError('FINISH_PRINT_LIBRARY_QUERY_UNAVAILABLE', 'No se pudo consultar la biblioteca G-code. Inténtalo de nuevo.'), { technical: { stage: 'gcode-library', api: summarizeApiResponse(libraryFailure, GCODE_OWNER_LIST_PATH) } });
  const files = [];
  for (const file of library) {
    const response = await post('/api/rest/print/cluster/devices/checkGcodePrintDevice', { dn: selected.deviceName, selectedGcodeId: file.id });
    const printable = response.result?.printable;
    if (!response.ok || printable === null || printable === undefined || ![0, 1].includes(Number(printable))) {
      throw Object.assign(discoveryError('FINISH_PRINT_COMPATIBILITY_UNAVAILABLE', 'No se pudo comprobar la compatibilidad de los archivos. Inténtalo de nuevo.'), { technical: { stage: 'gcode-compatibility', fileId: file.id, api: summarizeApiResponse(response, '/api/rest/print/cluster/devices/checkGcodePrintDevice') } });
    }
    if (Number(printable) === 1) files.push(file);
  }
  const state = !library.length ? 'empty-library' : !files.length ? 'no-compatible-files' : 'ready';
  return { files, printer: selected, libraryCount: library.length, compatibleCount: files.length, incompatibleCount: library.length - files.length, state,
    message: state === 'empty-library' ? 'No hay archivos G-code en tu biblioteca.'
      : state === 'no-compatible-files' ? `Se encontraron ${library.length} archivos, pero ninguno es compatible con esta impresora.` : '' };
}

export async function discoverGcodeFiles(printer = {}, { post = apiPost, detailed = false } = {}) {
  const result = await inspectPrinterGcodeLibrary(printer, { post });
  return detailed ? result : result.files;
}

export async function discoverGcodeLibrary() {
  const files = await apiGcodeLibrary();
  if (files) return files;
  return withAutomationBrowser({}, async (context) => {
    const page = context.pages()[0] || await context.newPage();
    const authenticationHeadersPromise = waitForAuthenticationHeaders(page);
    await page.goto(WORKBENCH_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    ensureWorkbenchSession(page, await collectSurfaceText(page));
    const authenticationHeaders = await authenticationHeadersPromise;
    if (!authenticationHeaders) {
      const error = discoveryError(
        'FINISH_PRINT_AUTH_REQUEST_NOT_OBSERVED',
        'Creality Cloud no realizó la consulta autenticada del Banco de trabajo.'
      );
      error.silentRetry = true;
      throw error;
    }

    const responses = [];
    for (let pageNumber = 1; pageNumber <= MAX_GCODE_PAGES; pageNumber += 1) {
      const response = await requestGcodeFiles(
        page,
        buildGcodeLibraryPayload(pageNumber),
        authenticationHeaders,
        GCODE_OWNER_LIST_PATH
      );
      responses.push(response);
      const list = Array.isArray(response?.result?.list) ? response.result.list : [];
      const count = Number(response?.result?.count);
      if (!list.length || list.length < GCODE_LIBRARY_PAGE_SIZE) break;
      if (Number.isFinite(count) && pageNumber * GCODE_LIBRARY_PAGE_SIZE >= count) break;
    }

    const files = parseGcodeRecords(responses);
    if (!files.length) {
      throw discoveryError('FINISH_PRINT_GCODES_NOT_FOUND', 'No se encontraron archivos G-code en Cargas.');
    }
    return files;
  });
}

async function apiGcodeLibrary(post = apiPost, onFailure = () => {}) {
  const payloads = [];
  for (let page = 1; page <= MAX_GCODE_PAGES; page++) {
    const response = await post(GCODE_OWNER_LIST_PATH, buildGcodeLibraryPayload(page));
    if (!response.ok || !Array.isArray(response.result?.list)) { onFailure(response); return null; }
    payloads.push({ code: 0, result: response.result });
    const count = Number(response.result.count);
    if (response.result.list.length < GCODE_LIBRARY_PAGE_SIZE || (Number.isFinite(count) && page * GCODE_LIBRARY_PAGE_SIZE >= count)) return parseGcodeRecords(payloads);
  }
  return null;
}

export function parsePrinterNames(text) {
  const lines = normalizedLines(text);
  const ignored = /^(Banco de trabajo|Workbench|Dispositivos(?:\s*\(\d+\))?|Devices(?:\s*\(\d+\))?|En línea|Online|Desconectad[ao]|Offline|Imprimiendo|Printing|Pausad[ao]|Paused|Imprimir desde archivos en la nube|Print from cloud files)$/i;
  const status = /^(En línea|Online|Desconectad[ao]|Offline|Imprimiendo|Printing|Pausad[ao]|Paused)$/i;
  const result = [];

  for (let index = 0; index < lines.length; index += 1) {
    const inline = lines[index].match(/^(.{1,80}?)\s+(En línea|Online|Desconectad[ao]|Offline|Imprimiendo|Printing|Pausad[ao]|Paused)(?:\s|$)/i);
    if (inline && !ignored.test(inline[1].trim())) {
      result.push(inline[1].trim());
      continue;
    }
    if (!status.test(lines[index])) continue;
    for (let previous = index - 1; previous >= Math.max(0, index - 4); previous -= 1) {
      const candidate = lines[previous];
      if (!candidate || ignored.test(candidate) || /\.gcode$/i.test(candidate)) continue;
      if (candidate.length > 80) continue;
      result.push(candidate);
      break;
    }
  }

  return [...new Set(result)].map((name) => ({ name }));
}

export function parsePrinterResponse(payload) {
  const devices = [];
  collectDeviceRecords(payload, devices);
  const unique = new Map();

  for (const device of devices) {
    const name = String(
      device.aliasName || device.nickName || device.deviceName || device.name || device.model || ''
    ).trim();
    if (!name) continue;
    const identity = String(device.deviceId || device.dn || device.id || name).trim();
    const model = String(device.model || device.deviceType?.name || device.deviceName || '').trim();
    if (!unique.has(identity)) {
      unique.set(identity, {
        name,
        deviceId: String(device.deviceId || device.dn || device.id || '').trim(),
        deviceName: String(device.deviceName || device.dn || '').trim(),
        telemetryId: String(device.tbId || device.telemetryId || '').trim(),
        deviceState: Number.isFinite(Number(device.deviceState)) ? Number(device.deviceState) : null,
        connectionState: printerConnectionState(device),
        idleState: Number.isFinite(Number(device.idleState)) ? Number(device.idleState) : null,
        model,
        imageUrl: printerImageUrl(device),
        printerInterName: String(device.deviceType?.internalName || model).trim(),
        deviceType: Number.isFinite(Number(device.type)) ? Number(device.type) : null
      });
    }
  }

  return [...unique.values()];
}

export function mergeDiscoveredPrinters(printers = []) {
  const merged = [];
  for (const printer of Array.isArray(printers) ? printers : []) {
    if (!printer || typeof printer !== 'object') continue;
    const deviceId = String(printer.deviceId || '').trim();
    const telemetryId = String(printer.telemetryId || '').trim();
    const name = String(printer.name || '').trim();
    const deviceName = String(printer.deviceName || '').trim();
    const index = merged.findIndex((candidate) => {
      const candidateDeviceId = String(candidate.deviceId || '').trim();
      const candidateTelemetryId = String(candidate.telemetryId || '').trim();
      if (deviceId && candidateDeviceId) return deviceId === candidateDeviceId;
      if (telemetryId && candidateTelemetryId) return telemetryId === candidateTelemetryId;
      return Boolean(name && deviceName && name === candidate.name && deviceName === candidate.deviceName);
    });
    if (index < 0) {
      merged.push({ ...printer });
      continue;
    }
    merged[index] = mergePrinterFields(merged[index], printer);
  }
  return merged;
}

function mergePrinterFields(previous, current) {
  const result = { ...previous };
  for (const [key, value] of Object.entries(current)) {
    if (value !== undefined && value !== null && value !== '') result[key] = value;
  }
  return result;
}

function printerConnectionState(device = {}) {
  const value = [
    device.connect,
    device.connectionState,
    device.connectStatus,
    device.online,
    device.isOnline
  ].find((candidate) => candidate !== undefined && candidate !== null && candidate !== '');
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (/^(?:online|connected|en línea)$/i.test(String(value || '').trim())) return 1;
  if (/^(?:offline|disconnected|desconectad[ao])$/i.test(String(value || '').trim())) return 0;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function printerImageUrl(device = {}) {
  const type = device.deviceType && typeof device.deviceType === 'object' ? device.deviceType : {};
  const candidate = [
    device.imageUrl, device.image, device.img, device.picUrl, device.pictureUrl,
    device.deviceImg, device.printerImg, device.thumbnail,
    type.imageUrl, type.image, type.img, type.picUrl, type.pictureUrl,
    type.deviceImg, type.printerImg, type.thumbnail
  ].map((value) => String(value || '').trim()).find(Boolean) || findNestedImageUrl(device);
  if (!candidate) return '';
  const normalized = candidate.startsWith('//') ? `https:${candidate}` : candidate;
  try {
    const url = new URL(normalized);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function findNestedImageUrl(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 3) return '';
  for (const [key, nested] of Object.entries(value)) {
    if (/image|img|pic|cover|thumbnail|icon|logo/i.test(key) && typeof nested === 'string' && /^(?:https?:)?\/\//i.test(nested.trim())) {
      return nested.trim();
    }
  }
  for (const nested of Object.values(value)) {
    if (!nested || typeof nested !== 'object') continue;
    const found = findNestedImageUrl(nested, depth + 1);
    if (found) return found;
  }
  return '';
}

export function parseGcodeFiles(text) {
  const matches = String(text || '').match(/[^\r\n]*?\.gcode\b/gi) || [];
  return [...new Set(matches.map((file) => file.trim()).filter(Boolean))];
}

export function parseGcodeResponse(payload) {
  return parseGcodeResponses([payload]);
}

export function parseGcodeResponses(payloads) {
  return parseGcodeRecords(payloads).map((file) => file.name);
}

export function parseGcodeRecords(payloads) {
  const unique = new Map();
  for (const payload of payloads || []) {
    const result = payload?.result || {};
    const files = [
      ...(result.strictList || []),
      ...(result.alternativeList || []),
      ...(result.list || [])
    ];
    for (const file of files) {
      const name = String(file?.name || '').trim();
      if (!name || !/\.gcode$/i.test(name)) continue;
      const identity = String(file.id || name).trim();
      if (!unique.has(identity)) {
        unique.set(identity, {
          id: identity,
          name,
          printTime: Math.max(0, Number(file?.printTime) || 0)
        });
      }
    }
  }
  return [...unique.values()];
}

export function buildGcodeQueryPayload({ printerInterName, deviceType }) {
  return {
    printerInterName: String(printerInterName || '').trim(),
    pageSize: GCODE_PAGE_SIZE,
    state: 1,
    deviceType: Number(deviceType),
    isUpload: true
  };
}

export function buildGcodeOwnerListPayload({ page, printerInterName, strictPrinterId, alternative }) {
  const payload = {
    pageSize: GCODE_PAGE_SIZE,
    page: Number(page),
    state: 1,
    isUpload: true,
    type: 1
  };
  if (alternative) {
    payload.exPrinterId = String(strictPrinterId || '').trim();
  } else {
    payload.deviceId = String(strictPrinterId || '').trim();
    payload.printerInterName = String(printerInterName || '').trim();
  }
  return payload;
}

export function buildGcodeLibraryPayload(page = 1) {
  return {
    page: Math.max(1, Number(page) || 1),
    pageSize: GCODE_LIBRARY_PAGE_SIZE
  };
}

export function forwardAuthenticationHeaders(headers = {}) {
  const blocked = new Set([
    'accept',
    'accept-encoding',
    'accept-language',
    'connection',
    'content-length',
    'content-type',
    'cookie',
    'host',
    'origin',
    'referer',
    'user-agent'
  ]);
  return Object.fromEntries(Object.entries(headers).filter(([name]) => {
    const normalized = name.toLowerCase();
    return !blocked.has(normalized) && !normalized.startsWith('sec-') && !normalized.startsWith(':');
  }));
}

async function collectTextSources(page) {
  const sources = [];
  for (const frame of page.frames()) {
    sources.push(await frame.locator('body').innerText().catch(() => ''));
    const labels = await frame.locator('[aria-label]').evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('aria-label') || '')
    ).catch(() => []);
    sources.push(...labels);
  }
  return sources;
}

async function collectSurfaceText(page) {
  return (await collectTextSources(page)).join('\n');
}

function waitForDeviceGroups(page) {
  return waitForEndpoint(page, DEVICE_GROUPS_PATH);
}

function waitForEndpoint(page, path) {
  return page.waitForResponse((response) =>
    ['GET', 'POST'].includes(response.request().method()) && response.url().includes(path),
  { timeout: 45000 }).catch(() => null);
}

function settleWithin(promise, timeoutMs) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs))
  ]);
}

export function waitForAuthenticationHeaders(page, timeoutMs = 45000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      page.off('request', listener);
      resolve(value);
    };
    const listener = (request) => {
      if (request.method() !== 'POST' || !/^https:\/\/www\.crealitycloud\.com\/api\//i.test(request.url())) return;
      request.allHeaders().then((headers) => {
        const forwarded = forwardAuthenticationHeaders(headers);
        if (!hasCrealityAuthentication(forwarded)) return;
        finish(forwarded);
      }).catch(() => {});
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    page.on('request', listener);
  });
}

export function hasCrealityAuthentication(headers = {}) {
  const normalized = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
  return Boolean(normalized.__cxy_token_ && normalized.__cxy_uid_);
}

async function requestRemainingGcodeFiles(page, initialResponse, printerInterName, authenticationHeaders) {
  const result = initialResponse?.result || {};
  const strictPrinterId = String(result.strictPrinterId || '').trim();
  if (!strictPrinterId) return [];

  const responses = [];
  if (result.moreStrict) {
    responses.push(...await requestGcodePages(page, {
      printerInterName,
      strictPrinterId,
      alternative: false,
      authenticationHeaders
    }));
  }
  if (result.moreAlternative) {
    responses.push(...await requestGcodePages(page, {
      printerInterName,
      strictPrinterId,
      alternative: true,
      authenticationHeaders
    }));
  }
  return responses;
}

async function requestGcodePages(page, options) {
  const responses = [];
  for (let pageNumber = 2; pageNumber <= MAX_GCODE_PAGES; pageNumber += 1) {
    const response = await requestGcodeFiles(
      page,
      buildGcodeOwnerListPayload({ ...options, page: pageNumber }),
      options.authenticationHeaders,
      GCODE_OWNER_LIST_PATH
    );
    responses.push(response);
    const list = Array.isArray(response?.result?.list) ? response.result.list : [];
    const rawCount = response?.result?.count;
    const count = rawCount == null ? Number.NaN : Number(rawCount);
    if (!list.length || list.length < GCODE_PAGE_SIZE) break;
    if (Number.isFinite(count) && pageNumber * GCODE_PAGE_SIZE >= count) break;
  }
  return responses;
}

async function requestGcodeFiles(page, payload, authenticationHeaders, path = GCODE_SELECT_PATH) {
  const response = await page.evaluate(async ({ path, body, authenticationHeaders: forwarded }) => {
    try {
      const result = await fetch(path, {
        method: 'POST',
        credentials: 'include',
        headers: { ...forwarded, 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
      return { status: result.status, text: await result.text() };
    } catch (error) {
      return { status: 0, error: error?.message || String(error), text: '' };
    }
  }, { path, body: payload, authenticationHeaders });

  if (!response.status) {
    throw discoveryError('FINISH_PRINT_GCODE_QUERY_FAILED', `No se pudo consultar los archivos G-code: ${response.error || 'error de red'}.`);
  }
  if (response.status < 200 || response.status >= 300) {
    throw discoveryError('FINISH_PRINT_GCODE_HTTP_ERROR', `Creality Cloud respondió con HTTP ${response.status} al consultar los G-code.`);
  }

  let parsed;
  try {
    parsed = JSON.parse(response.text || '{}');
  } catch {
    throw discoveryError('FINISH_PRINT_GCODE_INVALID_RESPONSE', 'Creality Cloud devolvió una respuesta no válida al consultar los G-code.');
  }
  if (parsed.code !== 0) {
    throw discoveryError('FINISH_PRINT_GCODE_QUERY_REJECTED', parsed.msg || 'Creality Cloud rechazó la consulta de G-code.');
  }
  return parsed;
}

function collectDeviceRecords(value, devices) {
  if (Array.isArray(value)) {
    for (const item of value) collectDeviceRecords(item, devices);
    return;
  }
  if (!value || typeof value !== 'object') return;

  if (Array.isArray(value.deviceList)) {
    for (const device of value.deviceList) {
      if (device && typeof device === 'object') devices.push(device);
    }
  }

  const looksLikeDevice = ['deviceId', 'dn', 'macAddress', 'productKey']
    .some((field) => value[field] !== undefined && value[field] !== null && value[field] !== '');
  if (looksLikeDevice) devices.push(value);

  for (const nested of Object.values(value)) {
    if (nested && typeof nested === 'object') collectDeviceRecords(nested, devices);
  }
}

function ensureWorkbenchSession(page, text) {
  if (/Iniciar sesión|Log In|Sign In/i.test(text) || /login/i.test(page.url())) {
    throw discoveryError('LOGIN_REQUIRED', 'La sesión de Creality Cloud no está iniciada.');
  }
  if (/Just a moment|Cloudflare|DataDome|verificación de seguridad/i.test(`${text}\n${page.url()}`)) {
    throw discoveryError('SECURITY_CHALLENGE', 'Creality Cloud ha mostrado una verificación de seguridad.');
  }
}

function normalizedLines(text) {
  return String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function discoveryError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}
