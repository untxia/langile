// Contrôles sans IA : une donnée n'est gardée que si la page la contient vraiment.
export const normaliser = (s) => String(s).normalize('NFKC').replace(/’/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();

export function montantsDe(texte) {
  const trouves = normaliser(texte).match(/(?<![\d.,])\d{1,3}(?:[ .]\d{3})+(?:,\d{1,2})?(?!\d)|\d+(?:[.,]\d{1,2})?/g) || [];
  return trouves.map((n) => (/^\d{1,3}(?:[ .]\d{3})+(?:,\d{1,2})?$/.test(n)
    ? Number(n.replace(/[ .]/g, '').replace(',', '.'))
    : Number(n.replace(',', '.'))));
}

/** Prix en euros d'un texte, avec leur place dans le texte normalisé. */
export function positionsEuros(texte) {
  const N = String.raw`(?:\d{1,3}(?:[ .]\d{3})+(?:,\d{1,2})?(?!\d)|\d+(?:[.,]\d{1,2})?)`;
  const E = String.raw`(?:€|euros?\b)`;
  const re = new RegExp(`(?<![\\d.,])(?:${N}\\s*(?:${E})?\\s*(?:à|-|–|et)\\s*)?${N}\\s*${E}|€\\s*${N}`, 'g');
  return [...normaliser(texte).matchAll(re)]
    .map((m) => ({ debut: m.index, fin: m.index + m[0].length, montants: montantsDe(m[0]) }));
}

/** Montants réellement rattachés à des euros (« 12 € », « de 10 à 15 € »). */
export const montantsEnEuros = (texte) => positionsEuros(texte).flatMap((p) => p.montants);

/** Positions (dans la page normalisée) où la citation apparaît sans couper un nombre en deux. */
export function positionsCitation(citation, page) {
  const c = normaliser(citation), p = normaliser(page);
  const positions = [];
  if (!c) return positions;
  for (let i = p.indexOf(c); i !== -1; i = p.indexOf(c, i + 1)) {
    const coupeAvant = /^\d/.test(c) && /\d[ .,]?$/.test(p.slice(0, i));
    const coupeApres = /\d$/.test(c) && /^[ .,]?\d/.test(p.slice(i + c.length));
    if (!coupeAvant && !coupeApres) positions.push(i);
  }
  return positions;
}

export const citationPresente = (citation, page) => positionsCitation(citation, page).length > 0;

function taxeDe(citation) {
  const ht = /(?<![a-zà-ÿ])h\.?t\.?(?![a-zà-ÿ])|hors taxes?/i.test(citation);
  const ttc = /(?<![a-zà-ÿ])t\.?t\.?c\.?(?![a-zà-ÿ])|toutes taxes/i.test(citation);
  return ht && !ttc ? 'HT' : ttc && !ht ? 'TTC' : 'inconnue';
}

export const TYPES = ['prix_prestation', 'prix_materiau', 'taux_horaire'];
export const UNITES = ['m²', 'ml', 'm³', 'heure', 'jour', 'unité', 'forfait', 'kg', 'litre', 'inconnue'];

// Écritures qui désignent chaque unité (texte déjà normalisé : « m² » devient « m2 »).
const MOTS_UNITE = {
  'm²': 'm2|mètres? carrés?', ml: 'ml|mètres? linéaires?', 'm³': 'm3|mètres? cubes?', heure: 'h|heures?',
  jour: 'jours?|journées?', 'unité': 'unités?|pièce', kg: 'kg|kilos?', litre: 'l|litres?',
};

/** L'unité du modèle n'est gardée que si la citation la rattache aux montants retenus, pas à un autre prix. */
export function uniteDe(proposee, citation, min, max) {
  const c = normaliser(citation);
  // Chaque « nombre + € », avec ce qui le suit et ce qui le précède depuis le prix précédent.
  const prix = [...c.matchAll(/(\d{1,3}(?:[ .]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:€|euros?)/g)]
    .map((m) => ({ valeur: montantsDe(m[1])[0], debut: m.index, fin: m.index + m[0].length }));
  const suite = (re) => prix.some((p) => p.valeur === max && re.test(c.slice(p.fin)));
  const avant = (re) => prix.some((p, i) => {
    if (p.valeur !== min && p.valeur !== max) return false;
    // Dans une fourchette « 35 € à 65 € », le mot placé avant 35 vaut aussi pour 65.
    let j = i;
    while (j > 0 && /^\s*(?:à|-|–|et)\s*$/.test(c.slice(prix[j - 1].fin, prix[j].debut))) j--;
    return re.test(c.slice(j > 0 ? prix[j - 1].fin : 0, prix[j].debut));
  });
  const DEBUT = String.raw`^\s*(?:(?:ht|ttc)\s*)?`;
  const mots = Object.hasOwn(MOTS_UNITE, proposee) ? MOTS_UNITE[proposee] : null;
  if (mots) {
    if (suite(new RegExp(String.raw`${DEBUT}(?:/|par |le |la |l'|au |du |de l'|à l')\s*(?:${mots})(?![a-zà-ÿ0-9])`))) return proposee;
    if (proposee === 'heure' && avant(/(?:tarif|taux|prix) horaire/)) return 'heure';
  }
  return suite(new RegExp(String.raw`${DEBUT}(?:par |/\s*)(?:intervention|passage)`)) || avant(/forfait/) ? 'forfait' : 'inconnue';
}

// Ce qu'une entreprise paie ou gagne n'est pas un prix à mettre sur un devis.
const PAS_UN_PRIX_CLIENT = /\bmarge|coût de revient|salari[ée]|salaire|amortissement|charges totales|bénéfice/;

export function controler(brut, textePage) {
  const refus = (raison) => ({ ok: false, raison });
  if (!brut || typeof brut !== 'object') return refus('format');
  let citation = String(brut.citation ?? '').trim();
  const libelle = String(brut.libelle ?? '').trim().slice(0, 200);
  const min = Number(brut.montant_min), max = Number(brut.montant_max);
  if (!libelle || !TYPES.includes(brut.type)) return refus('libellé ou type');
  if (citation.length < 5 || citation.length > 400) return refus('citation absente ou trop longue');
  if (!citationPresente(citation, textePage)) {
    // Le modèle change parfois la ponctuation finale (« 50€, » pour « 50€. ») : seule celle-ci est retirée.
    citation = citation.replace(/[\s,;.:]+$/, '');
    if (citation.length < 5 || !citationPresente(citation, textePage)) return refus('citation introuvable dans la page');
  }
  if (!/€|\beuros?\b/i.test(citation)) return refus('pas de montant en euros dans la citation');
  if (!(min > 0 && max >= min && max < 1_000_000)) return refus('montants incohérents');
  const presents = montantsEnEuros(citation);
  if (!presents.includes(min) || !presents.includes(max)) return refus('montant non rattaché à des euros dans la citation');
  if (PAS_UN_PRIX_CLIENT.test(normaliser(citation))) return refus('coût ou marge, pas un prix client');
  const unite = uniteDe(brut.unite, citation, min, max);
  const zone = String(brut.zone ?? '').trim();
  return {
    ok: true,
    donnee: {
      // Un taux horaire sans prix à l'heure vérifié est reclassé.
      type: brut.type === 'taux_horaire' && unite !== 'heure' ? 'prix_prestation' : brut.type, libelle, montant_min: min, montant_max: max,
      unite,
      // HT/TTC n'est jamais déduit ; la zone doit être écrite dans la page.
      taxe: taxeDe(citation),
      zone: zone && normaliser(textePage).includes(normaliser(zone)) ? zone.slice(0, 100) : null,
      citation,
    },
  };
}
