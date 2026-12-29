import { executeVirtualPrint } from './finishPrintExecution.js';
import { startFlowPrint } from './flowSlicerApi.js';
import { normalizeFlowProfiles, normalizeFlowSelection, flowError } from './flowSlicerSelection.js';
import { readConfig } from './storage.js';
import { startMakePrint } from './makePrintTask.js';
import { personalFavoritePrints, validateFavoritePrint } from './favoritePrintCatalog.js';
import {
  incrementPrintUsage,
  normalizeGcodeRecords,
  selectNextPrintFile
} from './finishPrintSelection.js';

export async function startVirtualPrint(taskConfig = {}, options = {}) {
  options.assertActive?.();
  if (taskConfig.scheduleType === 'make' || taskConfig.printMode === 'favorites') return startMakePrint(taskConfig, options);
  if (taskConfig.printSource === 'favorites') {
    if (taskConfig.pendingVerification?.printId) throw flowError('FINISH_PRINT_VERIFICATION_PENDING', 'Hay una impresión pendiente de finalizar y verificar.');
    const config = await readConfig();
    let rows = personalFavoritePrints(config, taskConfig.printerDeviceName);
    const selected = new Set((taskConfig.flowProfiles || []).map(p => `${p.profileId}:${p.plateIndex}`));
    rows = rows.filter(row => selected.has(`${row.profileId}:${row.plateIndex}`)).map(row => ({ ...row, quantity: taskConfig.flowProfiles.find(p => p.profileId === row.profileId && p.plateIndex === row.plateIndex)?.quantity || row.quantity || 1 }));
    const bag = rows.flatMap(p => Array(taskConfig.printMode === 'quantities' ? p.quantity || 1 : 1).fill(p));
    const cursor = Math.max(0, Number(taskConfig.flowCursor) || 0);
    const row = bag[taskConfig.printMode === 'random' ? Math.floor(Math.random() * bag.length) : cursor % bag.length];
    if (!row) throw flowError('FAVORITE_PRINT_NO_DESIGNS', 'Selecciona diseños compatibles con el corazón amarillo de Mis impresoras.');
    const canonical = await validateFavoritePrint(row, taskConfig.printerDeviceName, { config });
    options.assertActive?.();
    return startVirtualPrint({ ...taskConfig, printSource: 'flowslicer', printMode: 'ordered', flowProfiles: [{ ...canonical, rating: 5 }] }, options);
  }
  if (taskConfig.printSource === 'flowslicer') {
    if (taskConfig.pendingVerification?.printId) throw flowError('FINISH_PRINT_VERIFICATION_PENDING', 'Hay una impresión pendiente de finalizar y verificar.');
    const profiles = normalizeFlowProfiles(taskConfig.flowProfiles);
    if (!profiles.length) throw flowError('FLOWSLICER_PROFILE_REQUIRED', 'Añade un perfil FlowSlicer con una bandeja para imprimir.');
    const cursor = Math.max(0, Number(taskConfig.flowCursor) || 0);
    const bag = profiles.flatMap(p => Array(taskConfig.printMode === 'quantities' ? p.quantity : 1).fill(p));
    const selected = bag[taskConfig.printMode === 'random' ? Math.floor(Math.random() * bag.length) : cursor % bag.length];
    const execution = await startFlowPrint(selected, taskConfig.printerDeviceName, { assertActive: options.assertActive,
      tracking: { source: options.executionSource || 'manual', printerProfileId: taskConfig.activePrinterProfileId || '', printerName: taskConfig.printerName,
        manualSelection: taskConfig.manualSelection === true, timezone: taskConfig.timezone } });
    return { success: true, message: execution.submissionPending
      ? `Envío FlowSlicer aceptado: ${execution.file.name}. Confirmación pendiente; se recuperará automáticamente sin repetir la impresión.`
      : execution.recoveredSubmission ? `Seguimiento FlowSlicer recuperado: ${execution.file.name}. No se envió otra impresión.` : `Envío FlowSlicer aceptado: ${execution.file.name}. Esperando confirmación de la impresora.`, details: { ...execution, printerProfileId: taskConfig.activePrinterProfileId || '', printerName: taskConfig.printerName, deviceName: taskConfig.printerDeviceName, manualSelection: taskConfig.manualSelection === true, flowCursor: execution.recoveredSubmission ? cursor : cursor + 1 } };
  }
  const selection = selectNextPrintFile(taskConfig);
  const file = normalizeGcodeRecords(taskConfig.cloudFileRecords)
    .find((record) => record.name === selection.file);

  if (taskConfig.pendingVerification?.printId) {
    const error = printTaskError(
      'FINISH_PRINT_VERIFICATION_PENDING',
      'Hay una impresión pendiente de finalizar y verificar.',
      file
    );
    error.technical = JSON.stringify({
      printId: taskConfig.pendingVerification.printId,
      printerProfileId: taskConfig.pendingVerification.printerProfileId || '',
      printerName: taskConfig.pendingVerification.printerName || '',
      startedAt: taskConfig.pendingVerification.startedAt || '',
      lastCheckedAt: taskConfig.pendingVerification.lastCheckedAt || '',
      nextCheckAt: taskConfig.pendingVerification.nextCheckAt || '',
      verificationError: taskConfig.pendingVerification.verificationError || '',
      printRecord: taskConfig.pendingVerification.printRecord || null
    });
    throw error;
  }
  if (!selection.file) {
    throw printTaskError(
      'FINISH_PRINT_FILE_REQUIRED',
      'Selecciona y guarda al menos un archivo G-code.'
    );
  }
  if (!file) {
    throw printTaskError(
      'FINISH_PRINT_GCODE_ID_REQUIRED',
      'Actualiza los archivos G-code y vuelve a guardar la selección.'
    );
  }

  try {
    const execution = await executeVirtualPrint({
      printerName: taskConfig.printerName,
      deviceId: taskConfig.printerDeviceId,
      deviceName: taskConfig.printerDeviceName,
      printerInterName: taskConfig.printerInterName,
      deviceType: taskConfig.printerDeviceType,
      file,
      timezone: taskConfig.timezone || 'Europe/Madrid'
    });
    return {
      success: true,
      message: execution.recoveredSubmission
        ? `Seguimiento de impresión recuperado por API: ${execution.file?.name || file.name}. No se envió otra impresión.`
        : `Envío de impresión aceptado: ${file.name}. Esperando confirmación de la impresora.`,
      details: {
        ...execution,
        printerProfileId: taskConfig.activePrinterProfileId || '',
        printerName: taskConfig.printerName || taskConfig.printerDeviceName || '',
        deviceName: taskConfig.printerDeviceName || '',
        ...(taskConfig.manualSelection === true ? { manualSelection: true } : {}),
        selection: {
          shuffleBag: selection.shuffleBag,
          shuffleBagCursor: selection.shuffleBagCursor
        }
      }
    };
  } catch (error) {
    error.finishPrintFile = file;
    throw error;
  }
}

