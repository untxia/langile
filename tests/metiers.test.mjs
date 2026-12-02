import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ouvrir, chargerPilote } from '../src/db.mjs';
import { UNITES } from '../src/verif.mjs';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fichier = (f) => path.join(racine, 'data', f);

test('liste de métiers : noms et unités seulement, aucun prix, chargement sans doublon', () => {
  const { metiers } = JSON.parse(readFileSync(fichier('metiers-artisans.json'), 'utf8'));
  assert.equal(new Set(metiers.map((m) => m.nom)).size, metiers.length);
  for (const m of metiers) {
    for (const ligne of [...m.prestations, ...m.materiaux, ...m.materiel]) {
      assert.equal(ligne.length, 2, `${m.nom} : ${ligne}`);
      assert.ok(UNITES.includes(ligne[1]), `${m.nom} : unité ${ligne[1]}`);
      assert.doesNotMatch(ligne[0], /€|\beuros?\b/i);
    }
  }
  const db = ouvrir(path.join(mkdtempSync(path.join(tmpdir(), 'lg-')), 't.db'));
  const charger = () => ['pilote.json', 'metiers-artisans.json'].forEach((f) => chargerPilote(db, fichier(f)));
  const compte = () => db.prepare('SELECT (SELECT count(*) FROM metiers) m, (SELECT count(*) FROM prestations) p').get();
  charger();
  const avant = compte();
  charger();
  assert.deepEqual(compte(), avant);
  assert.equal(avant.m, metiers.length);
  assert.equal(db.prepare('SELECT nom FROM prestations WHERE id = 1').get().nom, 'Tonte de pelouse');
  const vides = db.prepare(`SELECT nom FROM metiers m WHERE NOT EXISTS (SELECT 1 FROM prestations p WHERE p.metier_id = m.id AND p.genre = 'prestation')
    OR NOT EXISTS (SELECT 1 FROM prestations p WHERE p.metier_id = m.id AND p.genre = 'materiau')`).all();
  assert.deepEqual(vides, []);
});
