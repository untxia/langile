// Tarif d'un fournisseur (export CSV de l'espace pro de l'artisan) → commandes préparées par magasin.
// Données privées de l'artisan : elles restent dans ChantierBot. Rien n'est commandé ni envoyé.
const plat = (s) => String(s ?? '').normalize('NFKD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
const AGE_STOCK_MAX_H = 24;

function decouperCsv(texte, separateur) {
  const lignes = [];
  let ligne = [], cellule = '', guillemets = false;
  const finCellule = () => { ligne.push(cellule.trim()); cellule = ''; };
  const finLigne = () => { finCellule(); if (ligne.some(Boolean)) lignes.push(ligne); ligne = []; };
  const t = texte.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (guillemets) {
      if (c !== '"') cellule += c;
      else if (t[i + 1] === '"') { cellule += '"'; i++; } else guillemets = false;
    } else if (c === '"' && !cellule.trim()) { cellule = ''; guillemets = true; }
    else if (c === separateur) finCellule();
    else if (c === '\n') finLigne();
    else if (c !== '\r') cellule += c;
  }
  if (guillemets) throw new Error('CSV invalide : guillemet non fermé');
  finLigne();
  return lignes;
}

/** « 1 234,50 € » → 1234.5 ; null si l'écriture est ambiguë (« 1.234 », « 1,234.50 »). */
export function lireNombre(s) {
  const t = String(s ?? '').replace(/[\s  €]/g, '');
  return /^\d+(,\d{1,4}|\.\d{1,2}|\.\d{4})?$/.test(t) ? Number(t.replace(',', '.')) : null;
}

const dateIso = (s, quoi) => {
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(s)) || Number.isNaN(Date.parse(s))) throw new Error(`${quoi} : date AAAA-MM-JJ attendue`);
  return s;
};

/**
 * colonnes : noms d'en-tête du fichier du fournisseur, par exemple
 * { reference: 'Ref', designation: 'Libellé', prix: 'Prix net HT', unite: 'UV', ean: 'EAN', stock: 'Stock' }.
 * options : { fournisseur, taxe: 'HT'|'TTC', date (du tarif), agence?, stockReleveLe? }
 */
export function lireTarif(texte, colonnes, { fournisseur, taxe, date, agence = null, stockReleveLe = null, separateur = ';' }) {
  if (!fournisseur) throw new Error('Nom du fournisseur obligatoire');
  if (taxe !== 'HT' && taxe !== 'TTC') throw new Error('Indique si les prix sont HT ou TTC');
  dateIso(date, 'Date du tarif');
  if (colonnes.stock && !(agence && stockReleveLe)) throw new Error('Un stock demande une agence et la date du relevé');
  if (stockReleveLe) dateIso(stockReleveLe, 'Relevé de stock');
  const [entetes, ...lignes] = decouperCsv(texte, separateur);
  const place = {};
  for (const champ of ['reference', 'designation', 'prix', 'unite', 'ean', 'stock']) {
    if (!colonnes[champ]) {
      if (champ === 'ean' || champ === 'stock') continue;
      throw new Error(`Colonne « ${champ} » à indiquer`);
    }
    place[champ] = (entetes ?? []).findIndex((e) => plat(e) === plat(colonnes[champ]));
    if (place[champ] < 0) throw new Error(`Colonne absente du fichier : ${colonnes[champ]}`);
  }
  const articles = new Map(), erreurs = [], doublons = new Set();
  lignes.forEach((l, i) => {
    const lu = (champ) => (champ in place ? l[place[champ]] ?? '' : '');
    const erreur = (raison) => erreurs.push({ ligne: i + 2, raison });
    const reference = lu('reference'), prix = lireNombre(lu('prix'));
    if (!reference || !lu('designation') || !lu('unite')) return erreur('référence, désignation ou unité vide');
    if (!(prix > 0)) return erreur('prix illisible ou nul');
    if (articles.has(reference) || doublons.has(reference)) {
      // Deux lignes pour une référence : aucune n'est choisie.
      doublons.add(reference);
      articles.delete(reference);
      return erreur('référence en double : toutes ses lignes sont écartées');
    }
    // Stock vide ou illisible = inconnu, jamais zéro.
    const stock = lu('stock') === '' ? null : lireNombre(lu('stock'));
    articles.set(reference, { fournisseur, reference, designation: lu('designation'), unite_vente: lu('unite'), ean: lu('ean') || null,
      prix, taxe, date_tarif: date, agence, stock, stock_releve_le: stock === null ? null : stockReleveLe });
  });
  return { articles: [...articles.values()], erreurs };
}

