// Lecture de pages web : adresses publiques uniquement, avec respect de robots.txt.
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';
import { CONFIG } from './config.mjs';

const bloquees = new BlockList();
for (const [ip, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]]) {
  bloquees.addSubnet(ip, n, 'ipv4');
}

export function ipPublique(ip) {
  if (isIP(ip) === 4) return !bloquees.check(ip, 'ipv4');
  // IPv6 : seules les adresses globales (2000::/3) sont acceptées, hors 6to4.
  return isIP(ip) === 6 && /^[23]/.test(ip) && !ip.startsWith('2002:');
}

// Le DNS est vérifié, puis la connexion part vers ces mêmes adresses IP (transportVerrouille) :
// un site ne peut pas répondre une adresse publique au contrôle puis une adresse locale à la connexion.
async function resoudre(adresse) {
  const u = new URL(adresse);
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Seules les adresses http et https sont autorisées');
  if (u.username || u.password) throw new Error('Adresse avec identifiants refusée');
  const hote = u.hostname.replace(/^\[|\]$/g, '');
  const ips = isIP(hote) ? [{ address: hote, family: isIP(hote) }] : await lookup(hote, { all: true });
  if (!ips.length || !ips.every((i) => ipPublique(i.address))) throw new Error('Adresse locale ou privée refusée');
  return { u, ips };
}

export async function verifierUrl(adresse) {
  return (await resoudre(adresse)).u;
}

/** GET vers les adresses IP déjà vérifiées (aucune nouvelle résolution DNS) ; renvoie une Response comme fetch. */
export function transportVerrouille(u, ips, signal) {
  const choisir = (hote, options, rappel) => {
    if (options?.all) return rappel(null, ips.map((i) => ({ address: i.address, family: i.family || isIP(i.address) })));
    return rappel(null, ips[0].address, ips[0].family || isIP(ips[0].address));
  };
  return new Promise((resoudrePromesse, rejeter) => {
    const req = (u.protocol === 'https:' ? https : http).get(u, {
      lookup: choisir, agent: false, signal, headers: { 'user-agent': CONFIG.agent, 'accept-encoding': 'identity' },
    }, (res) => {
      const statut = res.statusCode ?? 0;
      const entetes = new Headers();
      for (const [cle, valeur] of Object.entries(res.headers)) for (const v of [].concat(valeur ?? [])) entetes.append(cle, v);
      const sansCorps = [204, 205, 304].includes(statut);
      if (sansCorps) res.resume();
      try {
        resoudrePromesse(new Response(sansCorps ? null : Readable.toWeb(res), { status: statut, headers: entetes }));
      } catch (e) { res.destroy(); rejeter(e); }
    });
    req.on('error', rejeter);
  });
}

// Remplaçable pour les tests de bout en bout (faux réseau) : aucune autre utilisation.
let transport = transportVerrouille;
export function definirTransport(fonction) { transport = fonction; }

async function lireCorps(reponse) {
  const morceaux = [];
  let total = 0;
  for await (const m of reponse.body ?? []) {
    total += m.length;
    if (total > CONFIG.tailleMaxOctets) throw new Error('Page trop volumineuse');
    morceaux.push(m);
  }
  const jeu = /charset=([\w-]+)/i.exec(reponse.headers.get('content-type') || '')?.[1] || 'utf-8';
  return new TextDecoder(jeu).decode(Buffer.concat(morceaux));
}

async function requete(adresse, avantChaqueAdresse) {
  let url = adresse;
  for (let saut = 0; saut < 5; saut++) {
    const { u, ips } = await resoudre(url);
    if (avantChaqueAdresse) await avantChaqueAdresse(u);
    const r = await transport(u, ips, AbortSignal.timeout(CONFIG.delaiMs));
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      await r.body?.cancel();  // ferme la connexion de la page de redirection
      url = new URL(r.headers.get('location'), u).href;
      continue;
    }
    return r;
  }
  throw new Error('Trop de redirections');
}

/** Interprète robots.txt (groupe LangileBot, sinon *). La règle la plus longue l'emporte. */
export function autoriseParRobots(texte, chemin) {
  const groupes = [];
  let g = null, dernierEstAgent = false;
  for (const brute of texte.split(/\r?\n/)) {
    const m = /^\s*([\w-]+)\s*:\s*(.*?)\s*$/.exec(brute.replace(/#.*/, ''));
    if (!m) continue;
    const cle = m[1].toLowerCase(), val = m[2];
    if (cle === 'user-agent') {
      if (!dernierEstAgent) groupes.push((g = { agents: [], regles: [] }));
      g.agents.push(val.toLowerCase());
      dernierEstAgent = true;
    } else if (cle === 'allow' || cle === 'disallow') {
      if (g && val) g.regles.push({ autorise: cle === 'allow', motif: val });
      dernierEstAgent = false;
    }
  }
  let choisis = groupes.filter((x) => x.agents.includes('langilebot'));
  if (!choisis.length) choisis = groupes.filter((x) => x.agents.includes('*'));
  const regles = choisis.flatMap((x) => x.regles).filter(({ motif }) => {
    const fin = motif.endsWith('$');
    const re = (fin ? motif.slice(0, -1) : motif).split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    return new RegExp('^' + re + (fin ? '$' : '')).test(chemin);
  });
  regles.sort((a, b) => b.motif.length - a.motif.length || b.autorise - a.autorise);
  return regles.length ? regles[0].autorise : true;
}

async function controlerRobots(u) {
  const r = await requete(new URL('/robots.txt', u.origin).href);
  if (r.status >= 500 || r.status === 429) throw new Error('robots.txt indisponible : page ignorée par prudence');
  if (!r.ok) return;
  if (!autoriseParRobots(await lireCorps(r), u.pathname + u.search)) throw new Error('Page interdite aux robots par le site');
}

export async function lirePage(adresse) {
  const r = await requete(adresse, controlerRobots);
  if (!r.ok) throw new Error(`Le site a répondu ${r.status}`);
  const type = r.headers.get('content-type') || '';
  if (!/text\/(html|plain)|application\/xhtml/.test(type)) throw new Error(`Format non géré : ${type || 'inconnu'}`);
  return lireCorps(r);
}
