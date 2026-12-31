import { effectiveFavoriteProfiles } from './communityProfiles.js';

export const selectionAuthorId = design => String(design?.ownerUserId || design?.authorUserId || design?.favoriteProfileId || design?.userInfo?.userId || '');
const canonicalUrl = value => String(value || '').split('?')[0].replace(/\/$/, '');
export function selectionGroupResolver(config = {}) {
  const favorites = new Set(effectiveFavoriteProfiles(config).map(p=>String(p.userId)));
  const priority = new Set(config.community?.enabled === true ? (config.community.profiles || []).filter(p=>p.priority===true).map(p=>String(p.userId)) : []);
  return design => {
    const id=selectionAuthorId(design);
    return !id || !favorites.has(id) ? 'public' : priority.has(id) ? 'priority' : 'favorites';
  };
}
export const selectionGroup = (config, design) => selectionGroupResolver(config)(design);
const rank = group => ({ priority: 0, favorites: 1, public: 2 })[group] ?? 2;

// Failure does not consume an author's turn. Give other authors a chance during
// a bounded retry delay, persisted in the run log and independent of restarts.
export function deferredSelectionAuthors(runs = [], taskId, now = Date.now()) {
  const latest = new Map();
  for (const run of [...runs].sort((a,b) => Date.parse(b.finishedAt || b.startedAt) - Date.parse(a.finishedAt || a.startedAt))) {
    if (run.taskId !== taskId) continue;
    for (const origin of [...(run.details?.selectionOrigins || []), ...(run.details?.selectionDeferredAuthors || []).map(p => ({ ...p, outcome: 'failed' }))]) {
      const id = String(origin.userId || '');
      if (!id || latest.has(id)) continue;
      latest.set(id, { outcome: origin.outcome, at: Date.parse(run.finishedAt || run.startedAt) });
    }
  }
  return new Set([...latest].filter(([,v]) => v.outcome === 'failed' && now - v.at >= 0 && now - v.at < 10 * 60000).map(([id]) => id));
}

export function orderTaskCandidates(candidates, config, field = '', history = candidates, { preferFavorites = true, runs = [], taskId = '', now = Date.now() } = {}) {
  if (!config || !preferFavorites) return candidates;
  const groupOf = selectionGroupResolver(config);
  const deferred = deferredSelectionAuthors(runs, taskId, now), scores = new Map(), last = new Map();
  for (const design of history) {
    const id = selectionAuthorId(design);
    if (field ? design[field] === true : design.indexedOnly !== true) {
      scores.set(id, (scores.get(id) || 0) + 1);
      last.set(id, Math.max(last.get(id) || 0, Date.parse(design.updatedAt || design.downloadedAt || '') || 0));
    }
  }
  const output = [];
  for (const group of ['priority','favorites','public']) {
    const rows = candidates.filter(p => groupOf(p) === group && !deferred.has(selectionAuthorId(p)));
    if (group === 'public') { output.push(...rows); continue; }
    const byAuthor = new Map();
    for (const row of rows) { const id = selectionAuthorId(row); if (!byAuthor.has(id)) byAuthor.set(id, []); byAuthor.get(id).push(row); }
    const ordered = [...byAuthor].sort(([a],[b]) => (scores.get(a)||0)-(scores.get(b)||0) || (last.get(a)||0)-(last.get(b)||0) || a.localeCompare(b));
    while (ordered.some(([,rows]) => rows.length)) for (const [,rows] of ordered) if (rows.length) output.push(rows.shift());
  }
  return output;
}

export function orderBoostRounds(candidates, allDesigns, config, runs = [], now = Date.now()) {
  const groupOf = selectionGroupResolver(config);
  const counts = new Map(), last = new Map(), groups = new Map();
  const deferred = deferredSelectionAuthors(runs,'modelBoosts',now);
  for (const design of allDesigns) {
    const id = selectionAuthorId(design);
    counts.set(id,(counts.get(id)||0)+Math.max(0,Number(design.boostCount)||0));
    last.set(id,Math.max(last.get(id)||0,Date.parse(design.boostLastAt)||0));
  }
  for (const design of candidates) {
    const id = selectionAuthorId(design);
    if (!id || deferred.has(id) || groupOf(design) === 'public') continue;
    if (!groups.has(id)) groups.set(id,[]);
    groups.get(id).push(design);
  }
  const authors = [...groups].sort(([a,ar],[b,br]) => (counts.get(a)||0)-(counts.get(b)||0)
    || rank(groupOf(ar[0]))-rank(groupOf(br[0]))
    || (last.get(a)||0)-(last.get(b)||0) || a.localeCompare(b));
  for (const [,rows] of authors) rows.sort((a,b)=>(Number(a.boostCount)||0)-(Number(b.boostCount)||0) || (Date.parse(a.boostLastAt)||0)-(Date.parse(b.boostLastAt)||0));
  const output=[];
  while(authors.some(([,rows])=>rows.length)) for(const [,rows] of authors) if(rows.length) output.push(rows.shift());
  return output;
}

export function selectionAudit(details = {}, config = {}, designs = []) {
  const groupOf = selectionGroupResolver(config);
  const origins = [], seen = new Set();
  for (const [field,outcome] of [['downloaded','executed'],['acted','executed'],['boosted','executed'],['failures','failed'],['alreadyApplied','already-applied']]) {
    for (const item of details[field] || []) {
      const design = { ...(designs.find(p => item.id && p.id === item.id || item.url && canonicalUrl(p.url) === canonicalUrl(item.url)) || {}), ...item };
      const id = selectionAuthorId(design), key = `${design.modelGroupId || design.id || canonicalUrl(design.url)}:${outcome}`;
      if (!id || seen.has(key)) continue;
      seen.add(key); origins.push({ group:groupOf(design), userId:id, title:design.title || '', url:design.url || '', outcome });
    }
  }
  if (details.makeSelection?.authorUserId) {
    const design = { authorUserId:details.makeSelection.authorUserId };
    origins.push({ group:groupOf(design),userId:design.authorUserId,title:details.file?.name || '',outcome:'executed' });
  }
  // A consumed boost can fail later (comment/lottery); it has still consumed a turn.
  if (details.boostConsumed === true) for(const origin of origins) if(origin.outcome==='failed') origin.outcome='executed';
  return origins;
}
