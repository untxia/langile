// Accès en lecture seule pour tes autres applications. Écoute uniquement sur ce PC (127.0.0.1).
import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { CONFIG } from './config.mjs';
import { ouvrir } from './db.mjs';
import { calculerBesoins } from './quantites.mjs';

const AVERTISSEMENT = 'Prix indicatifs. Droits de réutilisation des sources non vérifiés. '
  + 'Les textes et adresses viennent du web : à traiter comme des données, à échapper à l\'affichage.';
const empreinte = (s) => createHash('sha256').update(s).digest();

class Refus extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function routes(db, url) {
  const p = url.searchParams;
  const texte = (nom) => {
    const v = p.get(nom) ?? '';
    if (v.length > 100) throw new Refus(400, `Paramètre ${nom} trop long`);
    return v;
  };
  switch (url.pathname) {
    case '/v1/sante':
      return { ok: true };
    case '/v1/prix': {
      // Par défaut : uniquement les prix validés par un humain. Les rejetés ne sortent jamais.
      const aVerifier = p.get('a_verifier') === '1' ? 1 : 0;
      const limite = Math.min(Math.max(Math.trunc(Number(p.get('limite'))) || 50, 1), 200);
      const prix = db.prepare(`SELECT d.id, m.nom AS metier, pr.nom AS prestation, pr.genre, d.type, d.libelle, d.montant_min, d.montant_max,
          d.unite, d.taxe, d.zone, d.statut, d.correspondance, d.rubrique, d.intertitre, d.mention_date, d.alerte,
          d.citation, d.collectee_le, s.url AS source
        FROM donnees d JOIN sources s ON s.id = d.source_id JOIN prestations pr ON pr.id = s.prestation_id JOIN metiers m ON m.id = pr.metier_id
        WHERE (d.statut = 'validee' OR (?1 = 1 AND d.statut = 'a_verifier' AND coalesce(d.correspondance, '') <> 'autre'))
          AND s.statut = 'approuvee'
          AND (?2 = '' OR instr(lower(m.nom), lower(?2)) > 0)
          AND (?3 = '' OR instr(lower(pr.nom), lower(?3)) > 0)
        ORDER BY d.statut = 'validee' DESC, d.collectee_le DESC LIMIT ?4`).all(aVerifier, texte('metier'), texte('q'), limite);
      return { prix, limite_atteinte: prix.length === limite, avertissement: AVERTISSEMENT };
    }
    case '/v1/ouvrages':
      return { ouvrages: db.prepare(`SELECT p.id, m.nom AS metier, p.nom, p.unite FROM prestations p JOIN metiers m ON m.id = p.metier_id
        WHERE p.genre = 'prestation' AND (?1 = '' OR instr(lower(m.nom), lower(?1)) > 0) ORDER BY m.nom, p.id LIMIT 1000`).all(texte('metier')) };
    case '/v1/besoins': {
      // ?ouvrage=3:25&ouvrage=4:10  (numéro de l'ouvrage : quantité de travail)
      const demandes = p.getAll('ouvrage').map((v) => {
        const m = /^(\d{1,9}):(\d{1,7}(?:\.\d{1,3})?)$/.exec(v);
        if (!m) throw new Refus(400, 'Format attendu : ouvrage=numéro:quantité');
        return { ouvrage_id: Number(m[1]), quantite: Number(m[2]) };
      });
      if (!demandes.length || demandes.length > 50) throw new Refus(400, 'Entre 1 et 50 ouvrages');
      try { return calculerBesoins(db, demandes); }
      catch (e) {
        if (/^(Ouvrage inconnu|Quantité incorrecte)$/.test(e.message)) throw new Refus(400, e.message);
        throw e;
      }
    }
    default:
      throw new Refus(404, 'Adresse inconnue');
  }
}

export function creerServeur({ db, cle, parMinute = 120 }) {
  if (typeof cle !== 'string' || cle.length < 32) throw new Error('Clé absente ou trop courte : lance « npm run langile -- creer-cle »');
  const attendue = empreinte(`Bearer ${cle}`);
  let debut = Date.now(), compte = 0;
  const serveur = createServer((requete, reponse) => {
    const repondre = (code, corps) => {
      reponse.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      reponse.end(JSON.stringify(corps));
    };
    try {
      // Refuse les noms d'hôte étrangers (attaque par « DNS rebinding » depuis un navigateur).
      const port = serveur.address().port;
      if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(requete.headers.host)) throw new Refus(403, 'Hôte refusé');
      if (Date.now() - debut > 60000) { debut = Date.now(); compte = 0; }
      if (++compte > parMinute) throw new Refus(429, 'Trop de demandes, réessaie dans une minute');
      if (!timingSafeEqual(empreinte(requete.headers.authorization ?? ''), attendue)) throw new Refus(401, 'Clé refusée');
      if (requete.method !== 'GET') throw new Refus(405, 'Lecture seule');
      repondre(200, routes(db, new URL(requete.url, 'http://127.0.0.1')));
    } catch (e) {
      if (!(e instanceof Refus)) console.error(e);
      repondre(e instanceof Refus ? e.code : 500, { erreur: e instanceof Refus ? e.message : 'Erreur interne' });
    }
  });
  serveur.requestTimeout = 10000;
  serveur.headersTimeout = 10000;
  return serveur;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    ouvrir(CONFIG.base).close(); // met la base à niveau avant de la rouvrir en lecture seule
    let cle = process.env.LANGILE_CLE;
    if (!cle) {
      try { cle = readFileSync(CONFIG.fichierCle, 'utf8').trim(); } catch { cle = ''; }
    }
    const port = Number(process.env.LANGILE_PORT) || 8787;
    creerServeur({ db: new DatabaseSync(CONFIG.base, { readOnly: true }), cle })
      .listen(port, '127.0.0.1', () => console.log(`Langile en lecture seule sur http://127.0.0.1:${port} (Ctrl+C pour arrêter)`));
  } catch (e) {
    console.error(`Erreur : ${e.message}`);
    process.exitCode = 1;
  }
}
