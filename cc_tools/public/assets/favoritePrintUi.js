import { t, html, getLocale } from './i18n.js';
const escape = value => String(value || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const key = row => `${row.profileId}:${row.plateIndex}`;
function printDuration(value) { const minutes = Math.floor(Number(value) / 60); return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}min` : `${minutes} min`; }
function imageUrl(value) { try { const u = new URL(value); return u.protocol === 'https:' && /(^|\.)creality(?:cloud)?\.(?:com|cn)$/.test(u.hostname) ? u.href : ''; } catch { return ''; } }
function designUrl(row) {
  try {
    const url = new URL(row.url);
    if (url.protocol === 'https:' && ['www.crealitycloud.com', 'crealitycloud.com'].includes(url.hostname)
      && !url.username && !url.password && !url.port && /^\/(?:es\/)?model-detail\/[^/]+\/?$/.test(url.pathname)) return url.href;
  } catch { /* Older records can use their confirmed model ID. */ }
  return /^[a-f0-9]{24}$/i.test(String(row.modelGroupId || ''))
    ? `https://www.crealitycloud.com/es/model-detail/${row.modelGroupId}?profileId=${encodeURIComponent(row.profileId)}` : '';
}
function authorUrl(row) { return /^\d+$/.test(String(row.authorUserId || '')) ? `https://www.crealitycloud.com/es/user/${row.authorUserId}` : ''; }
function catalogLink(url, label) { return url ? html`<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(label)}</a>` : escape(label); }