export function manualVirtualPrintConfig(taskConfig = {}, selection = {}) {
  const printer = selection.printer && typeof selection.printer === 'object' ? selection.printer : {};
  const flow = selection.flowSlicer ? normalizeFlowSelection(selection.flowSlicer) : null;
  const [file] = normalizeGcodeRecords([selection.file]);
  const printerName = String(printer.name || '').trim();
  const printerDeviceName = String(printer.deviceName || printerName).trim();
  if (!printerName || !printerDeviceName) {
    throw printTaskError('FINISH_PRINT_PRINTER_REQUIRED', 'Selecciona una impresora.');
  }
  if (!file && !flow) {
    throw printTaskError('FINISH_PRINT_FILE_REQUIRED', 'Selecciona un archivo G-code.');
  }
  return {
    ...taskConfig,
    scheduleType: 'print',
    activePrinterProfileId: '',
    printerName,
    printerDeviceId: String(printer.deviceId || '').trim(),
    printerDeviceName,
    printerTelemetryId: String(printer.telemetryId || '').trim(),
    printerInterName: String(printer.printerInterName || '').trim(),
    printerDeviceType: printer.deviceType ?? null,
    printSource: flow ? 'flowslicer' : 'gcode',
    flowProfiles: flow ? [flow] : [],
    cloudFiles: file ? [file.name] : [],
    cloudFileRecords: file ? [file] : [],
    printMode: 'ordered',
    shuffleBag: [],
    shuffleBagCursor: 0,
    manualSelection: true
  };
}

export function applyStartedVirtualPrint(finishPrint, result, source = 'manual', startedAt = new Date()) {
  const details = result?.details || {};
  if (!details.recoveredSubmission && !details.manualSelection) {
    if (Array.isArray(details.makeAuthorQueue)) finishPrint.makeAuthorQueue = details.makeAuthorQueue;
    if (details.makeNextDuration) finishPrint.makeNextDuration = details.makeNextDuration;
  }
  const file = details.file || {};
  if (details.flowCursor !== undefined && !details.manualSelection) finishPrint.flowCursor = details.flowCursor;
  if (details.lastFavoriteAuthorId && !details.recoveredSubmission && !details.manualSelection) finishPrint.lastFavoriteAuthorId = details.lastFavoriteAuthorId;
  finishPrint.shuffleBag = details.selection?.shuffleBag || finishPrint.shuffleBag || [];
  finishPrint.shuffleBagCursor = Math.max(0, Number(details.selection?.shuffleBagCursor) || 0);
  if (!details.trackingRecovered) incrementPrintUsage(finishPrint, file);
  finishPrint.pendingVerification = {
    printId: details.printId,
    taskId: details.taskId,
    ...(details.submissionPending ? { submissionPending: true } : {}),
    ...(details.deviceName || finishPrint.printerDeviceName
      ? { deviceName: details.deviceName || finishPrint.printerDeviceName } : {}),
    file,
    ...(details.flowSlicer ? { flowSlicer: details.flowSlicer } : {}),
    source,
    ...(details.printerProfileId || finishPrint.activePrinterProfileId
      ? { printerProfileId: details.printerProfileId || finishPrint.activePrinterProfileId }
      : {}),
    ...(details.printerName || finishPrint.printerName
      ? { printerName: details.printerName || finishPrint.printerName }
      : {}),
    ...(details.manualSelection === true ? { manualSelection: true } : {}),
    timezone: finishPrint.timezone || 'Europe/Madrid',
    rewardBefore: details.rewardVerification?.before || null,
    startedAt: details.submissionStartedAt || startedAt.toISOString(),
    nextCheckAt: new Date(startedAt.getTime() + (details.submissionPending ? 30000 : 5 * 60 * 1000)).toISOString(),
    lastCheckedAt: '',
    verificationAttempts: 0
  };
  return finishPrint;
}

function printTaskError(code, message, file = null) {
  return Object.assign(new Error(message), { code, finishPrintFile: file });
}
