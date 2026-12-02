import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { ouvrir, chargerPilote } from '../src/db.mjs';
import { htmlVersTexte, passagesAvecPrix } from '../src/texte.mjs';
import { contexteDe, titresDe, estIntertitre } from '../src/contexte.mjs';
import { correspondance } from '../src/correspondance.mjs';
import { ENTETE_RATIOS, importerRatios, calculerBesoins } from '../src/quantites.mjs';
import { creerServeur } from '../src/api.mjs';
import { construireListeAchats } from '../integration/chantierbot/liste-achats.mjs';
import { validerDemandeChantier } from '../integration/chantierbot/demande-chantier.mjs';
import { creerClientLangile } from '../integration/chantierbot/langile-client.mjs';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nouvelleBase = () => path.join(mkdtempSync(path.join(tmpdir(), 'lg-')), 't.db');

// Page fictive inspirée d'un tarif de salon : deux grilles côte à côte dans le temps.
const html = `<h2>Nos tarifs</h2><p>Petits chiens</p><ul><li>Bain retouches 20€ à 30€,</li><li>Tonte 40€.</li></ul>
<p>Chats</p><ul><li>Tonte seule 30€.</li></ul><h2>Tarifs à compter du 1er mars 2026</h2><p>Petits chiens</p>
<ul><li>Bain retouches 30€ à 55€,</li><li>Tonte 40€.</li></ul>`;

test('chaque prix garde sa rubrique, son intertitre et les alertes de date', () => {
  const complet = htmlVersTexte(html), titres = titresDe(html);
  const ancien = contexteDe('Bain retouches 20€ à 30€,', complet, titres);
  assert.deepEqual([ancien.rubrique, ancien.intertitre, ancien.mention_date], ['Nos tarifs', 'Petits chiens', null]);
  assert.match(ancien.alerte, /grille datée/);
  // Un intertitre sépare la date du prix : on ne l'attribue pas, l'alerte de page reste.
  const apres = contexteDe('Bain retouches 30€ à 55€,', complet, titres);
  assert.equal(apres.mention_date, null);
  assert.match(apres.alerte, /grille datée/);
  assert.equal(contexteDe('Tonte seule 30€.', complet, titres).intertitre, 'Chats');
  const double = contexteDe('Tonte 40€.', complet, titres);
  assert.equal(double.intertitre, null);
  assert.match(double.alerte, /plusieurs endroits/);
});

test('les intertitres restent dans le texte envoyé au modèle', () => {
  const t = 'Chats\n' + 'ligne\n'.repeat(6) + 'Tonte 30 €';
  assert.ok(passagesAvecPrix(t, 12000, (l) => l === 'Chats' && estIntertitre(l)).startsWith('Chats'));
});

test('un prix pour un autre animal ou une autre taille est mis à part', () => {
  const c = (citation, intertitre) => correspondance('Toilettage complet petit chien', { citation, intertitre, rubrique: 'Nos tarifs', libelle: '' });
  assert.equal(c('Tonte seule 30€.', 'Chats'), 'autre');
  assert.equal(c('Tonte 70€.', 'Chiens géants > 35 kg'), 'autre');
  assert.equal(c('Tonte 40€.', 'Petits chiens < 10 kg'), 'a_confirmer');
  assert.equal(c('Toilettage complet 45€', 'Petits chiens'), 'probable');
  assert.equal(correspondance('Tonte de pelouse', { citation: 'Déplacement : 10 €', libelle: 'frais' }), 'a_confirmer');
  assert.equal(correspondance('Tonte de pelouse', { citation: 'Tonte de pelouse : 1 € le m²', libelle: '' }), 'probable');
});

test('une ancienne base est mise à niveau sans perdre de données', () => {
  const chemin = nouvelleBase();
  const vieille = new DatabaseSync(chemin);
  vieille.exec(`CREATE TABLE metiers (id INTEGER PRIMARY KEY, nom TEXT NOT NULL UNIQUE, code_nafa TEXT, origine TEXT NOT NULL);
    CREATE TABLE prestations (id INTEGER PRIMARY KEY, metier_id INTEGER NOT NULL, nom TEXT NOT NULL, unite TEXT, derniere_recherche TEXT, UNIQUE(metier_id, nom));
    INSERT INTO metiers VALUES (1, 'Paysagiste', NULL, 'pilote'); INSERT INTO prestations VALUES (1, 1, 'Tonte de pelouse', 'm²', NULL);`);
  vieille.close();
  const db = ouvrir(chemin);
  chargerPilote(db, path.join(racine, 'data', 'pilote.json'));
  assert.equal(db.prepare('SELECT genre FROM prestations WHERE id = 1').get().genre, 'prestation');
  ouvrir(chemin).close();
});

