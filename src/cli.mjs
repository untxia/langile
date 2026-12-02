import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { CONFIG, RACINE } from './config.mjs';
import { ouvrir, chargerPilote, importerCatalogue } from './db.mjs';
import { lirePage, verifierUrl } from './net.mjs';
import { htmlVersTexte, passagesAvecPrix } from './texte.mjs';
import { contexteDe, titresDe, estIntertitre, estMentionDatee } from './contexte.mjs';
import { correspondance } from './correspondance.mjs';
import { lignesNonReprises } from './oublis.mjs';
import { controler, citationPresente } from './verif.mjs';
import { extraire } from './extraction.mjs';
import { rechercher } from './recherche.mjs';
import { versCsv } from './export.mjs';
import { importerRatios, calculerBesoins } from './quantites.mjs';
import { proposerChantier, ajouterArticle, articlesDuChantier, chercherChantier, sourcesDuChantier, optionsArticle,
  choisir, retirer, selection } from './proposition.mjs';

const AIDE = `Langile — npm run langile -- <commande>
  diagnostic                          vérifie Ollama et la recherche
  init                                crée ou complète la base avec les métiers de départ
  metiers                             liste les métiers et le nombre de prestations et d'articles
  importer-catalogue <fichier.csv>    ajoute des métiers (colonnes code;libelle)
  prestations [métier]                liste les prestations et leurs numéros
  chercher <métier> [nombre=3] [prestation|materiau|materiel]
                                      propose des sources (les moins récemment cherchées d'abord)
  importer-ratios <fichier.csv>       règles de quantité sourcées (modèle : data/modele-ratios.csv)
  ratios                              règles et leur statut
  valider-ratios <n°...> | rejeter-ratios <n°...>
  besoins <n° ouvrage> <quantité>     matériaux et matériel, avec les règles validées
  ajouter-source <n° prestation> <url>
  sources                             sources en attente de ta décision
  approuver <n°...> | refuser <n°...>
  extraire [nombre=10]                lit les sources approuvées (et réessaie les échecs)
  relire <n° source>                  efface ses données non vérifiées pour la ré-extraire
  donnees [n° source]                 données à vérifier, avec leur contexte
  ecartees [n° source]                lignes refusées par les contrôles, avec la raison
  apercu <n° source>                  texte de la page tel que le modèle le reçoit
  oublis <n° source>                  lignes de la page avec un prix en euros qui n'ont pas été reprises
  valider <n°...> | rejeter <n°...>
  exporter                            crée exports/donnees.csv
  etat                                compteurs
  creer-cle                           crée la clé d'accès de l'API (puis : npm run api)

  Chantier (Langile propose, tu choisis) :
  proposer <métier[,métier]> "travail" liste les matériaux et le matériel, puis cherche des pages
  chantier <n° chantier>              la liste, avec le n° de chaque article
  ajouter-article <n° chantier> <métier> <materiau|materiel> "nom précis"
  retirer <n° article>                enlève un article inutile
  chercher-chantier <n° chantier>     cherche des pages pour les articles qui n'en ont pas
  sources-chantier <n° chantier>      pages à approuver (puis : approuver, extraire)
  options <n° chantier>               les prix relevés, article par article
  choisir <n° article> <n° prix> [quantité]   retient un prix déjà validé
  selection <n° chantier>             brouillon pour le devis (et fichier CSV)`;

const [commande, ...args] = process.argv.slice(2);
const pause = () => new Promise((r) => setTimeout(r, CONFIG.pauseMs));
const maintenant = () => new Date().toISOString();
const afficher = (l) => (l.length ? console.table(l) : console.log('Rien à afficher.'));
const entiers = () => {
  const n = args.map(Number);
  if (!n.length || !n.every((x) => Number.isInteger(x) && x > 0)) throw new Error('Donne un ou plusieurs numéros');
  return n;
};

// Retire les caractères de contrôle : une page ne doit pas piloter le terminal.
const sansControle = (t) => t.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, ' ');
const donneesDe = (db, source) => db.prepare('SELECT citation, montant_min, montant_max FROM donnees WHERE source_id = ?').all(source);

