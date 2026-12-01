import { withIsolatedBrowser } from './browserManager.js';
import { normalizeFavoriteAvatarUrl, parseFavoriteProfileUrl } from './favoriteProfiles.js';
import { readApiFavorite, scanApiFavorite } from './apiFavorites.js';

export async function readFavoriteProfile(value, options = {}) {
  const parsed = parseFavoriteProfileUrl(value);
  if (!parsed) throw favoriteError('FAVORITE_PROFILE_URL_INVALID', 'La URL no corresponde a un perfil de Creality Cloud.');

  const apiProfile = await readApiFavorite(parsed);
  if (apiProfile) {
    if (!options.requirePublishedDesign) return apiProfile;
    const scan = await scanApiFavorite(apiProfile);
    if (scan?.models.length) return apiProfile;
    if (scan?.emptyConfirmed) throw favoriteError('FAVORITE_PROFILE_EMPTY', 'Este perfil no tiene diseños publicados y no puede añadirse como favorito.');
  }

  return withIsolatedBrowser({}, async (context) => {
    const page = context.pages()[0] || await context.newPage();
    await page.goto(`${parsed.profileUrl}/model`, { waitUntil: 'domcontentloaded' });
    let resolvedUrl = parsed.profileUrl;
    if (parsed.handle) {
      const idNode = page.locator('.user-id').first();
      await idNode.waitFor({ state: 'visible', timeout: 45000 });
      const visibleId = String(await idNode.textContent());
      const userId = visibleId.match(/ID\s*:\s*(\d+)/i)?.[1];
      const current = parseFavoriteProfileUrl(page.url());
      if (!userId || !(current?.userId === userId || current?.handle?.toLowerCase() === parsed.handle.toLowerCase())) {
        throw favoriteError('FAVORITE_PROFILE_NOT_FOUND', 'No se pudo resolver el alias del perfil de Creality Cloud.');
      }
      resolvedUrl = `https://www.crealitycloud.com/es/user/${userId}`;
      await page.goto(`${resolvedUrl}/model`, { waitUntil: 'domcontentloaded' });
    }
    const profile = await readFavoriteProfileFromPage(page, resolvedUrl);
    if (options.requirePublishedDesign === true) {
      const designState = await publishedDesignState(page);
      if (designState === 'empty') {
        throw favoriteError('FAVORITE_PROFILE_EMPTY', 'Este perfil no tiene diseños publicados y no puede añadirse como favorito.');
      }
      if (designState !== 'available') {
        throw favoriteError('FAVORITE_PROFILE_UNAVAILABLE', 'No se pudo comprobar si el perfil tiene diseños publicados.');
      }
    }
    return profile;
  });
}

export async function readFavoriteProfileFromPage(page, value, { timeout = 45000 } = {}) {
  const parsed = parseFavoriteProfileUrl(value);
  if (!parsed) throw favoriteError('FAVORITE_PROFILE_URL_INVALID', 'La URL no corresponde a un perfil de Creality Cloud.');

  const nameNode = page.locator('.user-name > span, .user-name .text-ellipsis').first();
  const avatarNode = page.locator('.user-avatar-box .creality-user-avatar').first();
  const nameVisible = await nameNode.waitFor({ state: 'visible', timeout })
    .then(() => true, () => false);
  if (!nameVisible) {
    throw favoriteError('FAVORITE_PROFILE_NOT_FOUND', 'No se pudo encontrar ese perfil en Creality Cloud.');
  }

  const name = String(await nameNode.getAttribute('title').catch(() => '')
    || await nameNode.textContent().catch(() => '')
    || '').trim();
  const avatarStyle = await avatarNode.count()
    ? String(await avatarNode.getAttribute('style').catch(() => '') || '')
    : '';
  const avatarUrl = normalizeFavoriteAvatarUrl(extractBackgroundUrl(avatarStyle));
  const visibleId = String(await page.locator('.user-id').first().textContent({ timeout }).catch(() => '') || '');
  const visibleIdMatch = visibleId.match(/ID\s*:\s*(\d+)/i);

  if (!name || visibleIdMatch?.[1] !== parsed.userId) {
    throw favoriteError('FAVORITE_PROFILE_NOT_FOUND', 'No se pudo encontrar ese perfil en Creality Cloud.');
  }

  return {
    userId: parsed.userId,
    name,
    avatarUrl,
    profileUrl: parsed.profileUrl,
    isDefault: false
  };
}

export async function publishedDesignState(page, { timeout = 45000 } = {}) {
  const container = page.locator('.user-model-container').first();
  await container.locator('a[href*="model-detail"], .empty_comp').first()
    .waitFor({ state: 'visible', timeout }).catch(() => {});
  if (await container.locator('a[href*="model-detail"]').count()) return 'available';
  if (await container.locator('.loading-layout .empty_comp').first().isVisible().catch(() => false)) return 'empty';
  return 'unknown';
}

export function extractBackgroundUrl(style = '') {
  const match = String(style).match(/background-image\s*:\s*url\(\s*["']?([^"')]+?)["']?\s*\)/i);
  return match ? match[1].trim() : '';
}

function favoriteError(code, message) {
  return Object.assign(new Error(message), { code });
}
