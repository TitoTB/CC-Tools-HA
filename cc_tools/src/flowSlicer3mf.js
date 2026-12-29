import path from 'node:path';
import { createHash } from 'node:crypto';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { read3mfArchive, write3mfArchive } from './threeMfArchive.js';
import { flowError } from './flowSlicerSelection.js';

const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const authorProcessKeys = [
  'wall_loops', 'sparse_infill_density', 'sparse_infill_pattern',
  'top_shell_layers', 'top_shell_thickness', 'bottom_shell_layers', 'bottom_shell_thickness',
  'top_surface_pattern', 'bottom_surface_pattern', 'initial_layer_print_height',
  'enable_support', 'support_type', 'support_style', 'support_threshold_angle', 'support_threshold_overlap',
  'support_on_build_plate_only', 'support_critical_regions_only', 'support_remove_small_overhang',
  'support_object_xy_distance', 'support_top_z_distance', 'support_bottom_z_distance',
  'support_interface_top_layers', 'support_interface_bottom_layers', 'support_interface_spacing',
  'support_base_pattern', 'support_base_pattern_spacing', 'support_interface_pattern',
  'tree_support_branch_angle', 'tree_support_branch_diameter', 'tree_support_branch_distance', 'tree_support_tip_diameter',
  'brim_type', 'brim_width', 'brim_object_gap', 'skirt_loops', 'skirt_height', 'skirt_distance',
  'seam_position', 'ironing_type', 'elefant_foot_compensation'
];
const children = (node, name) => Array.from(node.childNodes || []).filter(n => n.nodeType === 1 && (!name || n.localName === name));
const elements = (node, name) => Array.from(node.getElementsByTagName('*')).filter(n => n.localName === name);
const metadata = (node, key) => children(node, 'metadata').find(n => n.getAttribute('key') === key)?.getAttribute('value');
const xml = bytes => {
  const text = bytes?.toString();
  if (!text || /<!DOCTYPE|<!ENTITY/i.test(text)) throw flowError('FLOWSLICER_XML_INVALID', 'El 3MF contiene XML no admitido.');
  return new DOMParser({ onError: () => { throw flowError('FLOWSLICER_XML_INVALID', 'No se pudo interpretar el XML del 3MF.'); } }).parseFromString(text, 'application/xml');
};
const serialize = doc => Buffer.from(new XMLSerializer().serializeToString(doc));
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(m => [m[1], m[2] ?? m[3]]));
const transform = text => { const t = text ? text.trim().split(/\s+/).map(Number) : [...identity]; if (t.length !== 12 || !t.every(Number.isFinite)) throw flowError('FLOWSLICER_GEOMETRY_INVALID', 'Transformación de geometría no admitida.'); return t; };
const apply = (v, t) => [0, 1, 2].map(j => v[0] * t[j] + v[1] * t[j + 3] + v[2] * t[j + 6] + t[j + 9]);

export function resolveFlowPreset(pack, type, name, seen = new Set()) {
  if (seen.has(name) || seen.size > 20 || /[\\/]/.test(name)) throw flowError('FLOWSLICER_PRESET_INVALID', 'Referencia de parámetros no válida.');
  const data = pack.get(`Creality/${type}/${name}.json`);
  if (!data) throw flowError('FLOWSLICER_PRESET_UNAVAILABLE', `No se encontró el preset oficial ${name}.`);
  let value; try { value = JSON.parse(data); } catch { throw flowError('FLOWSLICER_PRESET_INVALID', 'El preset oficial no es válido.'); }
  return { ...(value.inherits ? resolveFlowPreset(pack, type, value.inherits, new Set([...seen, name])) : {}), ...value };
}

