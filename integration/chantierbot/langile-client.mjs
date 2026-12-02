// À utiliser CÔTÉ SERVEUR uniquement : la clé ne doit jamais arriver dans le navigateur ou l'application mobile.
export function creerClientLangile({ url = 'http://127.0.0.1:8787', cle, delaiMs = 10000 }) {
  const base = new URL(url);
  const local = ['127.0.0.1', 'localhost'].includes(base.hostname);
  if (!local && base.protocol !== 'https:') throw new Error('Hors de ce PC, https est obligatoire');
  const lire = async (chemin, parametres) => {
    const u = new URL(chemin, base);
    u.search = parametres.toString();
    const r = await fetch(u, { redirect: 'error', headers: { authorization: `Bearer ${cle}` }, signal: AbortSignal.timeout(delaiMs) });
    if (!r.ok) throw new Error(`Langile a répondu ${r.status}`);
    return r.json();
  };
  return {
    prix: ({ metier = '', q = '' } = {}) => lire('/v1/prix', new URLSearchParams({ metier, q })),
    ouvrages: (metier = '') => lire('/v1/ouvrages', new URLSearchParams({ metier })),
    besoins: (demandes) => lire('/v1/besoins', new URLSearchParams(demandes.map((d) => ['ouvrage', `${d.ouvrage_id}:${d.quantite}`]))),
  };
}
