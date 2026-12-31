import { favoriteAuthors, readFavoritePrintCatalog } from './favoritePrintCatalog.js';
import { selectionGroup } from './favoriteTaskPriority.js';

// Isolate an author's unreadable catalog from the others. This is a deferral,
// never proof that the author has no designs. Every later Make run retries it.
export async function readMakeFavoriteCatalog(deviceName, { config, catalog = readFavoritePrintCatalog, ...options } = {}) {
  const authors = favoriteAuthors(config).filter(a => a.userId !== String(config.crealityProfile?.userId || ''));
  const rows = [], deferredAuthors = [];
  let cursor=0;
  await Promise.all(Array.from({length:Math.min(3,authors.length)},async()=>{
  for (;;) {
    const author=authors[cursor++];
    if(!author) break;
    const restricted = { ...config, crealityFavorites:[author], community:{ ...config.community,profiles:[] } };
    try {
      const result = await catalog(deviceName,{ ...options,config:restricted,all:true,make:true });
      rows.push(...result.rows);
    } catch (error) {
      if (!/^(FAVORITE_PRINT_|FLOWSLICER_API_)/.test(error.code || '')) throw error;
      deferredAuthors.push({ userId:author.userId,name:author.name,group:selectionGroup(config,{authorUserId:author.userId}),code:error.code });
    }
  }
  }));
  return { rows,authors,deferredAuthors };
}
