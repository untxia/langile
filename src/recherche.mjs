// Recherche de sources via une instance SearXNG hébergée sur ton PC.
import { CONFIG } from './config.mjs';

export async function rechercher(requete, max = 5) {
  const u = new URL('/search', CONFIG.searxngUrl);
  u.search = new URLSearchParams({ q: requete, format: 'json', language: 'fr-FR' }).toString();
  let r;
  try { r = await fetch(u, { signal: AbortSignal.timeout(CONFIG.delaiMs) }); }
  catch { throw new Error('SearXNG est injoignable : lance "docker compose up -d", ou ajoute des sources à la main.'); }
  if (!r.ok) throw new Error(`SearXNG a répondu ${r.status} (le format json est-il activé dans settings.yml ?)`);
  const { results = [] } = await r.json();
  return results.filter((x) => /^https?:\/\//.test(x.url)).slice(0, max).map((x) => ({ url: x.url, titre: x.title || '' }));
}
