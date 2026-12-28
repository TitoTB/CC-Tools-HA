import { shineDailyDrawCount, shineCardHidden } from './madeToShinePresentation.js';

let mounted = false, current, cached = {}, api, refresh, pending = false;
const $ = id => document.getElementById(id);
const settingNames = ['creators', 'models'];

export function renderMadeToShine(config, data, services) {
  if (!mounted) mount(services);
  current = config.tasks.madeToShine;
  if (!current) return;
  if (data) cached = data;
  const ended = cached.ended || Date.now() >= Math.min(current.eventEnd || Infinity, Date.parse('2027-01-07T15:59:59Z'));
  const hidden = shineCardHidden(Date.now(), current.timezone || config.timezone);
  $('shine-card').hidden = hidden;
  if ($('shine-settings-open')) $('shine-settings-open').hidden = hidden;
  if (hidden) $('shine-modal').hidden = true;
  $('shine-enabled').checked = current.enabled;
  $('shine-last').textContent = current.lastRunAt ? new Date(current.lastRunAt).toLocaleString() : '—';
  $('shine-next').textContent = current.nextRunAt ? new Date(current.nextRunAt).toLocaleString() : ended ? 'Evento finalizado' : 'Sin programar';
  const draws = shineDailyDrawCount(cached);
  $('shine-tickets').textContent = draws + '/2';
  $('shine-tickets').classList.toggle('is-complete', draws === 2);
  $('shine-tickets').setAttribute('aria-label', 'Sorteos realizados hoy: ' + draws + ' de 2');
  if (!$('shine-modal').hidden && !pending) renderStatus();
}

function renderStatus() {
  const last = cached.last;
  const lines = [cached.error || '', ...(last?.notices || [])];
  $('shine-status').textContent = lines.filter(Boolean).join('\n');
  const selections = Object.values(last?.selections || {}).flat().map(n => n.name).filter(Boolean);
  $('shine-selections').textContent = selections.length ? `Candidatos de esta ronda: ${selections.join(' · ')}` : '';
}

function draft() {
  return { enabled: $('shine-enabled').checked, windowStart: $('shine-from').value, windowEnd: $('shine-to').value,
    ...Object.fromEntries(settingNames.map(key => [key, $('shine-' + key).checked])) };
}

async function save(settings = draft()) {
  const result = await api('/api/config', { method: 'PATCH', body: { madeToShine: settings } });
  if (!result.ok) throw new Error(result.error || 'No se pudo guardar la configuración.');
  await refresh();
}

function open() {
  $('shine-from').value = current.windowStart || '08:00'; $('shine-to').value = current.windowEnd || '22:00';
  for (const key of settingNames) $('shine-' + key).checked = current[key] !== false;
  $('shine-modal').hidden = false; renderStatus(); $('shine-close').focus();
}

async function operation(action) {
  if (pending) return;
  pending = true;
  for (const id of ['shine-run', 'shine-save']) $(id).disabled = true;
  $('shine-status').textContent = action === 'run' ? 'Ejecutando votos y sorteo por API…' : 'Guardando programación…';
  try {
    await save();
    if (action === 'save') $('shine-status').textContent = 'Programación guardada.';
    else {
      const result = await api('/api/tasks/made-to-shine/run', { method: 'POST' });
      if (!result.ok) throw new Error(result.error || 'No se pudo ejecutar la tarea.');
      await refresh();
      $('shine-status').textContent = result.result.message;
    }
  } catch (error) { $('shine-status').textContent = error.message; }
  finally {
    pending = false;
    for (const id of ['shine-run', 'shine-save']) $(id).disabled = false;
  }
}

