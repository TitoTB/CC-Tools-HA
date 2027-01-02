const text = value => String(value || '').trim();
export function rebindPrinterProfile(profile, target, inventory, profiles = [], pending = null) {
  const printer = resolvePrinter(target, inventory);
  if (!printer) throw new Error('Selecciona una impresora actual para revincular la programación.');
  if (pending && (!pending.printerProfileId || pending.printerProfileId === profile.id))
    throw new Error('No puedes cambiar la impresora mientras haya una impresión pendiente de verificar.');
  if (profiles.some(item => item.id !== profile.id && (item.scheduleType || 'print') === (profile.scheduleType || 'print') && resolvePrinter(item, [printer])))
    throw new Error('Cada impresora puede tener una programación normal y una Make.');
  return { ...profile, printerName: printer.name, printerDeviceName: printer.deviceName,
    printerDeviceId: printer.deviceId, printerTelemetryId: printer.telemetryId,
    printerInterName: printer.printerInterName, printerDeviceType: printer.deviceType, printerImageUrl: printer.imageUrl,
    cloudFiles: [], cloudFileRecords: [], availableFiles: [], flowProfiles: [],
    discoveryUpdatedAt: '', libraryMessage: '', flowCursor: 0, makeAuthorQueue: [], makeNextDuration: 'short',
    shuffleBag: [], shuffleBagCursor: 0, printPlan: [], printPlanCursor: 0, nextRunAt: null };
}
export function printerReference(value = {}) {
  return { name: text(value.name || value.printerName), deviceName: text(value.deviceName || value.printerDeviceName),
    deviceId: text(value.deviceId || value.printerDeviceId), telemetryId: text(value.telemetryId || value.printerTelemetryId),
    printerInterName: text(value.printerInterName), deviceType: value.deviceType ?? value.printerDeviceType ?? null,
    imageUrl: text(value.imageUrl || value.printerImageUrl) };
}
export function printerKey(value) {
  const p = printerReference(value);
  return p.deviceId ? `id:${p.deviceId}` : p.deviceName ? `dn:${p.deviceName}` : `name:${p.name}`;
}
export function resolvePrinter(reference, inventory = []) {
  const p = printerReference(reference), items = inventory.map(printerReference);
  for (const key of ['deviceId', 'deviceName', 'telemetryId']) {
    if (!p[key]) continue;
    const matches = items.filter(item => item[key] && item[key] === p[key]);
    if (matches.length > 1) return null;
    if (matches.length === 1) {
      const match = matches[0];
      // Conflicting stable identifiers must never select a different device.
      if (['deviceName','deviceId'].some(field => p[field] && match[field] && p[field] !== match[field])) return null;
      return match;
    }
  }
  if (p.deviceName || p.deviceId || p.telemetryId || !p.name) return null;
  const matches = items.filter(item => item.name === p.name);
  return matches.length === 1 ? matches[0] : null;
}
export function syncPrinterProfile(profile, inventory) {
  const printer = resolvePrinter(profile, inventory);
  if (!printer) return profile;
  const result = { ...profile, printerName: printer.name || profile.printerName };
  for (const [source, target] of [['deviceName','printerDeviceName'],['deviceId','printerDeviceId'],['telemetryId','printerTelemetryId'],['imageUrl','printerImageUrl'],['printerInterName','printerInterName'],['deviceType','printerDeviceType']]) {
    if (printer[source] !== '' && printer[source] !== null && printer[source] !== undefined) result[target] = printer[source];
  }
  return result;
}
export function mergePrinterInventory(values = []) {
  const result = [];
  for (const value of values) {
    const p = printerReference(value);
    if (!p.name && !p.deviceName) continue;
    const existing = resolvePrinter(p, result);
    if (!existing) result.push(p);
    else {
      const index = result.findIndex(item => printerKey(item) === printerKey(existing));
      result[index] = { ...result[index], ...Object.fromEntries(Object.entries(p).filter(([,v]) => v !== '' && v !== null)) };
    }
  }
  return result;
}
