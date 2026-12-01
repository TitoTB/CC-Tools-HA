import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { tryApiShopRedemption } from '../src/apiShopRedemption.js';

const goal = { productId: 'coupon-test', name: 'Test coupon', points: 100, region: 'ES', scheduledAt: '2026-11-30T10:00:00Z' };
const normalizeProduct = (value) => ({ id: value.id, name: value.name, points: value.kwBeans, type: value.type, available: value.stockStatus === 1 });
const ok = (result) => ({ ok: true, result });
async function fixture(callback) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-shop-test-'));
  try { await callback(directory); }
  finally { assert.equal(path.dirname(directory), os.tmpdir()); await fs.rm(directory, { recursive: true, force: true }); }
}
function transport({ type = 1, site = 'ES', price = 100, balance = 200, buy, tax = [], addresses = [] } = {}) {
  const calls = [];
  let selectedSite = 'ES';
  const post = async (endpoint, body) => {
    calls.push({ endpoint, body });
    if (endpoint.endsWith('/user/getInfo')) return ok({ profileUserInfo: { base: { userId: '123' } }, memberUserInfo: { level: 1 } });
    if (endpoint.endsWith('/getIntegratedSiteList')) return ok([{ site }]);
    if (endpoint.endsWith('/getIntegratedUserSite')) return ok({ dtcSite: { site: selectedSite } });
    if (endpoint.endsWith('/saveUserSite')) { selectedSite = body.site; return ok({}); }
    if (endpoint.endsWith('/goods/list')) return ok({ list: [{ id: goal.productId }], totalCount: 1 });
    if (endpoint.endsWith('/clientDetail')) return ok({ id: goal.productId, name: goal.name, type, kwBeans: price, userKwBeans: balance, payMethod: 1, stockStatus: 1 });
    if (endpoint.endsWith('/userAddressList')) return ok({ list: addresses });
    if (endpoint.endsWith('/getConfig')) return ok({ settings: { needTaxCountryList: tax } });
    if (endpoint.endsWith('/goods/buy')) return buy ? buy(endpoint, body) : ok({ orderNo: 'test-order' });
    assert.fail(`Unexpected endpoint ${endpoint}`);
  };
  return { post, calls };
}

test('canje de cupón usa el cuerpo confirmado y recupera el pedido sin repetir la compra', async () => fixture(async (directory) => {
  const { post, calls } = transport();
  const options = { post, directory, normalizeProduct };
  const result = await tryApiShopRedemption(goal, options);
  assert.equal(result.orderNumber, 'test-order');
  assert.equal(result.execution.channel, 'api');
  assert.equal((await tryApiShopRedemption(goal, options)).recoveredSubmission, true);
  const purchases = calls.filter((item) => item.endpoint.endsWith('/goods/buy'));
  assert.equal(purchases.length, 1);
  assert.equal(purchases[0].endpoint, '/api/rest/lottery/goods/buy');
  assert.deepEqual(purchases[0].body, { id: goal.productId, buyNum: 1 });
  await assert.rejects(tryApiShopRedemption(goal, { ...options, post: async () => ({ ok: false, reason: 'NO_SESSION' }) }), { code: 'SHOP_REDEEM_UNVERIFIED' });
}));

test('canje físico conserva Global, dirección completa y endpoint específico', async () => fixture(async (directory) => {
  const address = { id: 'address-test', country: 'Spain', countryCode: 'ES', name: 'Test User', zipCode: '12345', province: 'Test', city: 'Test', phoneNumber: '000000000', detail: 'Test street', isDefault: 1, doorplate: 'A' };
  const { post, calls } = transport({ type: 2, site: 'Global', addresses: [address] });
  await tryApiShopRedemption({ ...goal, region: 'Global' }, { post, directory, normalizeProduct });
  assert.deepEqual(calls.find((item) => item.endpoint.endsWith('/saveUserSite')).body, { site: 'Global' });
  assert.deepEqual(calls.find((item) => item.endpoint.endsWith('/userAddressList')).body, { page: 1, pageSize: 30, site: 'Global' });
  const purchase = calls.find((item) => item.endpoint.endsWith('/goods/buy'));
  assert.equal(purchase.endpoint, '/api/cxy/v2/goods/buy');
  assert.deepEqual(purchase.body, { id: goal.productId, address, remark: '', buyNum: 1 });
  const saved = (await fs.readdir(directory)).find((name) => name.endsWith('.json'));
  assert.equal((await fs.readFile(path.join(directory, saved), 'utf8')).includes('Test street'), false);
}));

