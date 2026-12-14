import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ipPublique, verifierUrl, autoriseParRobots, transportVerrouille } from '../src/net.mjs';
import { htmlVersTexte, passagesAvecPrix } from '../src/texte.mjs';
import { controler, montantsDe, montantsEnEuros, uniteDe } from '../src/verif.mjs';
import { decouper, entreesCompletes } from '../src/extraction.mjs';
import { versCsv } from '../src/export.mjs';
import { ouvrir, importerCatalogue, chargerPilote } from '../src/db.mjs';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('les adresses locales et privées sont refusées', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '169.254.169.254', '172.20.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1']) assert.equal(ipPublique(ip), false, ip);
  assert.equal(ipPublique('93.184.215.14'), true);
  for (const u of ['file:///etc/passwd', 'http://localhost:11434', 'http://[::1]/', 'http://2130706433/', 'http://a:b@93.184.215.14/']) await assert.rejects(verifierUrl(u), u);
});

test('la connexion part vers l\'adresse IP vérifiée, sans nouvelle résolution DNS', async () => {
  const recus = [];
  const serveur = createServer((req, res) => { recus.push(req.headers.host); res.writeHead(200, { 'content-type': 'text/html' }); res.end('<p>ok</p>'); });
  await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
  try {
    const { port } = serveur.address();
    // « site-public.invalid » ne se résout pas : la réponse prouve que seule l'IP vérifiée est utilisée.
    const r = await transportVerrouille(new URL(`http://site-public.invalid:${port}/tarifs`), [{ address: '127.0.0.1', family: 4 }]);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'text/html');
    assert.equal(await r.text(), '<p>ok</p>');
    assert.deepEqual(recus, [`site-public.invalid:${port}`], 'le site reçoit son propre nom dans Host');
  } finally { serveur.close(); }
});

test('robots.txt est respecté', () => {
  const r = 'User-agent: *\nDisallow: /prive\nAllow: /prive/tarifs\nDisallow: /*.pdf$';
  assert.equal(autoriseParRobots(r, '/prive/x'), false);
  assert.equal(autoriseParRobots(r, '/prive/tarifs'), true);
  assert.equal(autoriseParRobots(r, '/doc.pdf'), false);
  assert.equal(autoriseParRobots(r, '/prix'), true);
  assert.equal(autoriseParRobots('User-agent: LangileBot\nDisallow: /', '/x'), false);
});

test('le texte est nettoyé et réduit aux passages avec prix', () => {
  const t = htmlVersTexte('<style>a{}</style><p>Pose&nbsp;: 45&euro;</p><script>x="9 €"</script>');
  assert.equal(t, 'Pose : 45€');
  assert.equal(passagesAvecPrix('a\nb\nc\nd\n5 €\ne\nf'), 'c\nd\n5 €\ne');
});

test('les montants français sont lus', () => {
  assert.deepEqual(montantsDe('de 1 200 à 1 500,50 € puis 0,5 €'), [1200, 1500.5, 0.5]);
});

test('une donnée inventée ou déformée est écartée', () => {
  const page = 'Taille de haie : 12 € le ml à Bayonne.';
  const base = { type: 'prix_prestation', libelle: 'Haie', montant_min: 12, montant_max: 12, unite: 'ml', zone: 'Bayonne', citation: page };
  const ok = controler(base, page);
  assert.equal(ok.ok, true);
  assert.equal(ok.donnee.taxe, 'inconnue');
  assert.equal(controler({ ...base, montant_max: 20 }, page).ok, false);
  assert.equal(controler({ ...base, citation: 'Haie : 12 € le mètre' }, page).ok, false);
  const grand = 'Terrasse : 1 200 € posée';
  assert.equal(controler({ ...base, montant_min: 200, montant_max: 200, citation: '200 € posée' }, grand).ok, false);
  const duree = '2 heures de travail : 90 €';
  assert.equal(controler({ ...base, montant_min: 2, montant_max: 2, citation: duree }, duree).ok, false);
  assert.deepEqual(montantsEnEuros('de 10 à 15 € puis 20€ - 30€, 1 500 euros'), [10, 15, 20, 30, 1500]);
  assert.equal(controler({ ...base, zone: 'Pau' }, page).donnee.zone, null);
  const ttc = 'Forfait 80€TTC';
  assert.equal(controler({ ...base, montant_min: 80, montant_max: 80, citation: ttc }, ttc).donnee.taxe, 'TTC');
  const ht = 'Chaque achat 30 €';
  assert.equal(controler({ ...base, montant_min: 30, montant_max: 30, citation: ht }, ht).donnee.taxe, 'inconnue');
});

