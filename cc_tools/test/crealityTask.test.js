import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkinFallbackResult,
  buildCheckinRunMessage,
  dismissReplenishmentReminder,
  raffleFailure,
  reconcileRafflePoints
} from '../src/crealityTask.js';

test('check-in fallback keeps its API failure reason even when browser result contains default execution metadata', () => {
  const execution = { channel: 'browser', label: 'Playwright (respaldo)', fallbackUsed: true, fallbackReason: 'API_CHECKIN_NO_SESSION' };
  const trace = { before: { api: { reason: 'NO_SESSION' } } };
  const result = checkinFallbackResult({ success: false, details: { execution: { channel: 'browser', fallbackUsed: false }, checkin: { status: 'unknown_state' } } }, execution, trace);
  assert.deepEqual(result.details.execution, execution);
  assert.deepEqual(result.details.checkinApiTrace, trace);
  assert.equal(result.details.checkin.status, 'unknown_state');
});

test('marca el recordatorio de reposición antes de cerrarlo', async () => {
  const actions = [];
  let checked = false;
  let visible = true;
  const emptyLocator = {
    first() { return this; },
    filter() { return this; },
    async count() { return 0; }
  };
  const checkbox = {
    first() { return this; },
    async count() { return 1; },
    async isChecked() { return checked; },
    async check() {
      checked = true;
      actions.push('checkbox');
    },
    async click() {}
  };
  const doneButton = {
    first() { return this; },
    filter() { return this; },
    async count() { return 1; },
    async click() {
      actions.push('done');
      visible = false;
    }
  };
  const dialog = {
    locator(selector) {
      if (selector === 'input[type="checkbox"]') return checkbox;
      if (selector.startsWith('button,')) return doneButton;
      return emptyLocator;
    },
    getByText() { return emptyLocator; },
    async isVisible() { return visible; },
    async waitFor() {
      if (visible) throw new Error('El diálogo sigue visible');
    }
  };
  const dialogs = {
    filter() { return this; },
    async count() { return 1; },
    nth() { return dialog; }
  };
  const root = {
    locator() { return dialogs; }
  };

  assert.equal(await dismissReplenishmentReminder(root), true);
  assert.deepEqual(actions, ['checkbox', 'done']);
});

test('conserva los premios y boletos pendientes cuando la lotería queda parcial', () => {
  assert.deepEqual(
    raffleFailure(4, 3, ['1GB Cloud Storage'], 'No se pudo cerrar el premio'),
    {
      success: false,
      status: 'partial',
      warning: true,
      reason: 'No se pudo cerrar el premio',
      tickets: 4,
      remainingTickets: 3,
      prizes: ['1GB Cloud Storage']
    }
  );
});

test('distingue un fallo total de lotería de un fallo del check-in', () => {
  assert.equal(raffleFailure(4, 4, [], 'Sorteo bloqueado').status, 'draw_failed');
});

test('un fallo parcial de lotería mantiene el check-in correcto e informa de los boletos pendientes', () => {
  const message = buildCheckinRunMessage(
    { status: 'completed_now', reward: '4 boletos de lotería' },
    raffleFailure(4, 3, ['1GB Cloud Storage'], 'No se pudo cerrar el premio')
  );

  assert.match(message, /^Check-in completado/);
  assert.match(message, /Lotería: 1GB Cloud Storage/);
  assert.match(message, /Lotería: 3 boletos pendientes/);
  assert.doesNotMatch(message, /Check-in fallido/);
});

test('corrige un resultado ambiguo de lotería cuando aumenta el saldo', () => {
  const raffle = reconcileRafflePoints(
    { status: 'completed', prizes: ['Sin premio'], tickets: 1 },
    { status: 'current', total: 8942 },
    { status: 'current', total: 9042 }
  );

  assert.deepEqual(raffle.prizes, ['100 puntos']);
  assert.equal(raffle.pointsDelta, 100);
  assert.equal(raffle.prizeConfirmedByPoints, true);
});

test('conserva Sin premio cuando el saldo no cambia', () => {
  const raffle = { status: 'completed', prizes: ['Sin premio'], tickets: 1 };
  assert.equal(
    reconcileRafflePoints(raffle, { total: 8942 }, { total: 8942 }),
    raffle
  );
});

test('no altera premios que ya fueron identificados en el diálogo', () => {
  const raffle = { status: 'completed', prizes: ['50 puntos'], tickets: 1 };
  assert.equal(
    reconcileRafflePoints(raffle, { total: 8942 }, { total: 8992 }),
    raffle
  );
});
