import { t, html, getLocale } from './i18n.js';
export function chooseFlowProfile({ api, printer, onSelect, manual = false }) {
  const previousFocus = document.activeElement, overlay = document.createElement('div');
  overlay.className = 'modal flow-slicer-modal';
  overlay.innerHTML = html`<section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="flow-title">
    <header class="flow-heading"><h3 id="flow-title">Imprimir desde un perfil · FlowSlicer</h3><button type="button" class="secondary" data-close aria-label="Cerrar">×</button></header>
    <p data-printer></p><p class="muted">Impresión para Ender-3 V3 (F001), boquilla de 0,4 mm y una bobina de Hyper PLA. Los colores del perfil se unifican.</p>
    <label>Enlace del diseño con profileId<input type="url" data-url placeholder="https://www.crealitycloud.com/es/model-detail/…?profileId=…"></label>
    <button type="button" class="secondary" data-consult>Consultar perfil</button>
    <div data-options hidden><h4 data-title></h4><label>Bandeja<select data-plate></select></label>
    <div class="form-grid"><label>Altura de capa (mm)<select data-layer><option>0.08</option><option>0.12</option><option selected>0.16</option><option>0.20</option><option>0.24</option><option>0.28</option><option>0.32</option></select></label><label>Color del PLA<input type="color" data-color value="#FFFFFF"></label></div>
    <label>Valoración tras finalizar<select data-rating><option value="0">No publicar valoración</option><option value="1">1 estrella</option><option value="2">2 estrellas</option><option value="3">3 estrellas</option><option value="4">4 estrellas</option><option value="5">5 estrellas</option></select></label>
    <p class="muted">El tiempo mostrado pertenece al perfil original. El tiempo adaptado se comprobará al laminar antes del envío.</p></div>
    <p data-message role="status" aria-live="polite"></p><footer class="modal-actions"><button type="button" data-submit disabled>${manual ? t('Laminar e imprimir') : t('Añadir a la programación')}</button></footer></section>`;
  document.body.append(overlay);
  const $ = selector => overlay.querySelector(selector); let profile = null, busy = false, closed = false;
  $('[data-printer]').textContent = printer.name || printer.printerName || '';
  function close() { if (busy) return; closed = true; overlay.remove(); previousFocus?.focus(); document.removeEventListener('keydown', keyboard, true); }
  function keyboard(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(); }
    if (event.key === 'Tab') {
      const controls = [...overlay.querySelectorAll('button:not(:disabled), input, select')].filter(n => !n.closest('[hidden]'));
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  }
  document.addEventListener('keydown', keyboard, true);
  $('[data-close]').onclick = close;
  overlay.onclick = event => { if (event.target === overlay) close(); };
  $('[data-url]').oninput = () => { profile = null; $('[data-options]').hidden = true; $('[data-submit]').disabled = true; };
  $('[data-consult]').onclick = async () => {
    const url = $('[data-url]').value.trim();
    $('[data-consult]').disabled = true; $('[data-message]').textContent = t('Consultando compatibilidad y bandejas por API…');
    try {
      const result = await api('/api/tasks/finish-print/flow-profile', { method: 'POST', body: { url, printer } });
      if (closed || $('[data-url]').value.trim() !== url) return;
      if (!result.ok) throw new Error(result.message || t('No se pudo consultar el perfil.'));
      profile = result.profile; $('[data-title]').textContent = profile.title;
      const select = $('[data-plate]'); select.replaceChildren();
      for (const plate of profile.plates) { const option = document.createElement('option'); option.value = plate.index; option.textContent = t`Bandeja ${plate.index} · ${Math.ceil(plate.printTime / 60)} min (original)`; select.append(option); }
      const shortest = [...profile.plates].filter(p => p.printTime > 0).sort((a, b) => a.printTime - b.printTime)[0];
      if (shortest) select.value = shortest.index;
      $('[data-options]').hidden = false; $('[data-submit]').disabled = false; $('[data-message]').textContent = t('Perfil compatible con Ender-3 V3.');
    } catch (error) { if (!closed) $('[data-message]').textContent = error.message; }
    finally { if (!closed) $('[data-consult]').disabled = false; }
  };
  $('[data-submit]').onclick = async () => {
    if (!profile || busy) return;
    const plate = profile.plates.find(p => p.index === Number($('[data-plate]').value));
    if (!plate) return;
    if (manual && !window.confirm(t`¿Laminar e imprimir ${profile.title}, bandeja ${plate.index}, en ${printer.name || printer.printerName}?`)) return;
    const selection = { profileId: profile.profileId, url: profile.url, title: profile.title, plateIndex: plate.index, printTime: plate.printTime, layerHeight: Number($('[data-layer]').value), color: $('[data-color]').value, rating: Number($('[data-rating]').value), quantity: 1 };
    busy = true; $('[data-submit]').disabled = true; $('[data-close]').disabled = true; $('[data-consult]').disabled = true;
    $('[data-message]').textContent = manual ? t('Preparando el 3MF y verificando el laminado por API. Puede tardar varios minutos…') : t('Añadiendo perfil…');
    try { await onSelect(selection); busy = false; close(); }
    catch (error) { $('[data-message]').textContent = error.message; busy = false; $('[data-submit]').disabled = false; $('[data-close]').disabled = false; $('[data-consult]').disabled = false; }
  };
  $('[data-url]').focus();
}