// Quantités FICTIVES, pour les tests uniquement.
const ligne = (article, q, source, cond = '') => `Paysagiste;Engazonnement par semis;${article};materiau;kg;${q};10;${cond};${source};"essai : ${q} ; fictif"`;
const baseAvecRegles = () => {
  const chemin = nouvelleBase();
  const db = ouvrir(chemin);
  chargerPilote(db, path.join(racine, 'data', 'pilote.json'));
  importerRatios(db, [ENTETE_RATIOS, ligne('Semence de gazon', '2', 'test-A', '5')].join('\n'));
  const ouvrage = db.prepare("SELECT id FROM prestations WHERE nom = 'Engazonnement par semis'").get().id;
  return { chemin, db, ouvrage };
};

test('quantités : sourcées, inactives avant validation, arrondies au conditionnement, jamais additionnées en cas de conflit', () => {
  const { db, ouvrage } = baseAvecRegles();
  assert.equal(readFileSync(path.join(racine, 'data', 'modele-ratios.csv'), 'utf8').trim(), ENTETE_RATIOS);
  const sansPreuve = ligne('Semence de gazon', '2', 'test-X').replace('essai : 2', 'essai : 9');
  assert.throws(() => importerRatios(db, [ENTETE_RATIOS, ligne('Terreau neuf', '1', 'ok'), sansPreuve].join('\n')), /figurer dans la citation/);
  assert.equal(db.prepare("SELECT count(*) n FROM prestations WHERE nom = 'Terreau neuf'").get().n, 0);
  assert.equal(calculerBesoins(db, [{ ouvrage_id: ouvrage, quantite: 10 }]).besoins.length, 0);
  db.exec("UPDATE ratios SET statut = 'validee'");
  const r = calculerBesoins(db, [{ ouvrage_id: ouvrage, quantite: 10 }]);
  assert.deepEqual([r.besoins[0].quantite_exacte, r.besoins[0].quantite_a_prevoir], [22, 25]);
  importerRatios(db, [ENTETE_RATIOS, ligne('Semence de gazon', '3', 'test-B', '5')].join('\n'));
  db.exec("UPDATE ratios SET statut = 'validee'");
  const c = calculerBesoins(db, [{ ouvrage_id: ouvrage, quantite: 10 }]);
  assert.deepEqual([c.besoins.length, c.conflits.length], [0, 1]);
});

test('API : clé obligatoire, lecture seule, hôte contrôlé, prix non validés cachés', async (t) => {
  const { chemin, db } = baseAvecRegles();
  db.exec("INSERT INTO sources (prestation_id, url, statut) VALUES (1, 'https://exemple.test/a', 'approuvee')");
  const ajouter = db.prepare(`INSERT INTO donnees (source_id, type, libelle, montant_min, montant_max, unite, taxe, citation, collectee_le, statut, correspondance)
    VALUES (1, 'prix_prestation', ?, 1, 1, 'm²', 'inconnue', 'fictif', '2026-01-01', ?, ?)`);
  ajouter.run('valide', 'validee', 'probable');
  ajouter.run('attente', 'a_verifier', 'a_confirmer');
  ajouter.run('hors-sujet', 'a_verifier', 'autre');
  ajouter.run('rejete', 'rejetee', 'probable');
  db.close();
  const cle = 'c'.repeat(64);
  assert.throws(() => creerServeur({ db: null, cle: 'court' }));
  const lecture = new DatabaseSync(chemin, { readOnly: true });
  const serveur = creerServeur({ db: lecture, cle, parMinute: 12 });
  await new Promise((r) => serveur.listen(0, '127.0.0.1', r));
  t.after(() => { serveur.close(); lecture.close(); });
  const { port } = serveur.address();
  const appel = (chemin_, { method = 'GET', jeton = cle, host } = {}) => new Promise((resoudre, echouer) => {
    const q = request({ host: '127.0.0.1', port, path: chemin_, method, headers: { authorization: `Bearer ${jeton}`, ...(host && { host }) } }, (r) => {
      let s = '';
      r.on('data', (m) => { s += m; });
      r.on('end', () => resoudre({ code: r.statusCode, corps: JSON.parse(s), entetes: r.headers }));
    });
    q.on('error', echouer);
    q.end();
  });
  assert.equal((await appel('/v1/prix', { jeton: 'faux' })).code, 401);
  assert.equal((await appel('/v1/prix', { method: 'POST' })).code, 405);
  assert.equal((await appel('/v1/prix', { host: 'pirate.example' })).code, 403);
  const defaut = await appel('/v1/prix');
  assert.deepEqual(defaut.corps.prix.map((p) => p.libelle), ['valide']);
  assert.equal(defaut.entetes['access-control-allow-origin'], undefined);
  assert.deepEqual((await appel('/v1/prix?a_verifier=1')).corps.prix.map((p) => p.libelle).sort(), ['attente', 'valide']);
  assert.equal((await appel("/v1/prix?q=%27%20OR%201%3D1%20--")).corps.prix.length, 0);
  assert.equal((await appel(`/v1/prix?q=${'a'.repeat(101)}`)).code, 400);
  assert.equal((await appel('/v1/besoins?ouvrage=1;DROP')).code, 400);
  assert.equal((await appel('/v1/besoins?ouvrage=99999:2')).code, 400);
  assert.equal((await appel('/v1/inconnu')).code, 404);
  for (let i = 0; i < 6; i++) await appel('/v1/sante');
  assert.equal((await appel('/v1/sante')).code, 429);
  assert.throws(() => lecture.exec('DELETE FROM donnees'));
});

