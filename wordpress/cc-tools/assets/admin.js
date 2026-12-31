(() => {
  'use strict';
  const dialog = document.getElementById('cc-tools-patreon-dialog');
  if (!dialog) return;
  const query = dialog.querySelector('#cc-tools-patreon-query');
  const results = dialog.querySelector('#cc-tools-patreon-results');
  const selected = dialog.querySelector('[data-patreon-selected]');
  const message = dialog.querySelector('[data-patreon-message]');
  const save = dialog.querySelector('[data-patreon-save]');
  const unlink = dialog.querySelector('[data-patreon-unlink]');
  let profileId = '', member = '', memberName = '', memberEmail = '', initial = '', timer, controller, sequence = 0, saving = false;
  const say = (text, error = false) => { message.textContent = text; message.classList.toggle('is-error', error); };
  function selection() {
    selected.textContent = member ? 'Seleccionado: ' + memberName + (memberEmail ? ' (' + memberEmail + ')' : '') : 'Sin usuario vinculado';
    query.disabled = saving;
    dialog.querySelector('[data-patreon-close]').disabled = saving;
    save.disabled = saving || member === initial;
    unlink.disabled = saving || !member;
    results.querySelectorAll('[role=option]').forEach(option => {
      option.setAttribute('aria-selected', String(option.dataset.value === member));
      option.disabled = saving || option.dataset.available !== 'true';
    });
  }
  async function post(action, body, signal) {
    const response = await fetch(dialog.dataset.ajaxUrl, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', signal,
      body: new URLSearchParams({action, nonce:dialog.dataset.nonce, profile_id:profileId, ...body})
    });
    const json = await response.json();
    if (!response.ok || !json.success) throw new Error(json.data?.message || 'No se pudo completar la solicitud.');
    return json.data;
  }
  async function search() {
    if (saving) return;
    controller?.abort(); controller = new AbortController();
    const current = ++sequence;
    say('Buscando…'); results.replaceChildren(); query.setAttribute('aria-expanded', 'false');
    try {
      const data = await post('cc_tools_patreon_search', {query:query.value}, controller.signal);
      if (current !== sequence || !dialog.open) return;
      for (const item of data.results) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'cc-tools-patreon-option';
        button.dataset.value = item.value; button.dataset.available = String(item.available); button.setAttribute('role','option'); button.disabled = !item.available;
        const name = document.createElement('strong'); name.textContent = item.name;
        const email = document.createElement('small'); email.className = 'cc-tools-patreon-email'; email.textContent = item.email || 'Correo de Patreon no disponible';
        const detail = document.createElement('small'); detail.textContent = item.detail;
        button.append(name);
        if (item.value !== 'aguacatec') button.append(email);
        button.append(detail); button.addEventListener('click',()=>{member=item.value;memberName=item.name;memberEmail=item.email || '';selection();say('');});
        results.append(button);
      }
      query.setAttribute('aria-expanded', String(data.results.length > 0)); selection();
      say(data.has_more ? 'Hay más coincidencias. Escribe más letras para acotar la búsqueda.' : data.results.length ? '' : query.value.trim().length < 2 ? 'Escribe al menos dos letras para buscar miembros.' : 'No se encontraron miembros.');
    } catch (error) { if (error.name !== 'AbortError' && current === sequence && dialog.open) say(error.message,true); }
  }
  document.addEventListener('click',event=>{
    const button = event.target.closest('[data-patreon-open]');
    if (!button) return;
    profileId=button.dataset.profileId; member=button.dataset.member; memberName=button.dataset.memberName; memberEmail=button.dataset.memberEmail || ''; initial=member;
    dialog.querySelector('[data-patreon-profile]').textContent=button.dataset.profileName;
    query.value=''; results.replaceChildren(); say(''); selection(); dialog.showModal(); query.focus(); search();
  });
  query.addEventListener('input',()=>{clearTimeout(timer); controller?.abort(); sequence++; timer=setTimeout(search,250);});
  dialog.addEventListener('close',()=>{clearTimeout(timer);controller?.abort();sequence++;});
  dialog.querySelector('[data-patreon-close]').addEventListener('click',()=>{if(!saving)dialog.close();});
  dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
  unlink.addEventListener('click',()=>{member='';memberName='';memberEmail='';selection();say('Pulsa Guardar para quitar la vinculación.');});
  query.addEventListener('keydown',event=>{if(event.key==='ArrowDown'){event.preventDefault();results.querySelector('button:not(:disabled)')?.focus();}});
  results.addEventListener('keydown',event=>{
    if(!['ArrowDown','ArrowUp'].includes(event.key))return;
    const buttons=[...results.querySelectorAll('button:not(:disabled)')],index=buttons.indexOf(document.activeElement);
    event.preventDefault(); buttons[(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
  });
  save.addEventListener('click',async()=>{
    saving=true; clearTimeout(timer); sequence++; controller?.abort(); selection(); say('Guardando…');
    try { await post('cc_tools_patreon_link',{member}); location.reload(); }
    catch(error) { saving=false;selection();say(error.message,true); }
  });
})();
