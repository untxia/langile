import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ouvrir, chargerPilote } from '../src/db.mjs';
import { proposerChantier, ajouterArticle, articlesDuChantier, chercherChantier, sourcesDuChantier, optionsArticle,
  choisir, retirer, selection, nomArticle } from '../src/proposition.mjs';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Réponses FICTIVES du modèle et du moteur de recherche : aucune requête réelle.
test('Langile propose, cherche, et seul un prix validé peut être choisi', async () => {
  const db = ouvrir(path.join(mkdtempSync(path.join(tmpdir(), 'lg-')), 't.db'));
  for (const f of ['pilote.json', 'metiers-artisans.json']) chargerPilote(db, path.join(racine, 'data', f));
  const parpaing = db.prepare("SELECT p.id FROM prestations p JOIN metiers m ON m.id = p.metier_id WHERE m.nom = 'Maçon' AND p.nom = 'Parpaing'").get().id;
  const vraiFetch = globalThis.fetch;
  const requetes = [];
  globalThis.fetch = async (adresse) => {
    const u = new URL(String(adresse));
    if (u.pathname === '/api/chat') return Response.json({ message: { content: JSON.stringify({
      articles: [{ n: parpaing, raison: 'mur' }, { n: 999999, raison: 'inventé' }],
      autres: [{ nom: 'Truelle', genre: 'materiel', metier: 'Maçon', raison: 'pose' },
        { nom: 'Colle à 12 €', genre: 'materiau', metier: 'Maçon', raison: 'x' }],
      questions: ['Quelle longueur de mur ?'] }) } });
    requetes.push(u.searchParams.get('q'));
    return Response.json({ results: [{ url: `https://exemple.test/${requetes.length}`, title: 'Page fictive' }] });
  };
  try {
    const r = await proposerChantier(db, 'maçon', 'Monter un mur de clôture en parpaings');
    assert.equal(r.ignores, 2);
    assert.deepEqual(r.questions, ['Quelle longueur de mur ?']);
    await chercherChantier(db, r.id, { pause: async () => {} });
    const [mur, truelle] = articlesDuChantier(db, r.id);
    assert.deepEqual([mur.article, mur.origine, truelle.article, truelle.origine], ['Parpaing', 'catalogue', 'Truelle', 'suggestion']);
    assert.equal(sourcesDuChantier(db, r.id).length, 2);
    // Une page non approuvée ne donne aucune option.
    assert.equal(optionsArticle(db, mur.prestation_id).length, 0);

    const source = db.prepare('SELECT id FROM sources WHERE prestation_id = ?').get(mur.prestation_id).id;
    db.prepare("UPDATE sources SET statut = 'approuvee' WHERE id = ?").run(source);
    const donnee = Number(db.prepare(`INSERT INTO donnees (source_id, type, libelle, montant_min, montant_max, unite, taxe, citation, collectee_le)
      VALUES (?, 'prix_materiau', 'Parpaing fictif', 1.1, 1.1, 'unité', 'TTC', 'fictif', '2026-01-01T00:00:00Z')`).run(source).lastInsertRowid);
    assert.throws(() => choisir(db, mur.id, donnee, 3), /valider/);
    db.prepare("UPDATE donnees SET statut = 'validee' WHERE id = ?").run(donnee);
    assert.throws(() => choisir(db, truelle.id, donnee), /options/);
    assert.throws(() => choisir(db, mur.id, donnee, -1), /Quantité/);
    choisir(db, mur.id, donnee, 3);
    const [ligne, autre] = selection(db, r.id);
    assert.deepEqual([ligne.etat, ligne.cout_min, ligne.taxe, autre.etat], ['brouillon', 3.3, 'TTC', 'à choisir']);
    // Un prix rejeté après coup ne reste pas dans la sélection.
    db.prepare("UPDATE donnees SET statut = 'rejetee' WHERE id = ?").run(donnee);
    assert.equal(selection(db, r.id)[0].etat, 'à choisir');

    retirer(db, truelle.id);
    assert.equal(articlesDuChantier(db, r.id).length, 1);
    ajouterArticle(db, r.id, 'Maçon', 'materiau', 'Parpaing 20x20x50');
    await chercherChantier(db, r.id, { pause: async () => {} });
    assert.equal(requetes.at(-1), 'prix Parpaing 20x20x50 fournisseur France');
    assert.throws(() => ajouterArticle(db, r.id, 'Maçon', 'materiau', 'voir www.exemple.test'));
    assert.equal(nomArticle('Masse 5 kg'), 'Masse 5 kg');
  } finally { globalThis.fetch = vraiFetch; }
});
