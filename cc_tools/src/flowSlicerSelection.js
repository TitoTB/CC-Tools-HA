export const flowExecution = { channel: 'api', label: 'API · FlowSlicer', fallbackUsed: false };
export function flowError(code, message) { return Object.assign(new Error(message), { code, execution: flowExecution }); }

export function normalizeFlowSelection(value = {}) {
  let id = String(value.profileId || '').trim(), url = String(value.url || '').trim();
  if (url) {
    let parsed; try { parsed = new URL(url); } catch { throw flowError('FLOWSLICER_URL_INVALID', 'Introduce el enlace del diseño con su profileId.'); }
    if (parsed.protocol !== 'https:' || !['www.crealitycloud.com', 'crealitycloud.com'].includes(parsed.hostname) || parsed.username || parsed.password || !/\/model-detail\//.test(parsed.pathname)) throw flowError('FLOWSLICER_URL_INVALID', 'El enlace debe pertenecer a un diseño de Creality Cloud.');
    id = parsed.searchParams.get('profileId') || id;
    parsed.hash = ''; parsed.search = ''; parsed.searchParams.set('profileId', id); url = parsed.href;
  }
  if (!/^[a-f0-9]{24}$/i.test(id)) throw flowError('FLOWSLICER_PROFILE_REQUIRED', 'El enlace debe incluir el profileId de la configuración de impresión.');
  const plateIndex = Number(value.plateIndex || 1), layerHeight = Number(value.layerHeight ?? 0.16), rating = Number(value.rating || 0);
  if (!Number.isInteger(plateIndex) || plateIndex < 1 || plateIndex > 100) throw flowError('FLOWSLICER_PLATE_INVALID', 'Selecciona una bandeja válida.');
  if (!Number.isFinite(layerHeight) || layerHeight < 0.08 || layerHeight > 0.32) throw flowError('FLOWSLICER_LAYER_INVALID', 'La altura de capa debe estar entre 0,08 y 0,32 mm.');
  if (!Number.isInteger(rating) || rating < 0 || rating > 5) throw flowError('FLOWSLICER_RATING_INVALID', 'Selecciona una valoración de 1 a 5 o desactívala.');
  const color = /^#[a-f0-9]{6}$/i.test(value.color || '') ? value.color.toUpperCase() : '#FFFFFF';
  return { profileId: id.toLowerCase(), url, plateIndex, layerHeight, color, material: 'Hyper PLA', singleMaterial: true,
    rating, title: String(value.title || '').slice(0, 180), printTime: Math.max(0, Number(value.printTime) || 0), quantity: Math.min(99, Math.max(1, Math.round(Number(value.quantity) || 1))),
    ...(value.authorUserId ? { authorUserId: String(value.authorUserId), author: String(value.author || '').slice(0, 120), modelGroupId: String(value.modelGroupId || '') } : {}),
    ...(value.minimumPrintTime === 1200 ? { minimumPrintTime: 1200 } : {}),
    ...(value.make === true ? { make: true, rating: 5 } : {}) };
}

export function normalizeFlowProfiles(values) {
  const unique = new Map();
  for (const value of Array.isArray(values) ? values.slice(0, 50) : []) {
    try { const profile = normalizeFlowSelection(value); unique.set(`${profile.profileId}:${profile.plateIndex}:${profile.layerHeight}:${profile.color}`, profile); } catch { /* Invalid persisted selections are not executable. */ }
  }
  return [...unique.values()];
}

export function flowFile(selection, gcodeId = '') {
  return { id: gcodeId, name: `${(selection.title || 'Perfil FlowSlicer').replace(/[\\/\x00-\x1f]/g, '-').slice(0, 130)} · bandeja ${selection.plateIndex}.gcode`, printTime: selection.printTime || 0, flowSlicer: selection };
}
