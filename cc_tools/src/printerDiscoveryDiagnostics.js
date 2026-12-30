import { appendRun } from './storage.js';
import { diagnoseTaskError } from './crealityDiagnostics.js';
export async function recordPrinterDiscoveryError(error, { append = appendRun } = {}) {
  const diagnostic = await diagnoseTaskError(error, null, null, { code: error.code || 'FINISH_PRINT_DISCOVERY_FAILED',
    category: 'technical', message: error.message || 'No se pudo consultar el catálogo de impresión.' });
  // These discovery errors contain only explicitly selected API diagnostic fields.
  if (error.technical && typeof error.technical === 'object') diagnostic.technical = error.technical;
  await append({ taskId: 'finishPrintDiscovery', source: 'manual', status: 'error', finishedAt: new Date().toISOString(),
    message: diagnostic.message, screenshots: [], details: { actionExecuted: false,
      execution: { channel: 'api', label: 'API', fallbackUsed: false }, diagnostics: [diagnostic] } });
  return diagnostic;
}
