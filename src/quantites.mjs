// Quantités de matériaux et de matériel : calculées par le code à partir de règles sourcées et validées.
import { ajouterPrestation } from './db.mjs';
import { montantsDe } from './verif.mjs';

export const ENTETE_RATIOS = 'metier;ouvrage;article;categorie;unite_article;quantite_par_unite;perte_pct;conditionnement;source;citation';
const CATEGORIES = ['materiau', 'materiel'];

function colonnes(ligne) {
  const cellules = [];
  let courante = '', guillemets = false;
  for (let i = 0; i < ligne.length; i++) {
    const c = ligne[i];
    if (guillemets) {
      if (c !== '"') courante += c;
      else if (ligne[i + 1] === '"') { courante += '"'; i++; }
      else guillemets = false;
    } else if (c === '"' && !courante) guillemets = true;
    else if (c === ';') { cellules.push(courante.trim()); courante = ''; }
    else courante += c;
  }
  cellules.push(courante.trim());
  return cellules;
}

const nombre = (s) => (s === '' ? null : Number(s.replace(',', '.')));

/** Tout ou rien : une ligne invalide annule l'import entier. Les règles arrivent « à vérifier ». */
export function importerRatios(db, texte) {
  const lignes = texte.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lignes.shift()?.trim().toLowerCase() !== ENTETE_RATIOS) throw new Error(`En-tête attendu : ${ENTETE_RATIOS}`);
  let ajoutes = 0;
  db.exec('BEGIN');
  try {
    for (const ligne of lignes) {
      const erreur = (raison) => new Error(`${raison} — ligne : ${ligne}`);
      const cellules = colonnes(ligne);
      if (cellules.length !== 10) throw erreur('10 colonnes attendues');
      const [metier, ouvrage, article, categorie, unite, q, perte, cond, source, citation] = cellules;
      const quantite = nombre(q), perte_pct = nombre(perte) ?? 0, conditionnement = nombre(cond);
      if (!CATEGORIES.includes(categorie)) throw erreur('categorie : materiau ou materiel');
      if (!article || !unite) throw erreur('article et unité obligatoires');
      if (!source || !citation) throw erreur('source et citation obligatoires');
      if (!(quantite > 0) || !(perte_pct >= 0 && perte_pct <= 100)) throw erreur('quantité ou perte incorrecte');
      if (conditionnement !== null && !(conditionnement > 0)) throw erreur('conditionnement incorrect');
      if (!montantsDe(citation).includes(quantite)) throw erreur('la quantité doit figurer dans la citation');
      const o = db.prepare(`SELECT p.id, p.metier_id FROM prestations p JOIN metiers m ON m.id = p.metier_id
        WHERE m.nom = ? AND p.nom = ? AND p.genre = 'prestation'`).get(metier, ouvrage);
      if (!o) throw erreur('ouvrage inconnu pour ce métier');
      ajouterPrestation(db, o.metier_id, article, unite, categorie);
      const a = db.prepare('SELECT id, unite, genre FROM prestations WHERE metier_id = ? AND nom = ?').get(o.metier_id, article);
      if (a.genre === 'prestation' || a.unite !== unite) throw erreur('article déjà connu avec une autre unité ou un autre genre');
      ajoutes += db.prepare(`INSERT OR IGNORE INTO ratios (ouvrage_id, article_id, quantite, perte_pct, conditionnement, source, citation)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(o.id, a.id, quantite, perte_pct, conditionnement, source, citation).changes;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return ajoutes;
}

export const arrondirAuConditionnement = (quantite, pas) => (pas
  ? Number((Math.ceil(quantite / pas - 1e-9) * pas).toFixed(3))
  : Number(quantite.toFixed(3)));

/**
 * Besoins pour [{ ouvrage_id, quantite }], à partir des seules règles validées.
 * Si plusieurs règles validées se concurrencent, rien n'est additionné ni choisi : c'est signalé.
 */
export function calculerBesoins(db, demandes) {
  const cumul = new Map(), manquants = [], conflits = [];
  for (const d of demandes) {
    if (!(Number.isFinite(d.quantite) && d.quantite > 0 && d.quantite <= 1_000_000)) throw new Error('Quantité incorrecte');
    const ouvrage = db.prepare("SELECT id, nom, unite FROM prestations WHERE id = ? AND genre = 'prestation'").get(d.ouvrage_id);
    if (!ouvrage) throw new Error('Ouvrage inconnu');
    const regles = db.prepare(`SELECT r.*, a.nom AS article, a.unite AS unite_article, a.genre AS categorie FROM ratios r
      JOIN prestations a ON a.id = r.article_id WHERE r.ouvrage_id = ? AND r.statut = 'validee' ORDER BY r.id`).all(ouvrage.id);
    if (!regles.length) manquants.push({ ouvrage: ouvrage.nom, raison: 'aucune règle de quantité validée' });
    for (const article of new Set(regles.map((r) => r.article_id))) {
      const choix = regles.filter((r) => r.article_id === article);
      if (choix.length > 1) {
        conflits.push({ ouvrage: ouvrage.nom, article: choix[0].article, regles: choix.map((r) => r.id) });
        continue;
      }
      const r = choix[0];
      const cle = `${article}|${r.conditionnement ?? ''}`;
      const ligne = cumul.get(cle) ?? { article: r.article, categorie: r.categorie, unite: r.unite_article,
        quantite_exacte: 0, conditionnement: r.conditionnement, regles: [] };
      ligne.quantite_exacte += d.quantite * r.quantite * (1 + r.perte_pct / 100);
      ligne.regles.push({ id: r.id, ouvrage: ouvrage.nom, source: r.source, citation: r.citation });
      cumul.set(cle, ligne);
    }
  }
  const besoins = [...cumul.values()].map((l) => ({ ...l, quantite_exacte: Number(l.quantite_exacte.toFixed(3)),
    quantite_a_prevoir: arrondirAuConditionnement(l.quantite_exacte, l.conditionnement) }));
  // Les règles validées ne couvrent pas forcément tous les articles d'un ouvrage.
  return { besoins, manquants, conflits, complet: false, avertissement: 'Liste limitée aux règles enregistrées : à contrôler par l\'artisan.' };
}
