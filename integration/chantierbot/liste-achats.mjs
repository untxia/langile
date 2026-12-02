// Liste d'achats : besoins − stock, chiffrés d'abord avec les prix de l'artisan, sinon les prix validés de Langile.
const cle = (article) => String(article).normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
const arrondi = (x) => Number(x.toFixed(3));
const centimes = (x) => Math.round((x + Number.EPSILON) * 100);

function stockPositif(x, quoi) {
  if (!(Number.isFinite(x) && x >= 0)) throw new Error(`${quoi} incorrect`);
  return x;
}

function chercherPrix(article, unite, prixArtisan, prixLangile) {
  const miens = prixArtisan.filter((p) => cle(p.article) === cle(article) && p.unite === unite);
  if (miens.length > 1) return { raison: 'plusieurs prix artisan pour cet article : à départager' };
  if (miens.length === 1) {
    const [p] = miens;
    stockPositif(p.montant, 'Prix artisan');
    return { origine: 'artisan', min: p.montant, max: p.montant, taxe: p.taxe, sources: [] };
  }
  // « prestation » est le nom de l'article dans la réponse de /v1/prix.
  const trouves = prixLangile.filter((p) => p.statut === 'validee' && p.genre !== 'prestation'
    && cle(p.prestation) === cle(article) && p.unite === unite);
  if (!trouves.length) return { raison: 'aucun prix validé dans cette unité' };
  const taxes = new Set(trouves.map((p) => p.taxe));
  if (taxes.size > 1) return { raison: 'prix validés avec des mentions HT/TTC différentes' };
  return {
    origine: 'langile', min: Math.min(...trouves.map((p) => p.montant_min)), max: Math.max(...trouves.map((p) => p.montant_max)),
    taxe: [...taxes][0], sources: trouves.map((p) => ({ url: p.source, collectee_le: p.collectee_le, alerte: p.alerte ?? null })),
  };
}

/**
 * besoins : sortie « besoins » de Langile. stock : [{ article, unite, quantite }].
 * prixArtisan : [{ article, unite, montant, taxe: 'HT'|'TTC' }]. prixLangile : sortie « prix » de Langile.
 * Les prix sont par unité de l'article. Le résultat est toujours un BROUILLON, main-d'œuvre et marge non comprises.
 */
export function construireListeAchats({ besoins, stock = [], prixArtisan = [], prixLangile = [] }) {
  const totaux = {}, nonChiffres = [], alertes = [];
  const restant = new Map();
  for (const s of stock) {
    const k = `${cle(s.article)}|${s.unite}`;
    restant.set(k, (restant.get(k) ?? 0) + stockPositif(s.quantite, 'Stock'));
  }
  const lignes = besoins.map((b) => {
    stockPositif(b.quantite_exacte, 'Besoin');
    const k = `${cle(b.article)}|${b.unite}`;
    // Le stock utilisé est retiré : il ne sert pas deux fois si un article revient sur deux lignes.
    const pris = Math.min(restant.get(k) ?? 0, b.quantite_exacte);
    if (restant.has(k)) restant.set(k, restant.get(k) - pris);
    else if (stock.some((s) => cle(s.article) === cle(b.article))) alertes.push(`${b.article} : stock saisi dans une autre unité, non déduit`);
    const manque = arrondi(b.quantite_exacte - pris);
    const aAcheter = b.conditionnement ? arrondi(Math.ceil(manque / b.conditionnement - 1e-9) * b.conditionnement) : manque;
    const ligne = { article: b.article, categorie: b.categorie, unite: b.unite, besoin: b.quantite_exacte, pris_en_stock: arrondi(pris), a_acheter: aAcheter, prix: null, cout: null };
    if (!aAcheter) return ligne;
    const prix = chercherPrix(b.article, b.unite, prixArtisan, prixLangile);
    if (!prix.origine) {
      nonChiffres.push({ article: b.article, raison: prix.raison });
      return ligne;
    }
    ligne.prix = prix;
    ligne.cout = { min: centimes(aAcheter * prix.min) / 100, max: centimes(aAcheter * prix.max) / 100, taxe: prix.taxe };
    // HT et TTC ne sont jamais mélangés ; une taxe inconnue n'entre dans aucun total.
    if (prix.taxe !== 'HT' && prix.taxe !== 'TTC') {
      nonChiffres.push({ article: b.article, raison: 'HT/TTC inconnu : hors totaux' });
      return ligne;
    }
    const t = (totaux[prix.taxe] ??= { min: 0, max: 0 });
    t.min = (centimes(t.min) + centimes(ligne.cout.min)) / 100;
    t.max = (centimes(t.max) + centimes(ligne.cout.max)) / 100;
    return ligne;
  });
  return {
    statut: 'brouillon',
    lignes, totaux, non_chiffres: nonChiffres, alertes,
    totaux_complets: lignes.length > 0 && !nonChiffres.length && Object.keys(totaux).length <= 1,
    avertissement: 'Brouillon à valider par l\'artisan. Main-d\'œuvre, marge, TVA et articles sans règle non compris.',
  };
}