test('photo : seules les quantités confirmées par l\'artisan comptent', () => {
  const r = validerDemandeChantier({
    ouvrages: [{ id: 1, nom: 'A' }, { id: 2, nom: 'B' }],
    proposition: { travaux: [{ ouvrage_id: 1, quantite: 500 }, { ouvrage_id: 2 }, { ouvrage_id: 77 }], questions: ['Surface ?'] },
    confirmations: [{ ouvrage_id: 1, quantite: 12, confirme: true }, { ouvrage_id: 2, quantite: 9 }, { ouvrage_id: 77, quantite: 1, confirme: true }],
  });
  assert.deepEqual(r.demandes, [{ ouvrage_id: 1, quantite: 12 }]);
  assert.deepEqual([r.a_confirmer.length, r.inconnus, r.questions.length], [1, 1, 1]);
});

test('liste d\'achats : stock déduit une seule fois, prix artisan prioritaire, HT et TTC séparés', () => {
  // Valeurs FICTIVES.
  const b = (article, q, cond = null) => ({ article, unite: 'kg', quantite_exacte: q, conditionnement: cond, categorie: 'materiau' });
  const langile = (article, extra) => ({ prestation: article, genre: 'materiau', unite: 'kg', statut: 'validee', montant_min: 2, montant_max: 3, taxe: 'TTC', source: 'x', ...extra });
  const r = construireListeAchats({
    besoins: [b('Semence', 22, 5), b('Semence', 4, 5), b('Béton', 10), b('Sable', 3), b('Chaux', 1)],
    stock: [{ article: 'semence ', unite: 'kg', quantite: 24 }, { article: 'Sable', unite: 'litre', quantite: 100 }],
    prixArtisan: [{ article: 'Semence', unite: 'kg', montant: 4, taxe: 'HT' }],
    prixLangile: [langile('Semence'), langile('Béton'), langile('Sable', { statut: 'a_verifier' }), langile('Chaux', { taxe: 'inconnue' })],
  });
  assert.deepEqual(r.lignes.map((l) => [l.pris_en_stock, l.a_acheter]), [[22, 0], [2, 5], [0, 10], [0, 3], [0, 1]]);
  assert.equal(r.lignes[1].prix.origine, 'artisan');
  assert.deepEqual(r.totaux, { HT: { min: 20, max: 20 }, TTC: { min: 20, max: 30 } });
  assert.deepEqual(r.non_chiffres.map((x) => x.article), ['Sable', 'Chaux']);
  assert.deepEqual([r.statut, r.totaux_complets, r.alertes.length], ['brouillon', false, 1]);
});

test('le client refuse d\'envoyer la clé sans https hors de ce PC', () => {
  assert.throws(() => creerClientLangile({ url: 'http://exemple.test', cle: 'x' }));
});

test('chaîne API → client → liste d\'achats', async (t) => {
  const { chemin, db, ouvrage } = baseAvecRegles();
  db.exec("UPDATE ratios SET statut = 'validee'");
  db.close();
  const lecture = new DatabaseSync(chemin, { readOnly: true });
  const serveur = creerServeur({ db: lecture, cle: 'k'.repeat(64) });
  await new Promise((r) => serveur.listen(0, '127.0.0.1', r));
  t.after(() => { serveur.closeAllConnections(); serveur.close(); lecture.close(); });
  const client = creerClientLangile({ url: `http://127.0.0.1:${serveur.address().port}`, cle: 'k'.repeat(64) });
  const { ouvrages } = await client.ouvrages('paysagiste');
  assert.ok(ouvrages.some((o) => o.id === ouvrage));
  const { besoins } = await client.besoins([{ ouvrage_id: ouvrage, quantite: 10 }]);
  const liste = construireListeAchats({ besoins, prixLangile: (await client.prix({ metier: 'paysagiste' })).prix });
  assert.deepEqual([liste.lignes[0].a_acheter, liste.non_chiffres.length], [25, 1]);
});