test('l\'unité doit être rattachée aux montants retenus', () => {
  const u = (unite, citation, min, max = min) => uniteDe(unite, citation, min, max);
  assert.equal(u('m²', '200 à 500 m² | 35 € à 50 €', 35, 50), 'inconnue');
  assert.equal(u('m²', 'Tarif unitaire : 45 € la tonte', 45), 'inconnue');
  assert.equal(u('m²', 'Forfait mensuel (4 tontes) : 160 €', 160), 'forfait');
  assert.equal(u('m²', 'Tarif : 280 € par intervention', 280), 'forfait');
  assert.equal(u('heure', 'Le tarif horaire moyen en France se situe entre 35 € et 65 €', 35, 65), 'heure');
  assert.equal(u('heure', 'entre 35 € et 65 € l’heure', 35, 65), 'heure');
  assert.equal(u('heure', 'Comptez 40 € de l\'heure', 40), 'heure');
  assert.equal(u('m²', '15 € HT/m2', 15), 'm²');
  assert.equal(u('ml', '12 € le ml à Bayonne', 12), 'ml');
  assert.equal(u('litre', '12 € le lot', 12), 'inconnue');
  const grille = 'des prix de 0,04 € à 0,12 € au m², soit 35 € à 150 € par tonte';
  assert.equal(u('m²', grille, 35, 150), 'inconnue');
  assert.equal(u('m²', grille, 0.04, 0.12), 'm²');
  assert.equal(u('heure', 'Taux horaire : 40 €. Déplacement : 15 €', 15), 'inconnue');
});

test('coûts et marges sont écartés, un faux taux horaire est reclassé', () => {
  const essai = (citation, min, max, unite) => controler({ type: 'taux_horaire', libelle: 'x', montant_min: min, montant_max: max, unite, zone: '', citation }, citation);
  assert.equal(essai('Un paysagiste salarié coûte environ 15 € à 22 € de l’heure en charges totales.', 15, 22, 'heure').ok, false);
  assert.equal(essai('votre marge brute est de 20 € à 30 €', 20, 30, 'inconnue').ok, false);
  assert.equal(essai('entre 35 € et 80 € par intervention', 35, 80, 'forfait').donnee.type, 'prix_prestation');
  assert.equal(essai('entre 35 € et 65 € l’heure', 35, 65, 'heure').donnee.type, 'taux_horaire');
});

test('découpage de page et récupération d\'une réponse coupée', () => {
  const lignes = Array.from({ length: 200 }, (_, i) => `ligne ${i} : ${i} € la pièce`);
  const blocs = decouper(lignes.join('\n'), 500);
  assert.ok(blocs.length > 1 && blocs.every((b) => b.length <= 560));
  assert.ok(lignes.every((l) => blocs.some((b) => b.split('\n').includes(l))));
  assert.deepEqual(decouper('x'.repeat(900), 500), ['x'.repeat(900)]);
  const coupee = '{"donnees": [{"a":1,"citation":"{ \\" }"}, {"a":2}, {"a":3,"citation":"coup';
  assert.deepEqual(entreesCompletes(coupee), [{ a: 1, citation: '{ " }' }, { a: 2 }]);
});

test('le CSV neutralise les formules et garde les décimales à la française', () => {
  const csv = versCsv([{ a: '=1+1', b: 'x;y', c: 0.5 }]);
  assert.ok(csv.includes("'=1+1;\"x;y\";0,5"));
});

test('pilote et import du catalogue, sans doublons', () => {
  const db = ouvrir(path.join(mkdtempSync(path.join(tmpdir(), 'lg-')), 't.db'));
  chargerPilote(db, path.join(racine, 'data', 'pilote.json'));
  chargerPilote(db, path.join(racine, 'data', 'pilote.json'));
  assert.equal(db.prepare("SELECT count(*) n FROM prestations WHERE genre = 'prestation'").get().n, 25);
  assert.equal(db.prepare("SELECT count(*) n FROM prestations WHERE genre <> 'prestation'").get().n, 12);
  const csv = 'code;libelle\nTEST-A;Métier fictif A\nTEST-B;Métier fictif B\n';
  assert.equal(importerCatalogue(db, csv), 2);
  assert.equal(importerCatalogue(db, csv), 0);
  assert.throws(() => importerCatalogue(db, 'mauvais'));
});

test('chaîne complète : rien n\'est lu sans accord, seules les données vérifiables sont gardées', () => {
  const dossier = mkdtempSync(path.join(tmpdir(), 'lg-'));
  const env = { ...process.env, LANGILE_DB: path.join(dossier, 't.db') };
  const lancer = (...a) => execFileSync(process.execPath, ['--import', pathToFileURL(path.join(racine, 'tests', 'faux-reseau.mjs')).href, path.join(racine, 'src', 'cli.mjs'), ...a], { env, encoding: 'utf8' });
  lancer('init');
  lancer('ajouter-source', '1', 'http://93.184.215.14/tarifs');
  assert.match(lancer('extraire'), /Aucune source approuvée/);
  lancer('approuver', '1');
  assert.match(lancer('extraire'), /1 gardée\(s\), 2 écartée\(s\)/);
  const db = ouvrir(env.LANGILE_DB);
  const d = db.prepare('SELECT * FROM donnees').all();
  assert.equal(d.length, 1);
  assert.deepEqual([d[0].taxe, d[0].zone, d[0].statut], ['HT', null, 'a_verifier']);
});
