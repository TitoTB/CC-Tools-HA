import { apiPost } from './apiSession.js';

const englishNames = {
  'Impresoras 3D': '3D Printers', 'Arte y diseño': 'Art & Design',
  'Juguetes y juegos': 'Toys & Games', 'Aficiones y bricolaje': 'Hobbies & DIY',
  Hogar: 'Household', Moda: 'Fashion', Educación: 'Education',
  Miniaturas: 'Miniatures', 'Medicina y salud': 'Medical & Health'
};
const key = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
const namesOf = (node) => [node.name, node.en_name, node.enName, node.aggName].filter(Boolean).map(key);

export function catalogCategoryUrl(name = '') {
  if (!name) return 'https://www.crealitycloud.com/es/model-category/3d-print-all';
  const english = englishNames[name];
  if (!english) return '';
  const slug = english.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `https://www.crealitycloud.com/es/model-category/${slug}`;
}

export function sameCatalogCategoryUrl(actual, requested) {
  try {
    const urls = [new URL(actual), new URL(requested)];
    if (urls.some(url => url.protocol !== 'https:' || !['www.crealitycloud.com', 'crealitycloud.com'].includes(url.hostname) || url.port || url.username || url.password)) return false;
    const category = url => url.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?model-category\/([a-z0-9-]+)\/?$/i)?.[1];
    const expected = category(urls[1]);
    return Boolean(expected && category(urls[0]) === expected);
  } catch { return false; }
}

export async function readCatalogCategoryFilter(categories, post = apiPost) {
  if (!categories.length) return null;
  const response = await post('/api/cxy/v2/common/categoryList', { type: 7 });
  if (!response.ok || !Array.isArray(response.result?.list)) return null;
  const roots = [];
  for (const name of categories) {
    const aliases = new Set([key(name), key(englishNames[name])].filter(Boolean));
    const matches = response.result.list.filter((node) => node && namesOf(node).some((item) => aliases.has(item)));
    if (matches.length !== 1 || matches[0].id == null) return null;
    const ids = new Set();
    const queue = [matches[0]];
    for (const node of queue) {
      if (node.id == null) return null;
      ids.add(String(node.id));
      if (node.children != null && !Array.isArray(node.children)) return null;
      queue.push(...node.children || []);
    }
    roots.push({ name, ids, names: new Set(namesOf(matches[0])) });
  }
  return roots;
}

export function catalogCategoryForModel(model, filter) {
  const ids = [model.categoryId, model.category?.id, ...(Array.isArray(model.categories) ? model.categories.map((item) => item?.id) : [])]
    .filter((id) => id !== undefined && id !== null && id !== '').map(String);
  const labels = [model.category?.name, model.categoryName].filter(Boolean).map(key);
  return filter.find((root) => ids.length ? ids.some((id) => root.ids.has(id)) : labels.some((name) => root.names.has(name)))?.name || '';
}
