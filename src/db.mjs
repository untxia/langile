import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS metiers (
  id INTEGER PRIMARY KEY, nom TEXT NOT NULL UNIQUE, code_nafa TEXT, origine TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS prestations (
  id INTEGER PRIMARY KEY, metier_id INTEGER NOT NULL REFERENCES metiers(id),
  nom TEXT NOT NULL, unite TEXT, derniere_recherche TEXT,
  genre TEXT NOT NULL DEFAULT 'prestation' CHECK (genre IN ('prestation','materiau','materiel')), UNIQUE(metier_id, nom));
CREATE TABLE IF NOT EXISTS sources (
  id INTEGER PRIMARY KEY, prestation_id INTEGER NOT NULL REFERENCES prestations(id),
  url TEXT NOT NULL, titre TEXT,
  statut TEXT NOT NULL DEFAULT 'a_valider' CHECK (statut IN ('a_valider','approuvee','refusee')),
  traitee_le TEXT, erreur TEXT, UNIQUE(prestation_id, url));
CREATE TABLE IF NOT EXISTS donnees (
  id INTEGER PRIMARY KEY, source_id INTEGER NOT NULL REFERENCES sources(id),
  type TEXT NOT NULL CHECK (type IN ('prix_prestation','prix_materiau','taux_horaire')),
  libelle TEXT NOT NULL, montant_min REAL NOT NULL, montant_max REAL NOT NULL, unite TEXT NOT NULL,
  taxe TEXT NOT NULL CHECK (taxe IN ('HT','TTC','inconnue')), zone TEXT,
  citation TEXT NOT NULL, collectee_le TEXT NOT NULL,
  statut TEXT NOT NULL DEFAULT 'a_verifier' CHECK (statut IN ('a_verifier','validee','rejetee')),
  UNIQUE(source_id, type, libelle, montant_min, montant_max, unite));
CREATE TABLE IF NOT EXISTS rejets (
  id INTEGER PRIMARY KEY, source_id INTEGER NOT NULL REFERENCES sources(id), raison TEXT NOT NULL,
  montants TEXT, citation TEXT, collectee_le TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ratios (
  id INTEGER PRIMARY KEY, ouvrage_id INTEGER NOT NULL REFERENCES prestations(id),
  article_id INTEGER NOT NULL REFERENCES prestations(id),
  quantite REAL NOT NULL CHECK (quantite > 0), perte_pct REAL NOT NULL DEFAULT 0 CHECK (perte_pct BETWEEN 0 AND 100),
  conditionnement REAL CHECK (conditionnement > 0), source TEXT NOT NULL, citation TEXT NOT NULL,
  statut TEXT NOT NULL DEFAULT 'a_verifier' CHECK (statut IN ('a_verifier','validee','rejetee')),
  UNIQUE(ouvrage_id, article_id, source));
CREATE TABLE IF NOT EXISTS chantiers (id INTEGER PRIMARY KEY, description TEXT NOT NULL, cree_le TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS chantier_articles (
  id INTEGER PRIMARY KEY, chantier_id INTEGER NOT NULL REFERENCES chantiers(id),
  prestation_id INTEGER NOT NULL REFERENCES prestations(id),
  origine TEXT NOT NULL CHECK (origine IN ('catalogue','suggestion','ajout')), justification TEXT,
  donnee_id INTEGER REFERENCES donnees(id) ON DELETE SET NULL, quantite REAL CHECK (quantite > 0),
  retire INTEGER NOT NULL DEFAULT 0, UNIQUE(chantier_id, prestation_id));
`;

// Colonnes ajoutées depuis la première version : les bases existantes sont mises à niveau.
const AJOUTS = {
  prestations: { genre: "TEXT NOT NULL DEFAULT 'prestation' CHECK (genre IN ('prestation','materiau','materiel'))" },
  donnees: { rubrique: 'TEXT', intertitre: 'TEXT', mention_date: 'TEXT', alerte: 'TEXT', correspondance: 'TEXT' },
};

function mettreANiveau(db) {
  for (const [table, colonnes] of Object.entries(AJOUTS)) {
    const presentes = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const [nom, definition] of Object.entries(colonnes)) {
      if (!presentes.has(nom)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${nom} ${definition}`);
    }
  }
}

export function ouvrir(chemin) {
  mkdirSync(path.dirname(chemin), { recursive: true });
  const db = new DatabaseSync(chemin);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  mettreANiveau(db);
  return db;
}

export function ajouterMetier(db, nom, code, origine) {
  db.prepare('INSERT OR IGNORE INTO metiers (nom, code_nafa, origine) VALUES (?, ?, ?)').run(nom, code || null, origine);
  return db.prepare('SELECT id FROM metiers WHERE nom = ?').get(nom).id;
}

export function ajouterPrestation(db, metierId, nom, unite, genre = 'prestation') {
  db.prepare('INSERT OR IGNORE INTO prestations (metier_id, nom, unite, genre) VALUES (?, ?, ?, ?)').run(metierId, nom, unite || null, genre);
}

export function chargerPilote(db, fichier) {
  for (const m of JSON.parse(readFileSync(fichier, 'utf8')).metiers) {
    const id = ajouterMetier(db, m.nom, null, 'pilote');
    for (const [nom, unite] of m.prestations) ajouterPrestation(db, id, nom, unite);
    for (const [nom, unite] of m.materiaux ?? []) ajouterPrestation(db, id, nom, unite, 'materiau');
    for (const [nom, unite] of m.materiel ?? []) ajouterPrestation(db, id, nom, unite, 'materiel');
  }
}

/** CSV avec séparateur point-virgule et en-tête : code;libelle */
export function importerCatalogue(db, texte) {
  const lignes = texte.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lignes.shift()?.trim().toLowerCase() !== 'code;libelle') throw new Error('En-tête attendu : code;libelle');
  let ajoutes = 0;
  db.exec('BEGIN');
  try {
    for (const ligne of lignes) {
      const i = ligne.indexOf(';');
      const code = ligne.slice(0, i).trim();
      const nom = ligne.slice(i + 1).trim().replace(/^"(.*)"$/, '$1').replace(/""/g, '"');
      if (i < 1 || !code || !nom) throw new Error(`Ligne invalide : ${ligne}`);
      if (db.prepare('SELECT 1 FROM metiers WHERE code_nafa = ?').get(code)) continue;
      ajouterMetier(db, `${nom} [${code}]`, code, 'catalogue');
      ajoutes++;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return ajoutes;
}