/** Propose des articles proches par les mots. Ce n'est PAS une correspondance : l'artisan doit confirmer. */
export function proposerArticles(besoin, catalogue, maximum = 5) {
  const mots = plat(besoin).split(/[^a-z0-9]+/).filter((m) => m.length > 2);
  return catalogue.map((a) => ({ a, score: mots.filter((m) => plat(a.designation).includes(m.slice(0, 6))).length }))
    .filter((x) => x.score).sort((x, y) => y.score - x.score).slice(0, maximum).map((x) => x.a);
}

function etatStock(article, aCommander, maintenant) {
  if (article.stock === null) return { etat: 'inconnu' };
  const age = (maintenant - Date.parse(article.stock_releve_le)) / 3_600_000;
  const releve = { agence: article.agence, quantite: article.stock, releve_le: article.stock_releve_le };
  if (!(age <= AGE_STOCK_MAX_H && age >= -24)) return { etat: 'relevé ancien : à reconfirmer', ...releve };
  return { etat: article.stock >= aCommander ? 'suffisant au relevé' : 'insuffisant au relevé', ...releve };
}

/**
 * lignes : liste.lignes de construireListeAchats.
 * choix : ce que l'artisan a confirmé :
 *   [{ article, unite, fournisseur, reference, contenance }] — contenance = quantité (dans l'unité du besoin) par unité vendue.
 */
export function preparerCommandes({ lignes, catalogue, choix, maintenant = Date.now() }) {
  const parFournisseur = new Map(), aTraiter = [];
  const demandes = new Map();
  for (const l of lignes) {
    // Ce qu'il reste à couvrir après le stock de l'artisan ; l'arrondi se fait sur l'unité réellement vendue.
    const reste = Number((l.besoin - l.pris_en_stock).toFixed(3));
    if (!(reste > 0)) continue;
    const k = `${plat(l.article)}|${l.unite}`;
    demandes.set(k, { article: l.article, unite: l.unite, reste: Number(((demandes.get(k)?.reste ?? 0) + reste).toFixed(3)) });
  }
  for (const [k, d] of demandes) {
    const retenus = choix.filter((c) => `${plat(c.article)}|${c.unite}` === k);
    const signaler = (raison) => aTraiter.push({ article: d.article, unite: d.unite, quantite: d.reste, raison });
    if (retenus.length !== 1) {
      signaler(retenus.length ? 'plusieurs références choisies : n\'en garder qu\'une' : 'aucune référence confirmée par l\'artisan');
      continue;
    }
    const [c] = retenus;
    if (!(Number.isFinite(c.contenance) && c.contenance > 0)) { signaler('contenance par unité vendue à indiquer'); continue; }
    const trouves = catalogue.filter((a) => a.fournisseur === c.fournisseur && a.reference === c.reference);
    if (trouves.length !== 1) { signaler(trouves.length ? 'référence présente dans plusieurs tarifs : n\'en charger qu\'un' : 'référence absente du tarif'); continue; }
    const [a] = trouves;
    const nombre = Math.ceil(d.reste / c.contenance - 1e-9);
    const cout = Math.round((nombre * a.prix + Number.EPSILON) * 100) / 100;
    const commande = parFournisseur.get(a.fournisseur) ?? { fournisseur: a.fournisseur, lignes: [], totaux: {} };
    commande.lignes.push({ article: d.article, besoin: d.reste, unite: d.unite, reference: a.reference, ean: a.ean, designation: a.designation,
      unite_vente: a.unite_vente, nombre, prix_unite_vente: a.prix, taxe: a.taxe, cout, date_tarif: a.date_tarif, stock: etatStock(a, nombre, maintenant) });
    commande.totaux[a.taxe] = Math.round(((commande.totaux[a.taxe] ?? 0) + cout) * 100) / 100;
    parFournisseur.set(a.fournisseur, commande);
  }
  return {
    statut: 'brouillon', commandes: [...parFournisseur.values()], a_traiter: aTraiter,
    avertissement: 'Rien n\'est commandé. Prix et stocks datent du fichier ou du relevé : à reconfirmer auprès du magasin. Frais de livraison non compris.',
  };
}
