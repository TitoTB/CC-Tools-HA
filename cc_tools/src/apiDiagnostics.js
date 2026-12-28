function endpointPath(value) {
  try { return new URL(String(value || ''), 'https://api.crealitycloud.com').pathname.slice(0, 240); }
  catch { return ''; }
}

function secretsFrom(value, result = [], depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return result;
  for (const [key, item] of Object.entries(value)) {
    if (/token|secret|password|authorization|cookie|session|duid|^(?:content|text|imageUrl)$/i.test(key) && typeof item === 'string' && item) result.push(item);
    else if (item && typeof item === 'object') secretsFrom(item, result, depth + 1);
  }
  return result;
}

function cleanMessage(value, privateValues = []) {
  if (typeof value !== 'string') return '';
  let text = value;
  const forms = privateValues.flatMap(secret => [secret, JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret)]);
  for (const secret of [...new Set(forms)].sort((a, b) => b.length - a.length)) text = text.replaceAll(secret, '[redacted]');
  return text.replace(/("(?:token|accessToken|refreshToken|password|secret|authorization|cookie|content|text|imageUrl)"\s*:\s*)"(?:\\.|[^"\\])*"/gi, '$1"[redacted]"')
    .replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer [redacted]')
    .replace(/((?:__cxy_(?:token|session|duid)_|access[_-]?token|refresh[_-]?token|password|secret|authorization|cookie|token)["']?\s*[:=]\s*["']?)[^\s,;"'&}]+/gi, '$1[redacted]')
    .replace(/[\r\n\t]+/g, ' ').slice(0, 600);
}

function scalarCode(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value
    : typeof value === 'string' ? value.replace(/[^\w.-]/g, '').slice(0, 60) : null;
}

export function buildApiDiagnostic({ endpoint, method = 'POST', httpStatus = null, payload = null, reason = '', errorType = '' }, privateContext = {}) {
  const privateValues = secretsFrom(privateContext);
  const requestId = cleanMessage(payload?.reqId || payload?.requestId || '', privateValues);
  return {
    endpoint: endpointPath(endpoint), method: method === 'GET' ? 'GET' : 'POST',
    serviceHost: ['www.crealitycloud.com', 'share.crealitycloud.com'].includes(new URL(endpoint, 'https://api.crealitycloud.com').hostname)
      ? new URL(endpoint, 'https://api.crealitycloud.com').hostname : 'api.crealitycloud.com',
    httpStatus: Number.isFinite(httpStatus) ? httpStatus : null,
    responseCode: scalarCode(payload?.code), reason: String(reason).replace(/[^A-Z_]/g, '').slice(0, 80),
    serverMessage: cleanMessage(payload?.msg || payload?.message || '', privateValues),
    requestId: /^[\w.:-]{1,128}$/.test(requestId) ? requestId : '',
    ...(errorType ? { errorType } : {})
  };
}

// Select fields explicitly: never serialize an API result, request body or headers into logs.
export function summarizeApiResponse(response, endpoint = '', method = 'POST') {
  const source = response?.diagnostic;
  return {
    endpoint: endpointPath(source?.endpoint || endpoint), method: source?.method || method,
    ...(source?.serviceHost ? { serviceHost: source.serviceHost } : {}),
    httpStatus: source?.httpStatus ?? response?.httpStatus ?? null,
    responseCode: scalarCode(source?.responseCode ?? response?.code),
    reason: source?.reason || response?.reason || '',
    serverMessage: cleanMessage(source?.serverMessage || response?.message || ''),
    requestId: source?.requestId || '',
    ...(source?.errorType ? { errorType: source.errorType } : {})
  };
}

export function diagnosticDesign(design) {
  if (!design) return null;
  let url = '';
  try {
    const parsed = new URL(design.url);
    if (['http:', 'https:'].includes(parsed.protocol)) url = `${parsed.origin}${parsed.pathname}`;
  } catch { /* No usable model URL. */ }
  return { id: String(design.id || '').slice(0, 160), title: String(design.title || '').slice(0, 240),
    url, modelGroupId: String(design.modelGroupId || '').slice(0, 160) };
}
