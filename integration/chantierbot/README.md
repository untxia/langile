# Raccorder ChantierBot à Langile

Ces fichiers sont à copier ou importer dans le **serveur** de ChantierBot. ChantierBot lui-même n'a pas été modifié.

## Le parcours
1. Photo + demande de l'artisan → l'IA de ChantierBot propose des travaux **dans la liste** `client.ouvrages('Paysagiste')`.
   Réponse attendue : `{ "travaux": [{ "ouvrage_id": 4, "justification": "..." }], "questions": ["..."] }`
2. L'artisan répond et saisit les mesures → `validerDemandeChantier` (les quantités de l'IA sont ignorées).
3. `client.besoins(demandes)` → matériaux et matériel, avec les seules règles validées.
4. `construireListeAchats` déduit le stock de l'artisan, puis chiffre : ses prix d'abord, sinon les prix validés de Langile
   (`client.prix({ metier })`, 200 résultats au maximum, 50 par défaut : demander article par article avec `q`).
5. L'artisan contrôle et valide. Rien n'est commandé ni envoyé automatiquement.

## Tarifs des magasins et stocks (`catalogue-fournisseur.mjs`)
1. L'artisan exporte son tarif depuis l'espace pro de son fournisseur, en CSV (séparateur `;`, UTF-8 ;
   un fichier Windows-1252 doit être converti avant). Modèle : `modele-tarif.csv`. Les noms de colonnes sont à indiquer.
2. `lireTarif` lit le fichier (HT/TTC et date obligatoires) et liste les lignes écartées.
3. `proposerArticles` suggère des références. L'artisan en confirme une et indique sa contenance (ex. sac = 25 kg).
4. `preparerCommandes` prépare un brouillon par fournisseur. Un stock n'est affiché qu'avec son agence et sa date ;
   après 24 h (choix arbitraire) il est à reconfirmer. Stock vide = inconnu.
   Le stock du fichier est supposé compté en unités vendues (sacs, rouleaux...) : à vérifier pour chaque fournisseur.
- Non géré : fichiers Excel et FAB-DIS, connexion directe à un fournisseur, commande en ligne, minimum de commande, livraison.
- Connexion directe : Rexel présente des API pour ses clients (stocks, prix, commandes) avec un « Pack Découverte » annoncé offert
  (document lu en résumé automatique, conditions complètes non vérifiées). Chaque artisan aurait besoin de son propre compte.
  Aucun connecteur n'est écrit.
- Ne pas aspirer les sites des magasins sans autorisation.

## Ce qui reste à faire dans ChantierBot
- L'analyse de photo elle-même (aucun modèle de vision n'est branché ni testé ici).
- La saisie et le suivi du stock, les prix d'achat de chaque artisan, l'écran de validation, le devis final.

## Sécurité
- Les stocks, prix, photos et chantiers d'un artisan restent dans ChantierBot, séparés par artisan. Ils ne sont pas envoyés à Langile.
- La demande, la photo et les textes venus du web sont des données, jamais des instructions pour l'IA. Les échapper à l'affichage,
  et n'afficher comme lien que les adresses http ou https.
- La clé Langile reste dans les variables d'environnement du serveur.
- L'API Langile n'écoute que sur ce PC. Un ChantierBot hébergé en ligne ne peut **pas** l'atteindre.
  Ne pas ouvrir ce port sur Internet en l'état : il faudra un hébergement avec https et une revue de sécurité.
- Les droits de réutilisation des sources ne sont pas vérifiés : à régler avant toute vente.
