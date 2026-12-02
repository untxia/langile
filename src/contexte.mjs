// Contexte d'un prix, calculé par le code (jamais par le modèle) : rubrique, intertitre, grille datée.
import { htmlVersTexte } from './texte.mjs';
import { normaliser, positionsCitation } from './verif.mjs';

const MENTION_DATE = /(à compter du|à partir du|applicables? |valables? |tarifs? (au |20\d\d)|grille (au |20\d\d))/i;
const ANNEE = /\b20\d\d\b/;

export const estMentionDatee = (ligne) => ligne.length <= 160 && MENTION_DATE.test(ligne) && ANNEE.test(ligne);

export const estIntertitre = (ligne) => ligne.length >= 3 && ligne.length <= 80 && !/€|\beuros?\b/i.test(ligne)
  && !/[.!?,;]$/.test(ligne) && !estMentionDatee(ligne) && /[a-zà-ÿ]/i.test(ligne);

export function titresDe(html) {
  return new Set([...html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)]
    .map((m) => htmlVersTexte(m[2]).replace(/\s+/g, ' ')).filter(Boolean));
}

/** Rubrique, intertitre et mention datée de la ligne numéro i. */
export function contexteLigne(lignes, i, titres = new Set()) {
  const c = { rubrique: null, intertitre: null, mention_date: null };
  // Une date ne vaut que dans sa partie : on ne la cherche pas au-delà d'un intertitre.
  let dansLaPartie = true;
  for (let j = i; j >= 0; j--) {
    const l = lignes[j];
    if (dansLaPartie && !c.mention_date && estMentionDatee(l)) c.mention_date = l;
    if (j < i && (titres.has(l) || estIntertitre(l))) dansLaPartie = false;
    if (j < i && !c.intertitre && i - j <= 15 && estIntertitre(l)) c.intertitre = l;
    if (!c.rubrique && titres.has(l)) c.rubrique = l;
  }
  return c;
}

export function contexteDe(citation, texteComplet, titres = new Set()) {
  const lignes = texteComplet.split('\n');
  const debuts = [];
  let page = '';
  for (const l of lignes) {
    debuts.push(page.length);
    page += normaliser(l) + ' ';
  }
  const alertes = [];
  if (lignes.some(estMentionDatee)) alertes.push('page avec une grille datée : vérifier quel tarif s\'applique');
  const trouves = positionsCitation(citation, page).map((position) => {
    return contexteLigne(lignes, debuts.findLastIndex((d) => d <= position), titres);
  });
  const distincts = new Set(trouves.map((c) => JSON.stringify(c)));
  if (distincts.size !== 1) {
    // Même texte à plusieurs endroits : on ne devine pas lequel est le bon.
    alertes.push(distincts.size ? 'citation présente à plusieurs endroits : contexte incertain' : 'contexte introuvable');
    return { rubrique: null, intertitre: null, mention_date: null, alerte: alertes.join(' ; ') };
  }
  return { ...trouves[0], alerte: alertes.join(' ; ') || null };
}