export function prepareFlow3mf(bytes, parameterBytes, selection, printerConfig) {
  // Dense geometry may legitimately exceed 64 MiB inside a small compressed 3MF.
  // Keep the 256 MiB total cap and the stricter 64 MiB parameter-package cap.
  const archive = read3mfArchive(bytes, { maxEntry: 128 * 1024 * 1024, archiveRole: 'model-3mf' });
  const pack = read3mfArchive(parameterBytes, { archiveRole: 'parameter-package' });
  if (printerConfig.printerInfo?.internalName !== 'F001') throw flowError('FLOWSLICER_PRINTER_UNSUPPORTED', 'La impresión desde perfiles admite Ender-3 V3 (F001).');
  const mainName = '3D/3dmodel.model', main = xml(archive.get(mainName)), settings = xml(archive.get('Metadata/model_settings.config'));
  if (!['millimeter', ''].includes(main.documentElement.getAttribute('unit'))) throw flowError('FLOWSLICER_UNITS_UNSUPPORTED', 'El modelo debe utilizar milímetros.');
  const plate = elements(settings, 'plate').find((n, i) => Number(metadata(n, 'plater_id') || i + 1) === selection.plateIndex);
  if (!plate) throw flowError('FLOWSLICER_PLATE_MISSING', 'La bandeja seleccionada no está en el 3MF.');
  const instances = children(plate, 'model_instance').map(n => ({ id: metadata(n, 'object_id'), instance: Number(metadata(n, 'instance_id') || 0) }));
  if (!instances.length || instances.length > 100) throw flowError('FLOWSLICER_GEOMETRY_INVALID', 'La bandeja no contiene objetos imprimibles admitidos.');
  const build = elements(main, 'build')[0]; if (!build) throw flowError('FLOWSLICER_GEOMETRY_INVALID', 'El 3MF no contiene una escena imprimible.');
  const occurrences = new Map(), selected = [];
  for (const item of children(build, 'item')) {
    const id = item.getAttribute('objectid'), occurrence = occurrences.get(id) || 0; occurrences.set(id, occurrence + 1);
    if (instances.some(v => v.id === id && v.instance === occurrence)) selected.push(item); else build.removeChild(item);
  }
  if (selected.length !== instances.length) throw flowError('FLOWSLICER_GEOMETRY_INVALID', 'No se pudieron identificar todas las piezas de la bandeja.');
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }, objectCache = new Map(); let vertexCount = 0;
  function visit(filename, id, chain, seen = new Set()) {
    const key = filename + ':' + id;
    if (seen.has(key) || seen.size > 20) throw flowError('FLOWSLICER_GEOMETRY_INVALID', 'Referencias circulares en el 3MF.');
    const data = archive.get(filename); if (!data) throw flowError('FLOWSLICER_GEOMETRY_INVALID', 'Falta una pieza del 3MF.');
    if (!objectCache.has(filename)) objectCache.set(filename, [...data.toString().matchAll(/<(?:[\w.-]+:)?object\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?object>/g)].map(m => m[0]));
    const object = objectCache.get(filename).find(n => attrs(n.slice(0, n.indexOf('>') + 1)).id === id);
    if (!object) throw flowError('FLOWSLICER_GEOMETRY_INVALID', 'No se encontró un objeto del 3MF.');
    for (const m of object.matchAll(/<(?:[\w.-]+:)?vertex\b[^>]*\/?\s*>/g)) {
      const a = attrs(m[0]), v = [Number(a.x), Number(a.y), Number(a.z)];
      if (!v.every(Number.isFinite) || ++vertexCount > 2000000) throw flowError('FLOWSLICER_GEOMETRY_INVALID', 'La geometría supera los límites admitidos.');
      const p = chain.reduceRight((point, t) => apply(point, t), v);
      p.forEach((value, j) => { bounds.min[j] = Math.min(bounds.min[j], value); bounds.max[j] = Math.max(bounds.max[j], value); });
    }
    for (const m of object.matchAll(/<(?:[\w.-]+:)?component\b[^>]*\/?\s*>/g)) {
      const a = attrs(m[0]), reference = Object.entries(a).find(([k]) => k === 'path' || k.endsWith(':path'))?.[1];
      const next = reference ? reference.startsWith('/') ? reference.slice(1) : path.posix.normalize(path.posix.join(path.posix.dirname(filename), reference)) : filename;
      if (!next.startsWith('3D/') || next.includes('..') || !/^\d+$/.test(a.objectid || '')) throw flowError('FLOWSLICER_GEOMETRY_INVALID', 'Referencia de pieza no admitida.');
      visit(next, a.objectid, [...chain, transform(a.transform)], new Set([...seen, key]));
    }
  }
  for (const item of selected) visit(mainName, item.getAttribute('objectid'), [transform(item.getAttribute('transform'))]);
  if (!vertexCount) throw flowError('FLOWSLICER_GEOMETRY_INVALID', 'La bandeja no contiene geometría.');
  const volume = [printerConfig.printerInfo.xSize, printerConfig.printerInfo.ySize, printerConfig.printerInfo.zSize].map(Number);
  const dimensions = bounds.max.map((v, j) => v - bounds.min[j]);
  if (!volume.every(v => v > 0) || dimensions.some((v, j) => !Number.isFinite(v) || v > volume[j] + 0.01)) throw flowError('FLOWSLICER_MODEL_TOO_LARGE', 'Las piezas no caben en el volumen de la Ender-3 V3.');
  const delta = [volume[0] / 2 - (bounds.min[0] + bounds.max[0]) / 2, volume[1] / 2 - (bounds.min[1] + bounds.max[1]) / 2, -bounds.min[2]];
  for (const item of selected) {
    const t = transform(item.getAttribute('transform')); delta.forEach((d, j) => { t[9 + j] += d; }); item.setAttribute('transform', t.join(' '));
    for (const assembled of elements(settings, 'assemble_item').filter(n => n.getAttribute('object_id') === item.getAttribute('objectid'))) assembled.setAttribute('transform', t.join(' '));
  }
  const selectedIds = new Set(instances.map(i => i.id));
  for (const node of children(settings.documentElement)) {
    if (node.localName === 'plate' && node !== plate || node.localName === 'object' && !selectedIds.has(node.getAttribute('id'))) node.parentNode.removeChild(node);
  }
  for (const node of elements(settings, 'assemble_item')) if (!selectedIds.has(node.getAttribute('object_id'))) node.parentNode.removeChild(node);
  for (const node of elements(settings, 'metadata')) {
    const key = node.getAttribute('key');
    if (key === 'extruder' || node.parentNode === plate && key === 'plater_id') node.setAttribute('value', '1');
    if (node.parentNode === plate && key === 'gcode_file') node.setAttribute('value', '');
    if (node.parentNode === plate && /file$/.test(key) && /Metadata\//.test(node.getAttribute('value'))) {
      const old = node.getAttribute('value'), renamed = old.replace(/_\d+(?=\.|_)/g, '_1');
      if (archive.has(old)) archive.set(renamed, archive.get(old)); node.setAttribute('value', renamed);
    }
  }
  archive.set(mainName, serialize(main)); archive.set('Metadata/model_settings.config', serialize(settings));
  // Map all painted colours to the explicitly selected single PLA spool before
  // slicing. Geometry, vertex coordinates and triangle indices are preserved.
  for (const [name, data] of archive) if (name.endsWith('.model')) archive.set(name, Buffer.from(data.toString().replace(/\s+(?:paint_color|mmu_segmentation)="[^"]*"/g, '')));
  const machineName = 'Creality Ender-3 V3 0.4 nozzle', machine = resolveFlowPreset(pack, 'machine', machineName);
  const processName = '0.08mm Standard @' + machineName, process = resolveFlowPreset(pack, 'process', processName);
  const filamentName = 'Hyper PLA @' + machineName, filament = resolveFlowPreset(pack, 'filament', filamentName);
  let project; try { project = JSON.parse(archive.get('Metadata/project_settings.config')); } catch { throw flowError('FLOWSLICER_PRESET_INVALID', 'Falta la configuración de laminado del 3MF.'); }
  if (!project || typeof project !== 'object' || Array.isArray(project)) throw flowError('FLOWSLICER_PRESET_INVALID', 'La configuración del proyecto no es válida.');
  const authorOverrides = Object.fromEntries(authorProcessKeys.filter(k => project[k] !== undefined).map(k => [k, project[k]]));
  const materialCount = project.filament_type?.length || 0;
  for (const [key, value] of Object.entries(project)) if (Array.isArray(value) && value.length === materialCount && /filament|temperature|plate_temp|required_nozzle_HRC|fan|cool|pressure_advance|^activate_|^dont_slow_|^slow_down_|^pellet_flow/.test(key)) project[key] = [value[0]];
  const excluded = new Set(['type', 'name', 'from', 'instantiation', 'inherits', 'setting_id', 'filament_id', 'compatible_printers']);
  // Process presets fill missing values. Printer/material presets still rebase
  // hardware and PLA settings; authored process choices survive that rebasing.
  for (const [key, value] of Object.entries(process)) if (!excluded.has(key) && !/^print_host|^printhost_/.test(key) && project[key] === undefined) project[key] = value;
  for (const [key, value] of Object.entries(machine)) if (!excluded.has(key) && !/^print_host|^printhost_/.test(key)) project[key] = Array.isArray(project[key]) && !Array.isArray(value) ? [value] : value;
  for (const [key, value] of Object.entries(filament)) if (!excluded.has(key)) project[key] = [Array.isArray(value) ? value[0] : value];
  Object.assign(project, authorOverrides);
  // Reusing an installed process ID makes Creality Print reload that preset
  // and discard the embedded overrides. Give the adapted project its own ID;
  // the API still receives the official processName plus explicit overrides.
  const projectProcessId = 'CC Tools F001 - ' + createHash('sha256').update(JSON.stringify({ project, layerHeight: selection.layerHeight })).digest('hex').slice(0, 12);
  const bedType = printerConfig.supportBedTypeList?.includes('Textured PEI Plate') ? 'Textured PEI Plate' : printerConfig.supportBedTypeList?.[0];
  if (!bedType) throw flowError('FLOWSLICER_PRESET_INVALID', 'No se pudo confirmar la superficie de impresión.');
  Object.assign(project, { printer_model: 'Creality Ender-3 V3', printer_settings_id: machineName, print_settings_id: projectProcessId,
    print_compatible_printers: [machineName], default_print_profile: processName, default_filament_profile: [filamentName], filament_settings_id: [filamentName],
    filament_colour: [selection.color], default_filament_colour: [selection.color], filament_type: ['PLA'], filament_vendor: ['Creality'],
    nozzle_diameter: ['0.4'], curr_bed_type: bedType, printable_height: String(volume[2]), printable_area: [`0x0`, `${volume[0]}x0`, `${volume[0]}x${volume[1]}`, `0x${volume[1]}`],
    single_extruder_multi_material: '0', enable_prime_tower: '0', flush_volumes_matrix: ['0'], flush_volumes_vector: ['140', '140'], wiping_volumes_extruders: ['70', '70'],
    layer_height: String(selection.layerHeight), gcode_label_objects: '0', exclude_object: '0' });
  delete project.printer_select_mac; delete project.inherits_group;
  const extraSliceParam = Object.fromEntries(['layer_height', ...authorProcessKeys, 'gcode_label_objects', 'exclude_object'].filter(k => project[k] !== undefined).map(k => {
    const raw = project[k], value = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw;
    if (!['string', 'number', 'boolean'].includes(typeof value) || typeof value === 'number' && !Number.isFinite(value)) throw flowError('FLOWSLICER_PRESET_INVALID', `El parámetro de laminado ${k} no tiene un valor válido.`);
    return [k, String(value)];
  }));
  archive.set('Metadata/project_settings.config', Buffer.from(JSON.stringify(project)));
  return { bytes: write3mfArchive(archive), bedType, processName, extraSliceParam, dimensions, vertexCount };
}