export function chooseFavoriteDesigns({ api, printer, printers = [], onSaved }) {
  const previous = document.activeElement, overlay = document.createElement('div'); overlay.className = 'modal favorite-print-modal';
  overlay.innerHTML = html`<section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="favorite-print-title">
    <header class="favorite-print-heading"><div><p class="eyebrow">Creality Cloud</p><h3 id="favorite-print-title">Diseños de tus autores favoritos</h3><p data-printer></p></div><button type="button" class="secondary" data-close aria-label="Cerrar selección de favoritos">×</button></header>
    ${printers.length ? html`<label class="inline-setting-field"><span>Impresora</span><select data-catalog-printer aria-label="Impresora del catálogo">${printers.map((p, index) => html`<option value="${index}" ${p.deviceName === printer.deviceName ? 'selected' : ''}>${escape(p.name || p.printerName)}</option>`).join('')}</select></label>` : ''}
    <p data-message role="status" aria-live="polite"></p>
    <div class="favorite-print-table-wrap"><table class="favorite-print-table"><thead><tr><th class="favorite-image-column" aria-label="Imagen"></th><th>Diseño</th><th class="favorite-author-column" data-sort-column="author" aria-sort="ascending"><button type="button" data-sort="author">Autor ↑</button></th><th class="favorite-time-column" data-sort-column="time" aria-sort="none"><button type="button" data-sort="time">Tiempo</button></th><th class="favorite-action-column">Selección</th></tr></thead><tbody data-rows></tbody></table></div>
    <div class="favorite-print-pagination"><button type="button" class="secondary" data-prev>Anterior</button><span data-page></span><button type="button" class="secondary" data-next>Siguiente</button></div>
    <footer class="modal-actions"><span data-count></span><button type="button" data-save disabled>Guardar selección</button></footer>
  </section>`;
  document.body.append(overlay); const $ = s => overlay.querySelector(s);
  $('[data-printer]').textContent = printer.name || printer.printerName || '';
  let page = 1, total = 1, selected = new Map(), initialized = false, loading = false, saving = false, closed = false, currentRows = [], empty = false, sort = 'author', direction = 'asc', dirty = false;
  function close() { if (saving) return; closed = true; overlay.remove(); document.removeEventListener('keydown', keyboard, true); previous?.focus(); }
  function keyboard(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(); }
    if (event.key === 'Tab') {
      const controls = [...overlay.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href]')];
      if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1)?.focus(); }
      else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus(); }
    }
  }
  function render() {
    if ($('[data-catalog-printer]')) $('[data-catalog-printer]').disabled = loading || saving;
    $('[data-rows]').innerHTML = currentRows.map(row => html`<tr class="${selected.has(key(row)) ? 'is-selected' : ''}"><td>${imageUrl(row.thumbnail) ? html`<img loading="lazy" src="${escape(imageUrl(row.thumbnail))}" alt="${escape(row.title)}" referrerpolicy="no-referrer">` : html('<span aria-label="Sin imagen">—</span>')}</td><td><strong title="${escape(row.title)}">${catalogLink(designUrl(row), row.title)}</strong><small class="favorite-mobile-author">${catalogLink(authorUrl(row), row.author)}</small></td><td class="favorite-author-column">${catalogLink(authorUrl(row), row.author)}</td><td class="favorite-time-column">${printDuration(row.printTime)}</td><td class="favorite-action-column"><button type="button" class="favorite-print-add ${selected.has(key(row)) ? 'is-remove' : 'is-add'}" data-key="${escape(key(row))}" aria-pressed="${selected.has(key(row))}" aria-label="${selected.has(key(row)) ? t('Quitar') : t('Agregar')} ${escape(row.title)} ${selected.has(key(row)) ? 'de' : 'a'} mi selección" ${saving || loading ? 'disabled' : ''}>${selected.has(key(row)) ? t('Quitar') : t('Agregar')}</button></td></tr>`).join('');
    overlay.querySelector('.favorite-print-table-wrap').setAttribute('aria-busy', String(loading));
    if (loading) $('[data-rows]').innerHTML = html('<tr><td colspan="5" class="favorite-loading-cell"><div role="status" aria-label="Cargando diseños"><span class="favorite-print-spinner" aria-hidden="true"></span></div></td></tr>');
    if (empty && !loading) $('[data-rows]').innerHTML = html('<tr><td colspan="5">No hay diseños compatibles con esta impresora.</td></tr>');
    for (const column of overlay.querySelectorAll('[data-sort-column]')) {
      const active = column.dataset.sortColumn === sort;
      column.setAttribute('aria-sort', active ? direction === 'asc' ? 'ascending' : 'descending' : 'none');
      const button = column.querySelector('button');
      button.textContent = `${column.dataset.sortColumn === 'author' ? t('Autor') : t('Tiempo')}${active ? direction === 'asc' ? ' ↑' : ' ↓' : ''}`;
      button.disabled = loading || saving;
    }
    $('[data-count]').textContent = t`${selected.size} diseños seleccionados`;
    $('[data-page]').textContent = t`Página ${page} de ${total}`;
    $('[data-prev]').disabled = loading || saving || page <= 1; $('[data-next]').disabled = loading || saving || page >= total;
    $('[data-save]').disabled = loading || saving || !initialized;
  }
  async function load(next) {
    loading = true; empty = false; $('[data-message]').textContent = ''; render();
    try {
      const result = await api('/api/tasks/finish-print/favorites', { method: 'POST', body: { deviceName: printer.deviceName || printer.printerDeviceName, page: next, sort, direction } });
      if (closed) return;
      if (!result.ok) throw Object.assign(new Error(result.message || t('No se pudo consultar el catálogo de favoritos.')), { code: result.error });
      if (result.printer?.name) {
        printer.name = result.printer.name;
        $('[data-printer]').textContent = printer.name;
        for (const option of overlay.querySelectorAll('[data-catalog-printer] option')) {
          if (printers[Number(option.value)]?.deviceName === printer.deviceName) option.textContent = printer.name;
        }
      }
      if (!initialized) { selected = new Map((result.selected || []).map(row => [key(row), row])); initialized = true; }
      currentRows = result.rows || []; page = result.page; total = result.totalPages;
      empty = currentRows.length === 0;
      $('[data-message]').textContent = '';
    } catch (error) {
      if (!closed && error.code === 'FLOWSLICER_PRINTER_UNSUPPORTED') {
        currentRows = []; page = 1; total = 1; empty = true; initialized = false;
        $('[data-message]').textContent = '';
      } else if (!closed) $('[data-message]').textContent = error.message;
    }
    finally { loading = false; if (!closed) render(); }
  }
  $('[data-rows]').onclick = event => {
    if (loading || saving) return;
    const input = event.target.closest('[data-key]'); if (!input) return;
    const row = currentRows.find(r => key(r) === input.dataset.key); if (!row) return;
    if (selected.has(key(row))) selected.delete(key(row)); else selected.set(key(row), row);
    dirty = true;
    render();
  };
  for (const button of overlay.querySelectorAll('[data-sort]')) button.onclick = () => {
    if (loading || saving) return;
    direction = sort === button.dataset.sort && direction === 'asc' ? 'desc' : 'asc';
    sort = button.dataset.sort; load(1);
  };
  $('[data-prev]').onclick = () => load(page - 1); $('[data-next]').onclick = () => load(page + 1);
  if ($('[data-catalog-printer]')) $('[data-catalog-printer]').onchange = () => {
    const next = printers[Number($('[data-catalog-printer]').value)];
    if (!next || loading || saving) return;
    if (dirty && !confirm(t('¿Cambiar de impresora? Los cambios sin guardar de esta selección se descartarán.'))) {
      $('[data-catalog-printer]').value = String(printers.indexOf(printer)); return;
    }
    printer = next; selected = new Map(); initialized = false; dirty = false; currentRows = []; page = 1; total = 1;
    $('[data-printer]').textContent = printer.name || printer.printerName || ''; load(1);
  };
  $('[data-close]').onclick = close; overlay.onclick = event => { if (event.target === overlay) close(); };
  $('[data-save]').onclick = async () => {
    if (saving || loading) return; saving = true; $('[data-close]').disabled = true; render();
    $('[data-message]').textContent = t('Comprobando y guardando la selección…');
    try {
      const result = await api('/api/tasks/finish-print/favorites', { method: 'PATCH', body: { deviceName: printer.deviceName || printer.printerDeviceName, selected: [...selected.values()] } });
      if (!result.ok) throw new Error(result.message || t('No se pudo guardar la selección.'));
      await onSaved(result.selected || [], printer); saving = false; close();
    } catch (error) { $('[data-message]').textContent = error.message; saving = false; $('[data-close]').disabled = false; render(); }
  };
  document.addEventListener('keydown', keyboard, true); $('[data-close]').focus(); load(1);
}
