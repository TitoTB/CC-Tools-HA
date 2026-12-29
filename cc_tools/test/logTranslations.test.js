import test from 'node:test';
import assert from 'node:assert/strict';
import { translateText, configureLanguage, t } from '../public/assets/i18n.js';

const invalid = 'El archivo 3MF o de parámetros no es válido o supera los límites admitidos.';
const invalidEnglish = 'The 3MF or parameter file is invalid or exceeds the supported limits.';
const translate = text => translateText(text, 'en');

test('legacy 3MF diagnostics and the screenshot success record are fully translated', () => {
  assert.equal(translate(invalid), invalidEnglish);
  const file = 'Soporte disparador TimeLaps Creality Hi Combo · bandeja 1.gcode';
  assert.equal(translate(`Impresión verificada: ${file} acreditó la recompensa. Valoración publicada: 5/5.`), `Print verified: ${file} earned the reward. Rating published: 5/5.`);
  assert.equal(translate(`Envío FlowSlicer aceptado: ${file}. Esperando confirmación de la impresora.`), `FlowSlicer submission accepted: ${file}. Waiting for printer confirmation.`);
});

test('specific legacy templates take priority over generic wording and preserve filenames exactly', () => {
  const file = 'Impresión  verificada: Cubo. Valoración publicada: 1/5. · bandeja 3.gcode';
  assert.equal(translate(`Impresión verificada: ${file} acreditó la recompensa.`), `Print verified: ${file} earned the reward.`);
  assert.equal(translate('Impresión personalizada todavía sin traducción.'), 'Impresión personalizada todavía sin traducción.');
  configureLanguage('en');
  try { assert.equal(t`Impresión ${'paused'}.`, 'Print paused.'); } finally { configureLanguage('es'); }
});

test('composed old print messages localize rating outcomes without altering the data slot', () => {
  const prefix = 'Impresión verificada: Guardar.gcode acreditó la recompensa.';
  const english = 'Print verified: Guardar.gcode earned the reward.';
  assert.equal(translate(prefix + ' El perfil ya tenía una valoración; no se publicó otra.'), english + ' The profile already had a rating; no additional rating was published.');
  assert.equal(translate(prefix + ' Valoración no confirmada; no se repetirá automáticamente.'), english + ' Rating unconfirmed; it will not be repeated automatically.');
  assert.equal(translate(prefix + ' Valoración publicada: 3/5.'), english + ' Rating published: 3/5.');
});

test('retry and wrapper messages translate nested generated causes rather than arbitrary data', () => {
  assert.equal(translate(invalid + ' Reintento automático en 10 minutos.'), invalidEnglish + ' Automatic retry in 10 minutes.');
  assert.equal(translate('No se pudo comprobar la impresión pendiente: ' + invalid), 'Could not check the pending print: ' + invalidEnglish);
  assert.equal(translate('Estado de Guardar: Imprimiendo. El registro confirmado y los datos del dispositivo requieren contraste.'), 'Status of Guardar: Printing. The confirmed record and device data need to be compared.');
  assert.equal(translate('Check-in fallido\nMotivo: ' + invalid), 'Check-in failed\nReason: ' + invalidEnglish);
});

test('old records remain immutable and Spanish can always be displayed again', () => {
  const record = { createdAt:'2026-10-12T08:00:00Z', message:invalid, details:{ diagnostics:[{code:'FLOWSLICER_ARCHIVE_INVALID',message:invalid,technical:{serverMessage:'Invalid Parameter'}}] } };
  const before = JSON.stringify(record);
  assert.equal(translate(record.message), invalidEnglish);
  assert.equal(translate(record.details.diagnostics[0].message), invalidEnglish);
  assert.equal(translateText(record.message,'es'), invalid);
  assert.equal(JSON.stringify(record), before);
  assert.equal(translate('FLOWSLICER_ARCHIVE_INVALID'), 'FLOWSLICER_ARCHIVE_INVALID');
  assert.equal(translate('Invalid Parameter'), 'Invalid Parameter');
});