const DONNEES = `SELECT d.id AS n, m.nom AS metier, p.nom AS prestation, d.type, d.libelle, d.montant_min, d.montant_max, d.unite,
  d.taxe, d.zone, d.statut, d.collectee_le, s.id AS source, s.url, d.citation, d.rubrique, d.intertitre, d.mention_date, d.alerte, d.correspondance FROM donnees d JOIN sources s ON s.id = d.source_id
  JOIN prestations p ON p.id = s.prestation_id JOIN metiers m ON m.id = p.metier_id`;

async function diagnostic() {
  console.log(`Node ${process.versions.node}`);
  try {
    const r = await fetch(new URL('/api/tags', CONFIG.ollamaUrl), { signal: AbortSignal.timeout(5000) });
    const noms = (await r.json()).models.map((m) => m.name);
    console.log(noms.includes(CONFIG.modele) ? `Ollama : OK, modèle ${CONFIG.modele} présent`
      : `Ollama répond, mais ${CONFIG.modele} manque. Modèles présents : ${noms.join(', ') || 'aucun'}`);
  } catch { console.log('Ollama : injoignable. Lance Ollama puis réessaie.'); }
  try { console.log(`Recherche : ${(await rechercher('prix tonte pelouse', 3)).length} résultat(s)`); }
  catch (e) { console.log(`Recherche : ${e.message}`); }
}

async function chercher(db) {
  if (!args[0]) throw new Error('Indique un métier');
  const liste = db.prepare(`SELECT p.id, p.nom, p.genre, m.nom AS metier FROM prestations p JOIN metiers m ON m.id = p.metier_id
    WHERE instr(lower(m.nom), lower(?1)) > 0 AND (?3 = '' OR p.genre = ?3)
    ORDER BY p.derniere_recherche IS NOT NULL, p.derniere_recherche, p.id LIMIT ?2`).all(args[0], Number(args[1]) || 3, args[2] ?? '');
  if (!liste.length) throw new Error('Aucune prestation pour ce métier');
  const ajout = db.prepare('INSERT OR IGNORE INTO sources (prestation_id, url, titre) VALUES (?, ?, ?)');
  for (const p of liste) {
    let ajoutees = 0, trouvees = 0;
    const requetes = p.genre === 'prestation'
      ? [`prix ${p.nom} ${p.metier} ${CONFIG.zone}`, `tarif ${p.nom} ${p.metier} France`]
      : [`prix ${p.nom} ${CONFIG.zone}`, `prix ${p.nom} fournisseur France`];
    for (const q of requetes) {
      const resultats = await rechercher(q);
      trouvees += resultats.length;
      for (const s of resultats) ajoutees += ajout.run(p.id, s.url, s.titre).changes;
      await pause();
    }
    // Sans aucun résultat (moteurs bloqués ?), la prestation reste prioritaire.
    if (trouvees) db.prepare('UPDATE prestations SET derniere_recherche = ? WHERE id = ?').run(maintenant(), p.id);
    console.log(`${p.nom} : ${ajoutees} nouvelle(s) source(s) sur ${trouvees} résultat(s)`);
  }
}

async function preparer(url) {
  const html = await lirePage(url);
  const complet = htmlVersTexte(html);
  const titres = titresDe(html);
  const texte = passagesAvecPrix(complet, 12000, (l) => estIntertitre(l) || estMentionDatee(l) || titres.has(l));
  if (texte.length >= 12000) console.log('Attention : page longue, texte coupé à 12000 caractères : des prix peuvent manquer.');
  return { complet, titres, texte };
}

