import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { openCatalogCategory } from '../src/modelDownloadTask.js';
import { observeCrealityPage } from '../src/crealityDiagnostics.js';

test('el respaldo abre la ruta de categoría aunque el título esté en otro idioma y rechaza redirecciones a Todas', async () => {
  const browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' ? { channel: 'chrome' } : {}) });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    const fixture = `<title>3D Printers - Creality Cloud</title><main><h1>3D Printers</h1><p>${'Catalogue of free models and printing accessories. '.repeat(12)}</p><a href="/es/model-detail/example">Printer accessory</a></main>`;
    let redirect = '';
    // Model a client-side redirect without allowing Chromium to follow a real network request.
    await context.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: fixture + (redirect
      ? `<script>history.replaceState(null, '', ${JSON.stringify(redirect)})</script>` : '') }));
    // Fixture is already complete after DOMContentLoaded; omit production settling delays.
    page.waitForTimeout = async () => {};
    const observer = observeCrealityPage(page, 'catalog-category-fixture');
    try {
      await openCatalogCategory(page, observer, 'Impresoras 3D');
      assert.equal(new URL(page.url()).pathname, '/es/model-category/3d-printers');
      assert.equal(await page.getByText('Impresoras 3D', { exact: true }).count(), 0);
      for (const path of ['/model-category/3d-printers', '/en/model-category/3d-printers']) {
        redirect = path;
        await openCatalogCategory(page, observer, 'Impresoras 3D');
        assert.equal(new URL(page.url()).pathname, path);
      }
      redirect = '/es/model-category/3d-print-all';
      await assert.rejects(openCatalogCategory(page, observer, 'Impresoras 3D'), error => {
        assert.equal(error.code, 'CATALOG_CATEGORY_NOT_FOUND');
        const technical = JSON.parse(error.technical);
        assert.equal(technical.requestedUrl, 'https://www.crealitycloud.com/es/model-category/3d-printers');
        assert.equal(technical.finalUrl, 'https://www.crealitycloud.com/es/model-category/3d-print-all');
        return true;
      });
    } finally { observer.stop(); }
  } finally { await browser.close(); }
});
