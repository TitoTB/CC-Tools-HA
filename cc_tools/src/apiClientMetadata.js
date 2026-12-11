import os from 'node:os';
import crypto from 'node:crypto';

const fields = /^__cxy_(?:duid|app_id|app_ver|platform|os_ver|brand|app_ch|timezone|os_lang)_$/i;

// Client metadata is persisted only in the private remembered-account file.
// Authentication headers, cookies and request identifiers are never part of it.
export function selectApiClientMetadata(input = {}) {
  return Object.fromEntries(Object.entries(input && typeof input === 'object' ? input : {})
    .filter(([name, value]) => fields.test(name) && typeof value === 'string' && value.trim() && value.length <= 512 && !/[\r\n]/.test(value))
    .map(([name, value]) => [name.toLowerCase(), value]));
}

export function apiTimezoneOffset(timezone = 'Europe/Madrid', now = new Date()) {
  const zone = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' })
    .formatToParts(now).find(part => part.type === 'timeZoneName')?.value;
  if (zone === 'GMT') return '0';
  const match = zone?.match(/^GMT([+-])(\d{2}):(\d{2})$/);
  if (!match) throw new Error('No se pudo calcular la zona horaria del cliente API.');
  return String((match[1] === '-' ? -1 : 1) * (Number(match[2]) * 3600 + Number(match[3]) * 60));
}

export function completeApiClientMetadata(input = {}, { duid, timezone, now = new Date() } = {}) {
  const captured = selectApiClientMetadata(input);
  const metadata = {
    __cxy_app_id_: 'cxy-gen2', __cxy_app_ver_: '0.0.1', __cxy_platform_: '2',
    __cxy_duid_: duid || crypto.randomUUID(), __cxy_os_lang_: '7',
    __cxy_brand_: 'creality', __cxy_app_ch_: 'CC Tools', __cxy_os_ver_: `${os.type()} ${os.release()}`,
    ...captured
  };
  // Capture preserves the web offset. Recovery recomputes it for DST using the
  // configured IANA zone; historical private files receive a complete fallback.
  if (timezone || !/^-?\d+$/.test(metadata.__cxy_timezone_ || '')) {
    metadata.__cxy_timezone_ = apiTimezoneOffset(timezone || process.env.TZ || 'Europe/Madrid', now);
  }
  return metadata;
}
