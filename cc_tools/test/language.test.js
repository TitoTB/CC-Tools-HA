import test from 'node:test';
import assert from 'node:assert/strict';
import { detectLanguage, normalizeLanguage, configureLanguage, getLanguage, getLocale, t, html, translateText } from '../public/assets/i18n.js';
import { normalizeInterface, configuredLanguage, translateGeneratedMessage } from '../src/language.js';
import { english } from '../public/assets/translations.js';

test('every translated template preserves its interpolation fields', () => {
  for (const [source, target] of Object.entries(english)) {
    const fields = value => [...new Set(value.match(/\{\d+\}/g) || [])].sort();
    assert.deepEqual(fields(target), fields(source), source);
  }
});

test('automatic detection uses the first browser preference, including regional Spanish and co-official languages', () => {
  for (const locale of ['es','es-ES','es-MX','es-AR','es_US','gl','gl-ES','eu-ES','ca','ca-ES','ca-ES-valencia','ca-valencia','val']) assert.equal(detectLanguage([locale]), 'es', locale);
  for (const locale of ['en','en-US','fr-FR','de','pt-BR','zh-CN','ja','ar','']) assert.equal(detectLanguage([locale]), 'en', locale);
  assert.equal(detectLanguage(['fr-FR','es-ES']), 'en');
  assert.equal(detectLanguage([], 'gl-ES'), 'es');
  assert.equal(detectLanguage([], ''), 'en');
});

test('manual selection overrides detection and invalid preferences normalize to automatic', () => {
  assert.equal(normalizeLanguage('fr'), 'auto');
  configureLanguage('en'); assert.equal(getLanguage(), 'en'); assert.equal(getLocale(), 'en-GB');
  assert.equal(t('Guardar'), 'Save');
  configureLanguage('es'); assert.equal(t('Guardar'), 'Guardar'); assert.equal(getLocale(), 'es-ES');
});

test('templates localize the message while preserving variable values and literal markup in data', () => {
  configureLanguage('en');
  const design = 'Diseño &amp; Autor &lt;script&gt;';
  assert.equal(t`¿Imprimir ${design} en ${'Mi impresora'}?`, `Print ${design} on Mi impresora?`);
  assert.equal(html`<p>Diseño</p><strong>${'Guardar'}</strong><button title="Cerrar">Guardar</button>`, '<p>Design</p><strong>Guardar</strong><button title="Close">Save</button>');
  assert.equal(translateText('Mensaje propio sin traducción'), 'Mensaje propio sin traducción');
  assert.equal(translateText('  Guardar  '), '  Save  ');
  configureLanguage('es');
});

test('stored API preference is normalized and automatic notifications use the saved detected language', () => {
  assert.deepEqual(normalizeInterface({ language:'de', detectedLanguage:'fr', token:'secret' }), { language:'auto', detectedLanguage:'es' });
  assert.equal(configuredLanguage({ interface:{language:'en',detectedLanguage:'es'} }), 'en');
  assert.equal(configuredLanguage({ interface:{language:'auto',detectedLanguage:'en'} }), 'en');
  assert.equal(translateGeneratedMessage('✅ CC Tools: Check-in diario', { interface:{language:'en'} }), '✅ CC Tools: Daily check-in');
  assert.equal(translateGeneratedMessage('Diseño personal', {interface:{language:'es'}}), 'Diseño personal');
  assert.equal(translateGeneratedMessage('✅ CC Tools: Diseño descargado\nGuardar\nDiseños descargados por API: 1/1.', {interface:{language:'en'}}), '✅ CC Tools: Design downloaded\nGuardar\nDesigns downloaded through the API: 1/1.');
});
