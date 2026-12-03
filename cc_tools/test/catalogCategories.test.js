import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogCategoryUrl, readCatalogCategoryFilter, catalogCategoryForModel, sameCatalogCategoryUrl } from '../src/catalogCategories.js';

const taxonomy = [
  { id: 1731, name: '3D Printers', en_name: '3D Printers', children: [{ id: 1904, name: '3D Printer Accessories' }, { id: 6006, name: 'Other' }] },
  { id: 1809, name: 'Toys & Games', children: [{ id: 6007, name: 'Other' }] }
];

test('resuelve categorías padre y descendientes por ID sin depender del idioma', async () => {
  const filter = await readCatalogCategoryFilter(['Impresoras 3D'], async (endpoint, body) => {
    assert.equal(endpoint, '/api/cxy/v2/common/categoryList');
    assert.deepEqual(body, { type: 7 });
    return { ok: true, result: { list: taxonomy } };
  });
  assert.equal(catalogCategoryForModel({ categoryId: '1904', categoryName: 'Accesorios de impresora 3D' }, filter), 'Impresoras 3D');
  assert.equal(catalogCategoryForModel({ categoryId: 6006, categoryName: 'Otro' }, filter), 'Impresoras 3D');
  assert.equal(catalogCategoryForModel({ categoryId: 6007, categoryName: 'Otro' }, filter), '');
  assert.equal(catalogCategoryForModel({ categories: [{ id: 1904 }, { id: 1731 }] }, filter), 'Impresoras 3D');
});

test('si no se puede resolver el filtro no se amplía silenciosamente a todo el catálogo', async () => {
  assert.equal(await readCatalogCategoryFilter(['Impresoras 3D'], async () => ({ ok: false })), null);
  assert.equal(await readCatalogCategoryFilter(['Impresoras 3D'], async () => ({ ok: true, result: { list: [] } })), null);
  assert.equal(await readCatalogCategoryFilter([], () => assert.fail('No necesita consultar categorías')), null);
});

test('abre las categorías por su ruta estable en lugar de buscar texto traducido', () => {
  assert.equal(catalogCategoryUrl('Impresoras 3D'), 'https://www.crealitycloud.com/es/model-category/3d-printers');
  assert.equal(catalogCategoryUrl('Arte y diseño'), 'https://www.crealitycloud.com/es/model-category/art-design');
  assert.equal(catalogCategoryUrl(''), 'https://www.crealitycloud.com/es/model-category/3d-print-all');
  assert.equal(catalogCategoryUrl('Categoría inexistente'), '');
});

test('acepta redirecciones de idioma de la misma categoría y rechaza categorías o dominios distintos', () => {
  const requested = catalogCategoryUrl('Impresoras 3D');
  for (const actual of [
    requested, 'https://www.crealitycloud.com/model-category/3d-printers',
    'https://www.crealitycloud.com/en/model-category/3d-printers/',
    'https://crealitycloud.com/es-ES/model-category/3d-printers?source=2'
  ]) assert.equal(sameCatalogCategoryUrl(actual, requested), true, actual);
  for (const actual of [
    catalogCategoryUrl(''), catalogCategoryUrl('Hogar'), 'https://www.crealitycloud.com/es',
    'https://example.test/model-category/3d-printers', 'https://www.crealitycloud.com.evil.test/model-category/3d-printers',
    'http://www.crealitycloud.com/model-category/3d-printers', 'not-a-url'
  ]) assert.equal(sameCatalogCategoryUrl(actual, requested), false, actual);
});
