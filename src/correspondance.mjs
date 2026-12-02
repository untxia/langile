// Le prix concerne-t-il la prestation recherchée ? Tri prudent par mots : il n'accorde aucune validation.
const plat = (s) => String(s ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const VIDES = new Set(['de', 'd', 'la', 'le', 'les', 'l', 'un', 'une', 'des', 'en', 'a', 'et', 'du', 'au']);
const FAMILLES = [
  { chien: /\bchiens?\b/, chat: /\bchats?\b/ },
  { petit: /\bpetite?s?\b/, moyen: /\bmoyen(ne)?s?\b/, grand: /\b(grande?s?|geante?s?)\b/ },
];

const valeursDe = (famille, texte) => Object.keys(famille).filter((k) => famille[k].test(texte));

/** @returns 'probable' | 'a_confirmer' | 'autre' */
export function correspondance(prestation, { citation, intertitre, rubrique, libelle }) {
  const voulu = plat(prestation);
  // Du plus proche au plus général : le premier texte qui précise l'animal ou la taille tranche.
  const niveaux = [citation, intertitre, libelle, rubrique].map(plat);
  for (const famille of FAMILLES) {
    const attendues = valeursDe(famille, voulu);
    if (!attendues.length) continue;
    const dit = niveaux.map((t) => valeursDe(famille, t)).find((v) => v.length);
    if (dit && !dit.some((v) => attendues.includes(v))) return 'autre';
  }
  const preuve = plat([citation, intertitre, rubrique].join(' '));
  const mots = voulu.split(/[^a-z0-9]+/).filter((m) => m && !VIDES.has(m));
  const present = (m) => new RegExp(`\\b${m.slice(0, 5)}`).test(preuve);
  return mots.length && mots.every(present) ? 'probable' : 'a_confirmer';
}
