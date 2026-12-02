// Repérage des prix oubliés : comparaison faite par le code entre la page complète et les données gardées.
import { normaliser, positionsCitation, positionsEuros } from './verif.mjs';
import { contexteLigne } from './contexte.mjs';

export function lignesNonReprises(texteComplet, titres, donnees) {
  const lignes = texteComplet.split('\n').filter((l) => normaliser(l));
  const debuts = [];
  let page = '';
  for (const l of lignes) {
    debuts.push(page.length);
    page += normaliser(l) + ' ';
  }
  const reprises = donnees.map((d) => {
    const longueur = normaliser(d.citation).length;
    return { montants: [d.montant_min, d.montant_max], places: positionsCitation(d.citation, page).map((p) => [p, p + longueur]) };
  });
  let avecPrix = 0;
  const manquantes = [];
  lignes.forEach((ligne, i) => {
    const prix = positionsEuros(ligne);
    if (!prix.length) return;
    avecPrix++;
    // Pour chaque prix de la ligne : « oui », « ambigu » (citation à plusieurs endroits) ou « non ».
    const etats = prix.map((p) => {
      const couvrantes = reprises.filter((r) => p.montants.every((m) => r.montants.includes(m))
        && r.places.some(([a, b]) => a <= debuts[i] + p.debut && debuts[i] + p.fin <= b));
      return couvrantes.some((r) => r.places.length === 1) ? 'oui' : couvrantes.length ? 'ambigu' : 'non';
    });
    if (etats.every((e) => e === 'oui')) return;
    const raison = !etats.includes('non') ? 'citation à plusieurs endroits : ligne non identifiée'
      : etats.every((e) => e === 'non') ? 'non reprise' : 'reprise en partie';
    manquantes.push({ ...contexteLigne(lignes, i, titres), ligne, raison });
  });
  return { avecPrix, manquantes, introuvables: reprises.filter((r) => !r.places.length).length };
}
