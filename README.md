# Langile

**Français** | [English](README.en.md)

Agent qui collecte des prix pour les métiers artisanaux. Chaque donnée garde sa source, sa date de collecte et la citation exacte.
Agent indépendant : aucun lien avec Jakin. Aucun paquet npm à installer.

## Prérequis
- Node 22.13 ou plus récent (`node --version`)
- Ollama lancé, avec le modèle `qwen3:8b` (`ollama list`)
- Docker, seulement pour la recherche automatique

## Premier lancement (terminal ouvert dans ce dossier)
    npm test
    npm run langile -- init
    docker compose up -d
    npm run langile -- diagnostic

## Utilisation
    npm run langile -- chercher Paysagiste 2     (trouve des sources)
    npm run langile -- sources                   (tu les regardes)
    npm run langile -- approuver 1 3             (tu choisis)
    npm run langile -- extraire                  (lit les pages approuvées)
    npm run langile -- exporter                  (tableau : exports/donnees.csv, à ouvrir dans Excel)
    npm run langile -- valider 1 2               (après avoir vérifié la source)
    npm run langile -- rejeter 3

Sans Docker : `npm run langile -- prestations Plombier`, puis `npm run langile -- ajouter-source <n°> <url>`.

Autre modèle (PowerShell) : `$env:LANGILE_MODELE="nom-du-modele"`.

## Contexte et tri des prix
- `donnees 18` montre l'intertitre, les alertes de date et le lien avec la prestation : `probable`, `a_confirmer` ou `autre`.
  C'est un tri par mots, pas une preuve. Un prix classé `autre` ne peut pas être validé.
- Une page avec une grille datée est signalée : l'agent ne décide pas quel tarif s'applique.
- `mention_date` est une ligne datée trouvée au-dessus du prix, dans la même partie (sans intertitre entre les deux).
  Si elle est vide, cela ne veut PAS dire « ancien tarif » : le rattachement n'est simplement pas établi.
- `oublis 18` relit la page et liste les lignes avec un prix en euros qui n'ont pas été reprises, sans passer par le modèle.
  Il ne voit pas un prix écrit sans « € » ou « euros » à côté du chiffre (tableau avec l'unité en en-tête, par exemple),
  ni ce qui ne figure pas dans le texte lu (JavaScript, image, PDF). « Rien à signaler » ne prouve pas que tout est repris.
- Dans `donnees`, `apres_date` signale une mention datée au-dessus du prix, dans la même partie.
- `ecartees 18` liste les lignes refusées ; `apercu 18` montre le texte reçu par le modèle.
- Une base créée avant cette version est mise à niveau au lancement. Fais `relire <n° source>` puis `extraire` pour remplir le contexte.

## Matériaux, matériel et quantités
- `init` ajoute les articles de départ du paysagiste (noms seulement). `chercher Paysagiste 2 materiau` cherche leurs prix.
- Aucune règle de quantité n'est fournie. Remplis `data/modele-ratios.csv` (copie-le) à partir de fiches que tu as le droit d'utiliser :
  quantité d'article pour 1 unité d'ouvrage, source, et citation contenant ce chiffre. Puis `importer-ratios`, `ratios`, `valider-ratios`.
- Deux règles validées pour le même article et le même ouvrage créent un conflit : rien n'est choisi à ta place.

## API en lecture seule
    npm run langile -- creer-cle
    npm run api
- Adresses (en-tête `Authorization: Bearer <clé>`) : `/v1/sante`, `/v1/prix?metier=&q=`, `/v1/ouvrages`, `/v1/besoins?ouvrage=<n°>:<quantité>`.
- Seuls les prix validés sortent (`a_verifier=1` ajoute ceux à vérifier). Écoute sur ce PC uniquement : ne pas l'exposer sur Internet.
- Raccordement de ChantierBot : `integration/chantierbot/README.md`.

## Ce que garantissent les contrôles, et leurs limites
- La citation doit exister dans le texte de la page, et le montant doit y être rattaché à des euros.
- HT/TTC n'est retenu que s'il est écrit dans la citation, sinon "inconnue".
- Ils ne prouvent PAS que le prix concerne la bonne prestation, la bonne unité ou la bonne zone,
  ni qu'il est juste ou récent. Toute donnée reste "à vérifier" tant que tu ne l'as pas validée.
- La date enregistrée est celle de la collecte, pas celle de publication de la page.
- `robots.txt` est respecté. Les conditions d'utilisation des sites restent à vérifier par toi avant d'approuver.
- Pages qui s'affichent seulement avec JavaScript, PDF : non gérés pour l'instant.

## Catalogue des métiers
`init` charge aussi `data/metiers-artisans.json` : 66 métiers au total avec le pilote. `metiers` les liste.
Liste écrite à la main, **non officielle** et incomplète (artisanat de l'alimentation non couvert) : noms et unités, **aucun prix**.
À faire corriger par des gens du métier. La NAFA officielle reste à importer.

Les listes fournies ne sont qu'un point de départ.
Pour le catalogue officiel : fichier CSV `code;libelle`, puis `npm run langile -- importer-catalogue <fichier>`.

## Pas encore fait
Règles de quantité réelles, temps de pose, TVA et règles des métiers, détection des doublons entre sources et des prix anormaux
ou anciens, lecture fiable des tableaux, analyse de photo, suivi du stock (côté ChantierBot), planification automatique,
accès en ligne, Supabase, MCP, interface web, catalogue officiel des métiers,
connexion directe aux fournisseurs, import Excel ou FAB-DIS (l'import CSV d'un tarif est dans `integration/chantierbot/`).

## Chantier : Langile propose, tu choisis

```
npm run langile -- init
npm run langile -- proposer Maçon "Monter un mur de clôture en parpaings"
npm run langile -- retirer <n° article>            (ce qui est inutile)
npm run langile -- sources-chantier 1              (ouvre et vérifie les pages)
npm run langile -- approuver <n° pages>
npm run langile -- extraire
npm run langile -- options 1                       (vérifie chaque prix sur sa page)
npm run langile -- valider <n° prix>
npm run langile -- choisir <n° article> <n° prix> [quantité]
npm run langile -- selection 1                     (brouillon + exports/chantier-1.csv)
```

- Le modèle propose des noms d'articles, jamais de quantité ni de prix. Sa liste peut être incomplète ou fausse.
- La recherche se fait seule (3 pages par article). Aucune page n'est lue sans ton accord.
- La quantité est saisie par toi, dans l'unité du prix. Aucun total n'est fait : HT/TTC, unités et conditionnements ne sont pas harmonisés.
- Pour une désignation précise : `ajouter-article 1 Maçon materiau "Parpaing 20x20x50"`, puis `chercher-chantier 1`.
- Langile s'annonce comme robot (`LangileBot`) et respecte robots.txt. Il ne se fait pas passer pour un humain et ne contourne pas les blocages.
  Pour un site qui le refuse : demander l'autorisation, utiliser une API ou un tarif fourni par le fournisseur.
- Pas encore fait : photo du chantier, caractéristiques de location (durée, caution, assurance), stock, devis final.

