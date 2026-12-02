# Langile

[Français](README.md) | **English**

An agent that collects prices for the skilled trades. Every record keeps its source, its collection date and the exact quote.
Standalone agent: no link with Jakin. No npm packages to install.

The command line, its output and the data are in French. Commands are shown below exactly as you must type them.

## Requirements
- Node 22.13 or later (`node --version`)
- Ollama running, with the `qwen3:8b` model (`ollama list`)
- Docker, only for automatic search

## First run (terminal opened in this folder)
    npm test
    npm run langile -- init
    docker compose up -d
    npm run langile -- diagnostic

## Usage
    npm run langile -- chercher Paysagiste 2     (finds sources; "Paysagiste" = landscaper)
    npm run langile -- sources                   (you review them)
    npm run langile -- approuver 1 3             (you approve the ones you want)
    npm run langile -- extraire                  (reads the approved pages)
    npm run langile -- exporter                  (table: exports/donnees.csv, opens in Excel)
    npm run langile -- valider 1 2               (validate, after checking the source)
    npm run langile -- rejeter 3                 (reject)

Without Docker: `npm run langile -- prestations Plombier` (lists a plumber's services), then `npm run langile -- ajouter-source <no.> <url>`.

To use another model (PowerShell): `$env:LANGILE_MODELE="model-name"`.

## Price context and sorting
- `donnees 18` shows the subheading, the date warnings and how the price relates to the service: `probable` (likely), `a_confirmer` (to be confirmed) or `autre` (other).
  This is sorting by keywords, not proof. A price classified as `autre` cannot be validated.
- A page with a dated price list is flagged: the agent does not decide which rate applies.
- `mention_date` is a dated line found above the price, in the same section (with no subheading in between).
  If it is empty, that does NOT mean "old rate": the connection simply has not been established.
- `oublis 18` rereads the page and lists the lines with a price in euros that were not picked up, without using the model.
  It cannot see a price written without "€" or "euros" next to the figure (a table with the unit in its header, for example),
  or anything missing from the text that was read (JavaScript, images, PDF). "Nothing to report" does not prove that everything was picked up.
- In `donnees`, `apres_date` flags a dated mention above the price, in the same section.
- `ecartees 18` lists the rejected lines; `apercu 18` shows the text the model received.
- A database created before this version is upgraded at launch. Run `relire <source no.>` then `extraire` to fill in the context.

## Materials, equipment and quantities
- `init` adds the landscaper's starter items (names only). `chercher Paysagiste 2 materiau` searches for their prices.
- No quantity rules are provided. Fill in `data/modele-ratios.csv` (make a copy of it) from data sheets you are allowed to use:
  quantity of the item per 1 unit of work, source, and a quote containing that figure. Then run `importer-ratios`, `ratios`, `valider-ratios`.
- Two validated rules for the same item and the same work create a conflict: nothing is chosen for you.

## Read-only API
    npm run langile -- creer-cle                 (creates the API key)
    npm run api
- Endpoints (header `Authorization: Bearer <key>`): `/v1/sante`, `/v1/prix?metier=&q=`, `/v1/ouvrages`, `/v1/besoins?ouvrage=<no.>:<quantity>`.
- Only validated prices are returned (`a_verifier=1` adds those still to be checked). It listens on this PC only: do not expose it to the Internet.
- Connecting ChantierBot: `integration/chantierbot/README.md` (in French).

## What the checks guarantee, and their limits
- The quote must exist in the text of the page, and the amount must be tied to euros.
- HT/TTC (excluding/including VAT) is recorded only if it is written in the quote; otherwise it is "inconnue" (unknown).
- The checks do NOT prove that the price is for the right service, the right unit or the right area,
  nor that it is correct or recent. All data remains "à vérifier" (to be checked) until you validate it.
- The recorded date is the collection date, not the page's publication date.
- `robots.txt` is respected. Checking each site's terms of use before approving it is up to you.
- Pages that only display with JavaScript, and PDFs, are not supported for now.

## Trades catalogue
`init` also loads `data/metiers-artisans.json`: 66 trades in total, including the pilot. `metiers` lists them.
This list was written by hand, is **unofficial** and incomplete (food trades are not covered): names and units, **no prices**.
It needs to be corrected by people in the trades. The official NAFA (the French classification of craft activities) has yet to be imported.

The lists provided are only a starting point.
For the official catalogue: a CSV file with `code;libelle`, then `npm run langile -- importer-catalogue <file>`.

## Not done yet
Real quantity rules, installation times, VAT and trade regulations, detection of duplicates between sources and of abnormal
or outdated prices, reliable table reading, photo analysis, stock tracking (on the ChantierBot side), automatic scheduling,
online access, Supabase, MCP, web interface, official trades catalogue,
direct connection to suppliers, Excel or FAB-DIS import (CSV import of a price list is in `integration/chantierbot/`).

## Job sites: Langile suggests, you choose

The example below is a mason ("Maçon") building a boundary wall out of concrete blocks.

```
npm run langile -- init
npm run langile -- proposer Maçon "Monter un mur de clôture en parpaings"
npm run langile -- retirer <item no.>              (remove what you don't need)
npm run langile -- sources-chantier 1              (open and check the pages)
npm run langile -- approuver <page nos.>
npm run langile -- extraire
npm run langile -- options 1                       (check each price on its page)
npm run langile -- valider <price no.>
npm run langile -- choisir <item no.> <price no.> [quantity]
npm run langile -- selection 1                     (draft + exports/chantier-1.csv)
```

- The model suggests item names, never quantities or prices. Its list may be incomplete or wrong.
- The search runs on its own (3 pages per item). No page is read without your approval.
- You enter the quantity yourself, in the unit of the price. No total is calculated: HT/TTC, units and packaging are not harmonised.
- For a specific product name: `ajouter-article 1 Maçon materiau "Parpaing 20x20x50"`, then `chercher-chantier 1`.
- Langile identifies itself as a robot (`LangileBot`) and respects robots.txt. It does not pose as a human and does not bypass blocks.
  If a site refuses it: ask for permission, use an API or use a price list provided by the supplier.
- Not done yet: job site photos, rental details (duration, deposit, insurance), stock, final quote.