async function lireSources(db) {
  const liste = db.prepare(`SELECT s.id, s.url, p.nom AS prestation, p.genre, m.nom AS metier FROM sources s
    JOIN prestations p ON p.id = s.prestation_id JOIN metiers m ON m.id = p.metier_id
    WHERE s.statut = 'approuvee' AND s.traitee_le IS NULL ORDER BY s.erreur IS NOT NULL, s.id LIMIT ?`).all(Number(args[0]) || 10);
  if (!liste.length) return console.log('Aucune source approuvée à lire.');
  const inserer = db.prepare(`INSERT OR IGNORE INTO donnees (source_id, type, libelle, montant_min, montant_max, unite, taxe, zone, citation, collectee_le,
    rubrique, intertitre, mention_date, alerte, correspondance) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const rejeter = db.prepare('INSERT INTO rejets (source_id, raison, montants, citation, collectee_le) VALUES (?, ?, ?, ?, ?)');
  for (const s of liste) {
    try {
      const { complet, titres, texte } = await preparer(s.url);
      const bruts = texte ? await extraire(s.metier, s.prestation, texte) : [];
      let gardees = 0;
      const refus = [];
      db.prepare('DELETE FROM rejets WHERE source_id = ?').run(s.id);
      for (const b of bruts) {
        let v = controler(b, texte);
        // Le texte du modèle est un extrait : la citation doit aussi exister d'un seul tenant dans la page.
        if (v.ok && !citationPresente(v.donnee.citation, complet)) v = { ok: false, raison: 'citation recollée à partir de passages séparés' };
        if (!v.ok) {
          refus.push(v.raison);
          rejeter.run(s.id, v.raison, `${b?.montant_min ?? '?'} - ${b?.montant_max ?? '?'}`, String(b?.citation ?? '').slice(0, 400), maintenant());
          continue;
        }
        const d = v.donnee;
        // Un article (matériau, matériel) n'est jamais un taux horaire.
        const type = s.genre === 'materiau' ? 'prix_materiau' : d.type;
        const x = contexteDe(d.citation, complet, titres);
        const lien = correspondance(s.prestation, { ...x, citation: d.citation, libelle: d.libelle });
        gardees += inserer.run(s.id, type, d.libelle, d.montant_min, d.montant_max, d.unite, d.taxe, d.zone, d.citation, maintenant(),
          x.rubrique, x.intertitre, x.mention_date, x.alerte, lien).changes;
      }
      db.prepare('UPDATE sources SET traitee_le = ?, erreur = NULL WHERE id = ?').run(maintenant(), s.id);
      console.log(`Source ${s.id} : ${gardees} gardée(s), ${refus.length} écartée(s)${refus.length ? ' (' + [...new Set(refus)].join(', ') + ')' : ''}`);
      const { manquantes } = lignesNonReprises(complet, titres, donneesDe(db, s.id));
      if (manquantes.length) console.log(`Attention : ${manquantes.length} ligne(s) avec un prix à vérifier. Détail : npm run langile -- oublis ${s.id}`);
    } catch (e) {
      db.prepare('UPDATE sources SET erreur = ? WHERE id = ?').run(e.message.slice(0, 300), s.id);
      console.log(`Source ${s.id} : échec — ${e.message}`);
    }
    await pause();
  }
}

function montrerChantier(db, id) {
  afficher(articlesDuChantier(db, id).map((a) => ({
    n: a.id, genre: a.genre, article: a.article, metier: a.metier, origine: a.origine,
    pages: a.pages, a_approuver: a.pages_a_approuver, choisi: a.donnee_id ? 'oui' : '',
  })));
}

async function chercherPour(db, id) {
  try { await chercherChantier(db, id, { pause, journal: console.log }); }
  catch (e) { console.log(`Recherche interrompue : ${e.message}\nLa liste est gardée. Relance plus tard : chercher-chantier ${id}`); }
}

async function principal() {
  if (!commande || commande === 'aide') return console.log(AIDE);
  if (commande === 'diagnostic') return diagnostic();
  if (commande === 'creer-cle') {
    mkdirSync(path.dirname(CONFIG.fichierCle), { recursive: true });
    // « wx » : n'écrase jamais une clé existante. La clé n'est pas affichée.
    try { writeFileSync(CONFIG.fichierCle, randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 }); }
    catch (e) { throw e.code === 'EEXIST' ? new Error(`Une clé existe déjà : ${CONFIG.fichierCle}`) : e; }
    return console.log(`Clé créée dans ${CONFIG.fichierCle}. Ne la partage pas et ne la copie dans aucune conversation.`);
  }
  const db = ouvrir(CONFIG.base);
  switch (commande) {
    case 'init':
      // Le pilote d'abord : ses numéros de prestations ne changent pas.
      for (const f of ['pilote.json', 'metiers-artisans.json']) chargerPilote(db, path.join(RACINE, 'data', f));
      return console.log(`Base prête : ${db.prepare('SELECT count(*) n FROM metiers').get().n} métiers.`);
    case 'metiers':
      return afficher(db.prepare(`SELECT m.nom AS metier, sum(p.genre = 'prestation') AS prestations,
        sum(p.genre = 'materiau') AS materiaux, sum(p.genre = 'materiel') AS materiel
        FROM metiers m LEFT JOIN prestations p ON p.metier_id = m.id GROUP BY m.id ORDER BY m.nom`).all());
    case 'importer-catalogue':
      if (!args[0]) throw new Error('Indique le fichier CSV');
      return console.log(`${importerCatalogue(db, readFileSync(args[0], 'utf8'))} métiers ajoutés.`);
    case 'prestations':
      return afficher(db.prepare(`SELECT p.id AS n, m.nom AS metier, p.nom AS prestation, p.unite, p.genre FROM prestations p
        JOIN metiers m ON m.id = p.metier_id WHERE ?1 = '' OR instr(lower(m.nom), lower(?1)) > 0 ORDER BY m.nom, p.id`).all(args[0] ?? ''));
    case 'chercher':
      return chercher(db);
    case 'proposer': {
      console.log('Le modèle prépare la liste…');
      const r = await proposerChantier(db, args[0], args.slice(1).join(' '));
      await chercherPour(db, r.id);
      console.log(`\nChantier ${r.id}`);
      montrerChantier(db, r.id);
      for (const q of r.questions) console.log(`À préciser : ${q}`);
      if (r.ignores) console.log(`${r.ignores} proposition(s) du modèle ignorée(s) (numéro inconnu ou nom refusé).`);
      console.log('Liste proposée par le modèle : elle peut être incomplète ou contenir des articles inutiles. Quantités non calculées.');
      return console.log(`Suite : retirer <n° article>, puis sources-chantier ${r.id}`);
    }
    case 'chantier':
      return montrerChantier(db, Number(args[0]));
    case 'ajouter-article':
      ajouterArticle(db, Number(args[0]), args[1], args[2], args.slice(3).join(' '));
      return console.log(`Article ajouté. Pour chercher des pages : chercher-chantier ${Number(args[0])}`);
    case 'retirer':
      retirer(db, Number(args[0]));
      return console.log('Article retiré du chantier.');
    case 'chercher-chantier':
      await chercherPour(db, Number(args[0]));
      return montrerChantier(db, Number(args[0]));
    case 'sources-chantier':
      return afficher(sourcesDuChantier(db, Number(args[0])).map((s) => ({
        n: s.n, article: s.article, titre: sansControle(s.titre ?? '').slice(0, 45), url: sansControle(s.url),
      })));
    case 'options': {
      for (const a of articlesDuChantier(db, Number(args[0]))) {
        console.log(`\nArticle ${a.id} — ${a.article} (${a.genre})`);
        const prix = optionsArticle(db, a.prestation_id);
        if (!prix.length) { console.log(`Aucun prix relevé. Pages proposées : ${a.pages}, à approuver : ${a.pages_a_approuver}.`); continue; }
        afficher(prix.map((d) => ({
          n: d.id, choisi: d.id === a.donnee_id ? 'OUI' : '', libelle: sansControle(d.libelle).slice(0, 40),
          prix: d.montant_min === d.montant_max ? `${d.montant_min}` : `${d.montant_min}-${d.montant_max}`,
          unite: d.unite, taxe: d.taxe, statut: d.statut, lien: d.correspondance ?? '', alerte: d.alerte || d.mention_date ? 'OUI' : '',
          site: new URL(d.url).hostname, releve: d.collectee_le.slice(0, 10),
        })));
      }
      return;
    }
    case 'choisir':
      choisir(db, Number(args[0]), Number(args[1]), args[2] === undefined ? null : Number(args[2].replace(',', '.')));
      return console.log('Choix enregistré.');
    case 'selection': {
      const id = Number(args[0]);
      const lignes = selection(db, id);
      if (!lignes.length) return console.log('Rien à afficher.');
      afficher(lignes.map(({ source, alerte, genre, ...l }) => ({ ...l, libelle: sansControle(l.libelle).slice(0, 30), alerte: alerte ? 'OUI' : '' })));
      mkdirSync(path.join(RACINE, 'exports'), { recursive: true });
      writeFileSync(path.join(RACINE, 'exports', `chantier-${id}.csv`), versCsv(lignes));
      console.log(`Fichier : exports/chantier-${id}.csv`);
      return console.log('Brouillon : sans total, main-d\'œuvre, marge ni TVA. Quantités saisies par toi, prix et disponibilité à reconfirmer.');
    }
    case 'importer-ratios':
      if (!args[0]) throw new Error('Indique le fichier CSV');
      return console.log(`${importerRatios(db, readFileSync(args[0], 'utf8'))} règle(s) ajoutée(s), à vérifier.`);
    case 'ratios':
      return afficher(db.prepare(`SELECT r.id AS n, o.nom AS ouvrage, a.nom AS article, r.quantite, a.unite, r.perte_pct, r.conditionnement,
        r.statut, r.source, r.citation FROM ratios r JOIN prestations o ON o.id = r.ouvrage_id JOIN prestations a ON a.id = r.article_id ORDER BY r.id`).all());
    case 'valider-ratios': case 'rejeter-ratios': {
      const statut = commande === 'valider-ratios' ? 'validee' : 'rejetee';
      let n = 0;
      for (const id of entiers()) n += db.prepare('UPDATE ratios SET statut = ? WHERE id = ?').run(statut, id).changes;
      return console.log(`${n} ligne(s) mise(s) à jour.`);
    }
    case 'besoins': {
      const r = calculerBesoins(db, [{ ouvrage_id: Number(args[0]), quantite: Number(String(args[1]).replace(',', '.')) }]);
      afficher(r.besoins.map(({ regles, ...b }) => b));
      for (const m of r.manquants) console.log(`Manque : ${m.ouvrage} (${m.raison})`);
      for (const x of r.conflits) console.log(`Conflit : ${x.article}, règles ${x.regles.join(', ')} — n'en garde qu'une`);
      return console.log(r.avertissement);
    }
    case 'ajouter-source': {
      const id = Number(args[0]);
      if (!db.prepare('SELECT 1 FROM prestations WHERE id = ?').get(id)) throw new Error('Prestation inconnue');
      const url = (await verifierUrl(args[1])).href;
      db.prepare('INSERT OR IGNORE INTO sources (prestation_id, url) VALUES (?, ?)').run(id, url);
      return console.log('Source ajoutée, en attente de ton accord.');
    }
    case 'sources':
      return afficher(db.prepare(`SELECT s.id AS n, p.nom AS prestation, s.url FROM sources s JOIN prestations p ON p.id = s.prestation_id
        WHERE s.statut = 'a_valider' ORDER BY s.id`).all());
    case 'approuver': case 'refuser': case 'valider': case 'rejeter': {
      const [table, statut] = { approuver: ['sources', 'approuvee'], refuser: ['sources', 'refusee'], valider: ['donnees', 'validee'], rejeter: ['donnees', 'rejetee'] }[commande];
      let n = 0;
      for (const id of entiers()) {
        if (commande === 'valider' && db.prepare("SELECT 1 FROM donnees WHERE id = ? AND correspondance = 'autre'").get(id)) {
          console.log(`Donnée ${id} non validée : elle semble concerner une autre prestation.`);
          continue;
        }
        n += db.prepare(`UPDATE ${table} SET statut = ? WHERE id = ?`).run(statut, id).changes;
      }
      return console.log(`${n} ligne(s) mise(s) à jour.`);
    }
    case 'extraire':
      return lireSources(db);
    case 'relire': {
      let n = 0;
      for (const id of entiers()) {
        if (!db.prepare("SELECT 1 FROM sources WHERE id = ? AND statut = 'approuvee'").get(id)) throw new Error(`Source ${id} inconnue ou non approuvée`);
        n += db.prepare("DELETE FROM donnees WHERE source_id = ? AND statut = 'a_verifier'").run(id).changes;
        db.prepare('DELETE FROM rejets WHERE source_id = ?').run(id);
        db.prepare('UPDATE sources SET traitee_le = NULL, erreur = NULL WHERE id = ?').run(id);
      }
      return console.log(`${n} donnée(s) non vérifiée(s) effacée(s). Lance « extraire » pour relire.`);
    }
    case 'donnees': {
      const source = Number(args[0]) || 0;
      const lignes = db.prepare(DONNEES + " WHERE d.statut = 'a_verifier' AND (?1 = 0 OR s.id = ?1) ORDER BY d.id").all(source);
      afficher(lignes.map((d) => ({
        n: d.n, prix: d.montant_min === d.montant_max ? `${d.montant_min}` : `${d.montant_min}-${d.montant_max}`,
        apres_date: d.mention_date ? 'oui' : '', unite: d.unite, taxe: d.taxe, lien: d.correspondance ?? 'à relire',
        contexte: (d.intertitre ?? d.rubrique ?? '').slice(0, 28), citation: d.citation.slice(0, 45), alerte: d.alerte ? 'OUI' : '',
      })));
      const alertes = new Set(lignes.flatMap((d) => [d.alerte, d.mention_date && `mention datée dans la même partie : ${d.mention_date}`]).filter(Boolean));
      for (const a of alertes) console.log(`Alerte : ${a}`);
      return;
    }
    case 'ecartees':
      return afficher(db.prepare('SELECT source_id AS source, raison, montants, substr(citation, 1, 70) AS citation FROM rejets WHERE ?1 = 0 OR source_id = ?1 ORDER BY id')
        .all(Number(args[0]) || 0));
    case 'apercu': {
      const s = db.prepare("SELECT url FROM sources WHERE id = ? AND statut = 'approuvee'").get(Number(args[0]));
      if (!s) throw new Error('Source inconnue ou non approuvée');
      return console.log(sansControle((await preparer(s.url)).texte));
    }
    case 'oublis': {
      const id = Number(args[0]);
      const s = db.prepare("SELECT url FROM sources WHERE id = ? AND statut = 'approuvee'").get(id);
      if (!s) throw new Error('Source inconnue ou non approuvée');
      const { complet, titres } = await preparer(s.url);
      const r = lignesNonReprises(complet, titres, donneesDe(db, id));
      console.log(`${r.avecPrix} ligne(s) avec un prix en euros dans la page, dont ${r.manquantes.length} à vérifier.`);
      if (r.manquantes.length) afficher(r.manquantes.map((m) => ({
        contexte: sansControle(m.intertitre ?? m.rubrique ?? '').slice(0, 28), apres_date: m.mention_date ? 'oui' : '',
        ligne: sansControle(m.ligne).slice(0, 70), raison: m.raison,
      })));
      if (r.introuvables) console.log(`Attention : ${r.introuvables} donnée(s) ont une citation qui n'est plus dans la page (page modifiée ?).`);
      return console.log('Limite : un prix écrit sans « € » ou « euros » à côté du chiffre n\'est pas repéré.');
    }
    case 'exporter': {
      const lignes = db.prepare(DONNEES + ' ORDER BY d.id').all();
      if (!lignes.length) return console.log('Aucune donnée à exporter.');
      mkdirSync(path.join(RACINE, 'exports'), { recursive: true });
      writeFileSync(path.join(RACINE, 'exports', 'donnees.csv'), versCsv(lignes));
      return console.log(`${lignes.length} ligne(s) dans exports/donnees.csv`);
    }
    case 'etat': {
      const un = (sql) => db.prepare(sql).get().n;
      return console.table({
        metiers: un('SELECT count(*) n FROM metiers'), prestations: un('SELECT count(*) n FROM prestations'),
        sources_a_valider: un("SELECT count(*) n FROM sources WHERE statut='a_valider'"),
        donnees_a_verifier: un("SELECT count(*) n FROM donnees WHERE statut='a_verifier'"),
        donnees_validees: un("SELECT count(*) n FROM donnees WHERE statut='validee'"),
      });
    }
    default:
      throw new Error(`Commande inconnue : ${commande}\n\n${AIDE}`);
  }
}

principal().catch((e) => { console.error(`Erreur : ${e.message}`); process.exitCode = 1; });