test('respuesta perdida bloquea toda repetición incluso sin sesión o con otra programación', async () => fixture(async (directory) => {
  const { post, calls } = transport({ buy: () => ({ ok: false, reason: 'NETWORK_ERROR' }) });
  await assert.rejects(tryApiShopRedemption(goal, { post, directory, normalizeProduct }), { code: 'SHOP_REDEEM_UNVERIFIED' });
  let reads = 0;
  const offline = async () => { reads++; return { ok: false, reason: 'NO_SESSION' }; };
  await assert.rejects(tryApiShopRedemption({ ...goal, scheduledAt: 'later' }, { post: offline, directory, normalizeProduct }), { code: 'SHOP_REDEEM_UNVERIFIED' });
  assert.equal(reads, 0);
  assert.equal(calls.filter((item) => item.endpoint.endsWith('/goods/buy')).length, 1);
}));

test('canje rechaza cambios de precio y respeta saldo insuficiente', async () => fixture(async (directory) => {
  const changed = transport({ price: 101 });
  await assert.rejects(tryApiShopRedemption(goal, { ...changed, directory, normalizeProduct }), { code: 'SHOP_GOAL_CHANGED' });
  assert.equal(changed.calls.some((item) => item.endpoint.endsWith('/goods/buy')), false);
  const poor = transport({ balance: 99 });
  assert.equal((await tryApiShopRedemption(goal, { ...poor, directory, normalizeProduct })).insufficient, true);
  assert.equal(poor.calls.some((item) => item.endpoint.endsWith('/goods/buy')), false);
}));

test('canje físico no envía si falta el identificador fiscal requerido', async () => fixture(async (directory) => {
  const { post, calls } = transport({ type: 2, tax: ['Spain'], addresses: [{ country: 'Spain', name: 'Test', zipCode: '12345', province: 'Test', city: 'Test', phoneNumber: '0', detail: 'Test' }] });
  await assert.rejects(tryApiShopRedemption(goal, { post, directory, normalizeProduct }), { code: 'SHOP_ADDRESS_REQUIRED' });
  assert.equal(calls.some((item) => item.endpoint.endsWith('/goods/buy')), false);
}));

test('dos canjes concurrentes no pueden crear dos pedidos', async () => fixture(async (directory) => {
  let release, entered;
  const gate = new Promise((resolve) => { release = resolve; });
  const started = new Promise((resolve) => { entered = resolve; });
  const { post, calls } = transport({ buy: async () => { entered(); await gate; return ok({ orderNo: 'test-order' }); } });
  const first = tryApiShopRedemption(goal, { post, directory, normalizeProduct });
  await started;
  try { await assert.rejects(tryApiShopRedemption(goal, { post, directory, normalizeProduct }), { code: 'SHOP_REDEEM_UNVERIFIED' }); }
  finally { release(); }
  await first;
  assert.equal(calls.filter((item) => item.endpoint.endsWith('/goods/buy')).length, 1);
}));

test('precio de membresía y saldo del perfil se verifican antes de comprar', async () => fixture(async (directory) => {
  const mock = transport({ price: 80 });
  const post = async (endpoint, body) => {
    const response = await mock.post(endpoint, body);
    if (endpoint.endsWith('/user/getInfo')) response.result.walletUserInfo = { kwbeans: 200 };
    if (endpoint.endsWith('/clientDetail')) { delete response.result.userKwBeans; response.result.memberLevel = [2]; response.result.vipPrice = 100; }
    return response;
  };
  assert.equal((await tryApiShopRedemption(goal, { post, directory, normalizeProduct })).orderNumber, 'test-order');
  assert.equal(mock.calls.filter((item) => item.endpoint.endsWith('/goods/buy')).length, 1);
}));

test('éxito sin número de pedido queda bloqueado; rechazo de sesión permite recuperar el login', async () => fixture(async (directory) => {
  const expired = transport({ buy: () => ({ ok: false, reason: 'LOGIN_REQUIRED' }) });
  await assert.rejects(tryApiShopRedemption(goal, { ...expired, directory, normalizeProduct }), { code: 'LOGIN_REQUIRED' });
  const malformed = transport({ buy: () => ok({}) });
  await assert.rejects(tryApiShopRedemption(goal, { ...malformed, directory, normalizeProduct }), { code: 'SHOP_REDEEM_UNVERIFIED' });
  await assert.rejects(tryApiShopRedemption(goal, { ...malformed, directory, normalizeProduct }), { code: 'SHOP_REDEEM_UNVERIFIED' });
  assert.equal(malformed.calls.filter((item) => item.endpoint.endsWith('/goods/buy')).length, 1);
}));
