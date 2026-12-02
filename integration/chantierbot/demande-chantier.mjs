// Contrat entre l'analyse de photo et le calcul : l'IA propose des travaux, l'artisan confirme les mesures.

/**
 * proposition : réponse de l'IA { travaux: [{ ouvrage_id, justification }], questions: [texte] }
 * confirmations : saisies par l'artisan [{ ouvrage_id, quantite, confirme: true }]
 * ouvrages : liste autorisée (Langile /v1/ouvrages). Toute quantité proposée par l'IA est ignorée.
 */
export function validerDemandeChantier({ proposition, confirmations, ouvrages }) {
  const connus = new Map(ouvrages.map((o) => [o.id, o]));
  const confirmes = new Map();
  for (const c of confirmations ?? []) {
    if (c?.confirme !== true || !connus.has(c.ouvrage_id)) continue;
    if (!(Number.isFinite(c.quantite) && c.quantite > 0)) throw new Error('Quantité confirmée incorrecte');
    if (confirmes.has(c.ouvrage_id)) throw new Error('Ouvrage confirmé deux fois');
    confirmes.set(c.ouvrage_id, c.quantite);
  }
  const proposes = (Array.isArray(proposition?.travaux) ? proposition.travaux : []).slice(0, 50);
  return {
    demandes: [...confirmes].map(([ouvrage_id, quantite]) => ({ ouvrage_id, quantite })),
    a_confirmer: proposes.filter((t) => connus.has(t?.ouvrage_id) && !confirmes.has(t.ouvrage_id))
      .map((t) => ({ ouvrage: connus.get(t.ouvrage_id), justification: String(t.justification ?? '').slice(0, 300) })),
    inconnus: proposes.filter((t) => !connus.has(t?.ouvrage_id)).length,
    questions: (Array.isArray(proposition?.questions) ? proposition.questions : []).slice(0, 20).map((q) => String(q).slice(0, 300)),
  };
}
