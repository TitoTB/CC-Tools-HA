import { english } from './translations.js';

export function normalizeLanguage(value) { return ['es', 'en'].includes(value) ? value : 'auto'; }
export function detectLanguage(languages = globalThis.navigator?.languages, fallback = globalThis.navigator?.language) {
  const first = (Array.isArray(languages) && languages.length ? languages[0] : fallback) || 'en';
  const primary = String(first).trim().toLowerCase().replaceAll('_', '-').split('-')[0];
  return ['es', 'gl', 'eu', 'ca', 'val', 'valencia', 'valenciano'].includes(primary) ? 'es' : 'en';
}
let preference = 'auto';
try { preference = normalizeLanguage(globalThis.localStorage?.getItem('cc-tools-language')); } catch { /* Storage may be disabled. */ }
let language = preference === 'auto' ? (globalThis.document ? detectLanguage() : 'es') : preference;
export const getLanguage = () => language;
export const getLocale = () => language === 'es' ? 'es-ES' : 'en-GB';
export const getLanguagePreference = () => preference;
const clean = value => String(value).replace(/\s+/g, ' ').trim();
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nestedMessageFields = {
  'No se pudo comprobar la impresión pendiente: {0}': ['0'],
  'No se pudo consultar la API de Creality Cloud: {0}': ['0'],
  '{0} Se reintentará automáticamente.': ['0'],
  '{0} Reintento automático en {1} minutos.': ['0'],
  '{0} Se reintentará automáticamente en {1} minutos.': ['0'],
  '{0} Canje automático pausado; revisa los pedidos y pulsa Programar para reactivarlo.': ['0'],
  'Tarea: {0}. Motivo: {1}.': ['0', '1'],
  'Motivo: {0}': ['0'],
  'Lotería: {0}': ['0'],
  'La impresión {0} terminó en {1}; se liberó el bloqueo.': ['1'],
  'Estado de {0}: {1}. El registro confirmado y los datos del dispositivo requieren contraste.': ['1'],
  '{0}: acción no confirmada. {1}': ['1']
};
// Short, ambiguous templates are only translated as tagged literals, where the
// interpolation boundary is known. Never guess a legacy log's entire sentence
// is a filename or status (e.g. "Impresión {0}.").
const patterns = Object.entries(english).filter(([key]) => /\{\d+\}/.test(key) && key !== 'Impresión {0}.').map(([key, target]) => {
  const indices = [];
  const parts = key.split(/(\{\d+\})/).map(part => {
    if (/^\{\d+\}$/.test(part)) { indices.push(part.slice(1, -1)); return '([\\s\\S]*?)'; }
    return escapeRegex(part);
  });
  return { regex: new RegExp('^' + parts.join('') + '$'), indices, target, nested: nestedMessageFields[key] || [],
    specificity: key.replace(/\{\d+\}/g, '').length };
}).sort((a, b) => b.specificity - a.specificity);

// Only known CC Tools messages are translated. Captured values remain verbatim.
export function translateText(value, targetLanguage = language, depth = 0) {
  const raw = String(value ?? '');
  if (targetLanguage !== 'en' || !raw.trim() || depth > 8) return raw;
  const source = clean(raw), leading = raw.match(/^\s*/)[0], trailing = raw.match(/\s*$/)[0];
  if (Object.hasOwn(english, source)) return leading + english[source] + trailing;
  if (raw.includes('\n')) return raw.split('\n').map(line => translateText(line, targetLanguage, depth + 1)).join('\n');
  if (/^Impresión (?:verificada|no acreditada|finalizada):/.test(raw.trim())) {
    const composed = raw.trim().match(/^(.*)( (?:Valoración publicada: [1-5]\/5\.|El perfil ya tenía una valoración; no se publicó otra\.|Valoración no confirmada; no se repetirá automáticamente\.))$/);
    if (composed) return leading + translateText(composed[1], targetLanguage, depth + 1) + translateText(composed[2], targetLanguage, depth + 1) + trailing;
  }
  for (const { regex, indices, target, nested } of patterns) {
    const match = raw.trim().match(regex);
    if (!match) continue;
    const values = Object.fromEntries(indices.map((key, index) => [key, match[index + 1]]));
    for (const key of nested) if (Object.hasOwn(values, key)) values[key] = translateText(values[key], targetLanguage, depth + 1);
    return leading + target.replace(/\{(\d+)\}/g, (token, key) => values[key] ?? token) + trailing;
  }
  return raw;
}
function template(strings, values) {
  return strings.reduce((text, part, index) => text + part + (index < values.length ? `{${index}}` : ''), '');
}
function interpolate(source, values) { return source.replace(/\{(\d+)\}/g, (token, key) => Number(key) < values.length ? String(values[Number(key)] ?? '') : token); }
export function t(strings, ...values) {
  if (Array.isArray(strings) && Object.hasOwn(strings, 'raw')) return interpolate(translateText(template(strings, values)), values);
  return translateText(strings);
}
// Localize literal markup before inserting escaped data. Model titles, authors,
// comment text, URLs and filenames in template expressions are never translated.
export function html(strings, ...values) {
  const source = Array.isArray(strings) && Object.hasOwn(strings, 'raw') ? template(strings, values) : String(strings);
  const translated = source.replace(/<[^>]*>|[^<]+/g, part => part.startsWith('<')
    ? part.replace(/\b(title|aria-label|placeholder|alt|label)="([^"]*)"/g, (_, attr, value) => `${attr}="${translateText(value).replaceAll('"', '&quot;')}"`)
    : translateText(part));
  return interpolate(translated, values);
}

const bindings = [];
export function initializeI18n(root = globalThis.document?.body) {
  if (!root || bindings.length) return;
  const document = root.ownerDocument;
  const walker = document.createTreeWalker(root, 4);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.data.trim() || node.parentElement?.closest('script,style,[data-i18n-ignore]')) continue;
    bindings.push({ node, original: node.data, last: node.data });
  }
  for (const node of root.querySelectorAll('[title],[aria-label],[placeholder],[alt]')) {
    for (const attr of ['title','aria-label','placeholder','alt']) if (node.hasAttribute(attr)) {
      bindings.push({ node, attr, original: node.getAttribute(attr), last: node.getAttribute(attr) });
    }
  }
  applyStaticTranslations();
}
function applyStaticTranslations() {
  if (globalThis.document) document.documentElement.lang = language;
  for (const link of globalThis.document?.querySelectorAll?.('a[data-href-en][data-href-es]') || []) {
    link.setAttribute('href', link.getAttribute(language === 'en' ? 'data-href-en' : 'data-href-es'));
  }
  for (const binding of bindings) {
    const { node, attr } = binding;
    if (!node.isConnected) continue;
    const current = attr ? node.getAttribute(attr) : node.data;
    // A renderer has replaced this static value: it now owns its translation.
    if (current !== binding.last) continue;
    const next = translateText(binding.original);
    if (attr) node.setAttribute(attr, next); else node.data = next;
    binding.last = next;
  }
}
export function configureLanguage(value = 'auto') {
  preference = normalizeLanguage(value);
  language = preference === 'auto' ? detectLanguage() : preference;
  try { globalThis.localStorage?.setItem('cc-tools-language', preference); } catch { /* Optional cache. */ }
  applyStaticTranslations();
  return language;
}
