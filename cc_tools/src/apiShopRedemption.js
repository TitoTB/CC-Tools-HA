import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { apiPost } from './apiSession.js';

const execution = { channel: 'api', label: 'API', fallbackUsed: false };
const fail = (code, message) => Object.assign(new Error(message), { code, execution });
const regionCode = (value) => String(value || 'ES').toLowerCase() === 'global' ? 'Global' : String(value || 'ES').toUpperCase();

export async function tryApiShopRedemption(goal, options) {
  const directory = options.directory || path.join(process.env.CCTOOLS_DATA_DIR || path.resolve('data'), 'api-shop-intents');
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const lock = path.join(directory, 'redemption.lock');
  try { await fs.writeFile(lock, '', { flag: 'wx', mode: 0o600 }); }
  catch (cause) { if (cause.code === 'EEXIST') throw fail('SHOP_REDEEM_UNVERIFIED', 'Hay otro canje en curso o interrumpido. Comprueba los pedidos antes de liberar el bloqueo.'); throw cause; }
  try {
    let confirmedSameGoal = false;
    // Check before *any* API read: an unavailable API must never turn an uncertain purchase into a browser retry.
    for (const name of await fs.readdir(directory)) {
      if (!name.endsWith('.json')) continue;
      let intent;
      try { intent = JSON.parse(await fs.readFile(path.join(directory, name), 'utf8')); }
      catch { throw fail('SHOP_REDEEM_UNVERIFIED', 'El registro de canjes no es válido. Revisa los pedidos antes de reintentarlo.'); }
      if (!intent.accepted?.orderNumber) throw fail('SHOP_REDEEM_UNVERIFIED', 'Hay un canje sin confirmar. No se repetirá por API ni por navegador.');
      if (intent.productId === goal.productId && intent.scheduledAt === String(goal.scheduledAt || '')) confirmedSameGoal = true;
    }
    return await redeem(goal, { ...options, directory, confirmedSameGoal });
  } finally { await fs.unlink(lock); }
}