function mount(services) {
  ({ api, refresh } = services); mounted = true;
  document.querySelector('#view-home .tools-grid, #view-home .tool-grid, .tools-grid, .tool-grid').insertAdjacentHTML('afterbegin', `
    <article id="shine-card" class="tool-card">
      <div class="shine-snow" aria-hidden="true">${Array.from({ length: 18 }, (_, index) => {
        const duration = 8 + (index % 6) * 1.3;
        return `<span class="shine-snowflake" style="--snow-x:${(index * 37 + 7) % 100}%;--snow-size:${2 + index % 3}px;--snow-duration:${duration}s;--snow-delay:-${(index * 3.1 % duration).toFixed(2)}s;--snow-drift:${index % 2 ? 12 : -12}px;--snow-opacity:${0.25 + (index % 4) * 0.1}"></span>`;
      }).join('')}</div>
      <div class="tool-card-content"><h2 class="tool-title"><svg class="tool-title-icon" aria-hidden="true" viewBox="0 0 640 512"><defs><linearGradient id="shine-ranking-gradient" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8590"/><stop offset=".5" stop-color="#ef4359"/><stop offset="1" stop-color="#ad1734"/></linearGradient></defs><!--! Font Awesome Free 6.7.2 by @fontawesome - https://fontawesome.com License - https://fontawesome.com/license/free (Icons: CC BY 4.0, Fonts: SIL OFL 1.1, Code: MIT License) Copyright 2024 Fonticons, Inc. --><path d="M353.8 54.1L330.2 6.3c-3.9-8.3-16.1-8.6-20.4 0L286.2 54.1l-52.3 7.5c-9.3 1.4-13.3 12.9-6.4 19.8l38 37-9 52.1c-1.4 9.3 8.2 16.5 16.8 12.2l46.9-24.8 46.6 24.4c8.6 4.3 18.3-2.9 16.8-12.2l-9-52.1 38-36.6c6.8-6.8 2.9-18.3-6.4-19.8l-52.3-7.5zM256 256c-17.7 0-32 14.3-32 32l0 192c0 17.7 14.3 32 32 32l128 0c17.7 0 32-14.3 32-32l0-192c0-17.7-14.3-32-32-32l-128 0zM32 320c-17.7 0-32 14.3-32 32L0 480c0 17.7 14.3 32 32 32l128 0c17.7 0 32-14.3 32-32l0-128c0-17.7-14.3-32-32-32L32 320zm416 96l0 64c0 17.7 14.3 32 32 32l128 0c17.7 0 32-14.3 32-32l0-64c0-17.7-14.3-32-32-32l-128 0c-17.7 0-32 14.3-32 32z"/></svg><span>Made to Shine</span></h2>
        <p id="shine-summary">Vota por los modelos y creadores del año y consigue puntos y premios. <b>Acaba el 7 de enero!</b></p><div class="tool-meta"><span>Última ejecución:</span><strong id="shine-last">—</strong>
        <span>Próxima ejecución:</span><strong id="shine-next">—</strong></div></div>
      <label class="switch tool-switch" title="Activar Made to Shine"><input id="shine-enabled" type="checkbox"><span></span></label>
      <span id="shine-tickets" class="daily-badge" title="Hasta dos sorteos al día: uno por votar a creadores y otro por votar a diseños">0/2</span>
      <button id="shine-open" class="corner-config" type="button" title="Configuración de Made to Shine" aria-label="Configuración de Made to Shine"></button>
    </article>`);
  $('shine-open').append(document.querySelector('#open-tool-config svg').cloneNode(true));
  document.body.insertAdjacentHTML('beforeend', `
    <div id="shine-modal" class="modal" hidden><div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="shine-title">
      <div class="panel-heading"><div><p class="eyebrow">Creality Cloud</p><h2 id="shine-title">Made to Shine</h2></div>
      <button id="shine-close" class="icon-button" type="button" aria-label="Cerrar">×</button></div>
      <p class="muted">Vota a los creadores y modelos favoritos del año y consigue boletos de lotería cada día, que te pueden dar puntos y premios.</p>
      <div class="form-grid likes-schedule-grid">
        <label class="inline-setting-field time-control-field"><span>Desde las</span><input id="shine-from" type="time" value="08:00"></label>
        <label class="inline-setting-field time-control-field"><span>Hasta las</span><input id="shine-to" type="time"></label>
      </div>
      <div class="shine-voting-options">
        <label class="check-option"><input id="shine-creators" type="checkbox"><span>Votar a creadores</span></label>
        <label class="check-option"><input id="shine-models" type="checkbox"><span>Votar diseños</span></label>
      </div>
      <p id="shine-status" class="muted" role="status" aria-live="polite"></p>
      <p id="shine-selections" class="muted"></p>
      <div class="button-row modal-actions checkin-modal-actions">
      <button id="shine-run" class="secondary" type="button"><span>Ejecutar ahora</span></button><button id="shine-save" type="button"><span>Programar</span></button></div>
    </div></div>`);
  const scheduleIcon = document.querySelector('#save-likes-config svg');
  if (scheduleIcon) $('shine-save').prepend(scheduleIcon.cloneNode(true));
  const runIcon = $('shine-card').querySelector('.tool-title-icon').cloneNode(true);
  runIcon.querySelector('defs').remove(); $('shine-run').prepend(runIcon);
  const settings = document.querySelector('#tab-notifications');
  if (settings) {
    const button = document.createElement('button'); button.id = 'shine-settings-open'; button.type = 'button'; button.className = 'secondary';
    button.textContent = 'Configurar Made to Shine'; button.addEventListener('click', open); settings.append(button);
  }
  $('shine-open').addEventListener('click', open);
  $('shine-close').addEventListener('click', () => { $('shine-modal').hidden = true; $('shine-open').focus(); });
  $('shine-modal').addEventListener('click', e => { if (e.target === $('shine-modal')) $('shine-close').click(); });
  $('shine-modal').addEventListener('keydown', e => { if (e.key === 'Escape') $('shine-close').click(); });
  $('shine-enabled').addEventListener('change', async () => {
    try { await save({ ...current, enabled: $('shine-enabled').checked }); } catch (error) { $('shine-enabled').checked = current.enabled; alert(error.message); }
  });
  for (const action of ['run', 'save']) $('shine-' + action).addEventListener('click', () => operation(action));
}
