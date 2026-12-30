import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { printerKey, resolvePrinter, syncPrinterProfile, mergePrinterInventory } from '../public/assets/printerIdentity.js';
import { html, t, configureLanguage } from '../public/assets/i18n.js';

const source = await fs.readFile(new URL('../public/assets/app.js', import.meta.url), 'utf8');
function declaration(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, name);
  const end = source.indexOf('\n}', start) + 2;
  return source.slice(start, end);
}
const printer = { name:'New alias', deviceName:'dn-1', deviceId:'device-1' };

test('refresh updates cards and schedules together, retains edited values and does not render drafts on unrelated refresh', () => {
  const draft = { id:'schedule', printerName:'Old alias', printerDeviceName:'dn-1', printerDeviceId:'device-1', dailyLimit:7, cloudFileRecords:[{id:'file-1',name:'test.gcode'}] };
  const state = { finishPrintDraftProfiles:[draft], finishPrintPrinterPicker:'id:device-1',
    finishPrintDiscovery:{printers:[{...printer,name:'Old alias'}]}, config:{tasks:{finishPrint:{printerProfiles:[draft]}}},
    finishPrintStatuses:[{printerName:'Old alias',deviceName:'dn-1',deviceId:'device-1',state:1,printId:'print-1'}],
    finishPrintSources:{'id:device-1':'favorites'},finishPrintStatusSelections:{'id:device-1':'selection-1'} };
  let schedules = 0, cards = 0;
  const context = { state, printerKey, resolvePrinter, syncPrinterProfile, mergePrinterInventory,
    $$:()=>[{}], collectFinishPrinterProfiles:()=>state.finishPrintDraftProfiles.map(p=>({...p,dailyLimit:7})),
    knownFinishPrinters:()=>state.finishPrintDiscovery.printers, renderFinishPrinterProfiles:()=>schedules++, renderFinishPrinterStatuses:()=>cards++ };
  vm.runInNewContext(declaration('applyPrinterInventory'), context);
  context.applyPrinterInventory([printer]);
  assert.equal(state.finishPrintDraftProfiles[0].printerName, 'New alias');
  assert.equal(state.finishPrintDraftProfiles[0].dailyLimit, 7);
  assert.equal(state.finishPrintDraftProfiles[0].cloudFileRecords[0].id, 'file-1');
  assert.equal(state.finishPrintStatuses[0].printerName, 'New alias');
  assert.equal(state.finishPrintStatuses[0].printId, 'print-1');
  assert.equal(state.finishPrintSources[printerKey(printer)], 'favorites');
  assert.equal(state.finishPrintStatusSelections[printerKey(printer)], 'selection-1');
  assert.equal(schedules, 1); assert.equal(cards, 1);
  context.applyPrinterInventory([printer]);
  assert.equal(schedules, 1);
});

test('zero daily limit warning follows the edited value without changing the value', () => {
  const warning = { hidden:false };
  const context = { state:{}, collectFinishPrinterProfiles:()=>[], renderFinishPrinterProfiles(){} };
  vm.runInNewContext(declaration('handleFinishPrintProfileChange'), context);
  const target = { value:'0', matches:selector=>selector === '[data-finish-profile-field="dailyLimit"]',
    closest:selector=>selector === '.finish-printer-profile' ? {querySelector:()=>warning} : null };
  context.handleFinishPrintProfileChange({target});
  assert.equal(warning.hidden, false); assert.equal(target.value,'0');
  target.value='2'; context.handleFinishPrintProfileChange({target});
  assert.equal(warning.hidden, true); assert.equal(target.value,'2');
});

test('confirmed empty library does not resurrect old saved files and diagnostics translate to English', () => {
  configureLanguage('en');
  try {
    const context = { state:{finishPrintFavorites:{}}, html, t, escapeHtml:String,
      availablePersonalFavoritePrints:()=>[], finishFileOptionMarkup:()=>'<label>STALE FILE</label>', formatGcodeDuration:String };
    vm.runInNewContext(declaration('finishPrinterProfileMarkup'), context);
    const rendered = context.finishPrinterProfileMarkup({id:'s',printerName:'My alias',dailyLimit:0,
      availableFiles:[],cloudFileRecords:[{id:'stale',name:'stale.gcode'}],libraryMessage:'No hay archivos G-code en tu biblioteca.'});
    assert.ok(!rendered.includes('STALE FILE'));
    assert.match(rendered, /There are no G-code files in your library/);
    assert.match(rendered, /With 0 prints per day/);
    assert.match(rendered, /My alias/);
  } finally { configureLanguage('es'); }
});