async function redeem(goal, { normalizeProduct, post = apiPost, directory, confirmedSameGoal }) {
  const profile = await post('/api/cxy/v3/user/getInfo', {});
  const userId = String(profile.result?.profileUserInfo?.base?.userId || '');
  if (!profile.ok || !userId) {
    if (confirmedSameGoal) throw fail('SHOP_REDEEM_UNVERIFIED', 'Este objetivo ya tiene un pedido confirmado; no se repetirá sin comprobar la cuenta.');
    return null;
  }
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, `${crypto.createHash('sha256').update(userId).digest('hex')}.json`);
  let previous;
  try { previous = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (cause) { if (cause.code !== 'ENOENT') throw fail('SHOP_REDEEM_UNVERIFIED', 'No se pudo leer el registro del canje anterior. Revisa los pedidos antes de reintentarlo.'); }
  if (previous) {
    if (!previous.accepted?.orderNumber) throw fail('SHOP_REDEEM_UNVERIFIED', 'Hay un canje anterior sin confirmar. Comprueba los pedidos; no se repetirá la compra por API ni por navegador.');
    if (previous.productId === goal.productId && previous.scheduledAt === String(goal.scheduledAt || '')) return { ...previous.accepted, execution, recoveredSubmission: true };
  }
  const site = regionCode(goal.region);
  const regions = await post('/api/rest/lottery/eshop/dtc/getIntegratedSiteList', {});
  if (!regions.ok || !Array.isArray(regions.result) || !regions.result.some((item) => item.site === site)) return null;
  const selection = await post('/api/rest/lottery/eshop/dtc/getIntegratedUserSite', {});
  if (!selection.ok) return null;
  const selectedSite = selection.result?.otherSite?.site || selection.result?.dtcSite?.site;
  if (selectedSite !== site) {
    const saved = await post('/api/rest/lottery/eshop/dtc/saveUserSite', { site });
    if (!saved.ok) return null;
    const checked = await post('/api/rest/lottery/eshop/dtc/getIntegratedUserSite', {});
    if (!checked.ok || (checked.result?.otherSite?.site || checked.result?.dtcSite?.site) !== site) return null;
  }
  let listed = false;
  let complete = false;
  for (let page = 1; page <= 20; page++) {
    const response = await post('/api/rest/lottery/eshop/goods/list', { page, pageSize: 12, exchangeType: 1, isOnlyVip: false, site, classId: '' });
    if (!response.ok || !Array.isArray(response.result?.list)) return null;
    listed = response.result.list.some((item) => String(item.id) === String(goal.productId));
    if (listed) break;
    const total = Number(response.result.totalCount ?? response.result.count);
    if (response.result.list.length < 12 || (Number.isFinite(total) && page * 12 >= total)) { complete = true; break; }
  }
  if (!listed) return complete ? { success: false, unavailable: true, product: { ...goal, id: goal.productId, available: false }, availablePoints: Number.NaN, execution } : null;
  const detail = await post('/api/rest/lottery/goodsCxy/clientDetail', { id: goal.productId });
  if (!detail.ok) return null;
  const product = normalizeProduct(detail.result);
  const balanceValue = detail.result?.userKwBeans ?? profile.result?.walletUserInfo?.kwbeans;
  let availablePoints = Number(balanceValue);
  if (!product || product.id !== String(goal.productId) || balanceValue == null || !Number.isFinite(availablePoints)) return null;
  if (!product.available) return { success: false, unavailable: true, product, availablePoints, execution };
  if (Number(detail.result.payMethod) === 2 || Number(detail.result.minQuantity || 1) !== 1 || ![1, 2].includes(product.type)) throw fail('SHOP_GOAL_UNSUPPORTED', 'Este objetivo requiere otra moneda, otra cantidad o un tipo de canje no compatible.');
  const memberProduct = Array.isArray(detail.result.memberLevel) && detail.result.memberLevel.some((level) => [2, 3].includes(Number(level)));
  const userIsMember = Number(profile.result.memberUserInfo?.level) > 1;
  const payable = detail.result.promotionType === 'first_order_discount'
    ? Number(detail.result.firstOrderKwBeans || 0)
    : Number(memberProduct && !userIsMember ? detail.result.vipPrice || detail.result.kwBeans : detail.result.kwBeans);
  if (!Number.isFinite(payable) || payable <= 0) return null;
  product.points = payable;
  if (product.points !== Number(goal.points) || (goal.name && product.name !== goal.name)) throw fail('SHOP_GOAL_CHANGED', 'El producto o su precio ha cambiado. Revisa el objetivo antes de volver a programarlo.');
  if (availablePoints < product.points) return { success: false, insufficient: true, product, availablePoints, execution };
  let body = { id: product.id, buyNum: 1 };
  if (product.type === 2) {
    const addresses = await post('/api/cxy/v2/user/userAddressList', { page: 1, pageSize: 30, site });
    if (!addresses.ok || !Array.isArray(addresses.result?.list)) return null;
    const address = addresses.result.list.find((item) => item.isDefault === 1) || addresses.result.list[0];
    if (!address || ['country', 'name', 'zipCode', 'province', 'phoneNumber', 'detail', 'city'].some((key) => !String(address[key] || '').trim())) throw fail('SHOP_ADDRESS_REQUIRED', 'Completa la dirección de envío de esta región en Creality Cloud.');
    const config = await post('/api/cxy/v2/common/getConfig', { types: [1, 7, 8, 9, 14, 15, 16, 17, 22, 24, 29, 30, 31, 40, 42, 44] });
    if (!config.ok || !config.result?.settings) return null;
    const taxCountries = config.result.settings.needTaxCountryList ?? [];
    if (!Array.isArray(taxCountries) || taxCountries.some((country) => typeof country !== 'string' && !Array.isArray(country))) return null;
    if (taxCountries.some((country) => country.includes(address.country)) && !String(address.taxNum || '').trim()) throw fail('SHOP_ADDRESS_REQUIRED', 'La dirección necesita el identificador fiscal requerido por Creality Cloud.');
    body = { id: product.id, address, remark: '', buyNum: 1 };
  }
  const current = await post('/api/cxy/v3/user/getInfo', {});
  if (!current.ok) return null;
  if (String(current.result?.profileUserInfo?.base?.userId || '') !== userId) throw fail('SHOP_ACCOUNT_CHANGED', 'La cuenta ha cambiado durante la preparación del canje. No se ha enviado el pedido.');
  if (current.result?.walletUserInfo?.kwbeans != null && Number.isFinite(Number(current.result.walletUserInfo.kwbeans))) availablePoints = Number(current.result.walletUserInfo.kwbeans);
  if (availablePoints < product.points) return { success: false, insufficient: true, product, availablePoints, execution };
  if (previous) await fs.unlink(file);
  const intent = { productId: goal.productId, scheduledAt: String(goal.scheduledAt || ''), startedAt: new Date().toISOString(), points: product.points };
  try { await fs.writeFile(file, JSON.stringify(intent), { flag: 'wx', mode: 0o600 }); }
  catch (cause) { if (cause.code === 'EEXIST') throw fail('SHOP_REDEEM_UNVERIFIED', 'Otro canje está en curso o pendiente de confirmación.'); throw cause; }
  // No browser fallback is allowed after this point, even for a timeout or malformed response.
  const submitted = await post(product.type === 1 ? '/api/rest/lottery/goods/buy' : '/api/cxy/v2/goods/buy', body);
  if (!submitted.ok) {
    if (submitted.reason === 'LOGIN_REQUIRED') {
      await fs.unlink(file);
      throw Object.assign(fail('LOGIN_REQUIRED', 'Creality Cloud rechazó el canje porque la sesión ha caducado.'), { systemic: true });
    }
    if (submitted.reason === 'API_ERROR' && submitted.code != null && Number(submitted.code) !== 0) {
      await fs.unlink(file);
      throw fail('SHOP_REDEEM_REJECTED', `Creality Cloud rechazó el canje (código ${submitted.code}).`);
    }
    throw fail('SHOP_REDEEM_UNVERIFIED', 'No se confirmó el canje. Revisa los pedidos antes de liberar el intento; no se repetirá automáticamente.');
  }
  const orderNumber = String(submitted.result?.orderNo || '').trim();
  if (!orderNumber) throw fail('SHOP_REDEEM_UNVERIFIED', 'La respuesta del canje no incluye un número de pedido. No se repetirá la compra.');
  const accepted = { success: true, orderNumber, product, availablePoints, remainingPoints: Number.NaN };
  await fs.writeFile(file, JSON.stringify({ ...intent, accepted }), { mode: 0o600 });
  const after = await post('/api/cxy/v3/user/getInfo', {});
  if (after.ok && String(after.result?.profileUserInfo?.base?.userId || '') === userId && after.result?.walletUserInfo?.kwbeans != null && Number.isFinite(Number(after.result.walletUserInfo.kwbeans))) accepted.remainingPoints = Number(after.result.walletUserInfo.kwbeans);
  return { ...accepted, execution };
}
