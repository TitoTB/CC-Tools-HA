import { appendRun } from './storage.js';

export function createPrinterStatusLogger(append = appendRun) {
  const previous = new Map();
  return async (statuses) => {
    for (const status of statuses) {
      const comparison = status.diagnostics?.printStatus;
      const key = status.deviceName || status.deviceId;
      if (!key || !comparison?.code || comparison.reportDiscrepancy === false) { if (key) previous.delete(key); continue; }
      const signature = JSON.stringify({ printId: comparison.expectedPrintId, reasons: comparison.reasons,
        recordState: comparison.record?.state, recordId: comparison.record?.printId,
        state: comparison.telemetry.state, print: comparison.telemetry.printId,
        connected: status.connected, idle: comparison.telemetry.idleState, query: comparison.queryStatus });
      if (previous.get(key) === signature) continue;
      previous.set(key, signature);
      if (previous.size > 256) previous.delete(previous.keys().next().value);
      try {
        await append({ taskId: 'finishPrintStatus', source: 'status', status: 'diagnostic',
          message: status.awaitingDeviceConfirmation
            ? `Envío aceptado para ${status.printerName}. Aún no se ha recibido confirmación de la impresora.`
            : `Estado de ${status.printerName}: ${status.stateLabel}. El registro confirmado y los datos del dispositivo requieren contraste.`,
          finishedAt: comparison.queriedAt,
          details: { execution: status.execution || { channel: 'api', label: 'API', fallbackUsed: false },
            printerName: status.printerName, deviceName: status.deviceName,
            diagnostics: [{ code: comparison.code, category: 'technical',
              message: status.awaitingDeviceConfirmation
                ? 'Creality Cloud aceptó el envío, pero la telemetría todavía no confirma el inicio de este trabajo. No se ha reenviado la impresión.'
                : 'Se ha consultado el registro exacto de la impresión. Revisa los estados y las fechas de ambas fuentes.',
              technical: comparison }] } });
      } catch (error) {
        if (previous.get(key) === signature) previous.delete(key);
        console.error('[printer-status-diagnostics]', error.message);
      }
    }
  };
}

export const logPrinterStatusDiscrepancies = createPrinterStatusLogger();
