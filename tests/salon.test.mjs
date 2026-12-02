// Cas réel : chaque catégorie affiche une grille, puis une ligne datée, puis une autre grille.
import test from 'node:test';
import assert from 'node:assert/strict';
import { contexteDe } from '../src/contexte.mjs';
import { controler } from '../src/verif.mjs';
import { lignesNonReprises } from '../src/oublis.mjs';

const DATE = 'Tarifs à compter du 1er mars 2026';
const page = `Tarifs
Petits chiens < 10 kg
Bain retouches 20€ à 30€,
Tonte 40€,
Coupe pantalon 44€,
Coupe ciseaux 50€.
${DATE}
Bain retouches 30€ à 55€,
Tonte 48€,
Coupe pantalon 52€,
Coupe ciseaux 60€.
Chiens moyens 11 & 35 kg
Bain retouches 30€ à 50€,
Tonte 50€,
Coupe pantalon 54€,
Coupe ciseaux 60€.
${DATE}
Bain retouches 45€ à 85€,
Tonte 58€,
Coupe pantalon 62€,
Coupe ciseaux 70€.
chats
Démêlage 20€ la demi-heure,
Bain retouches 50€,
${DATE}
Démêlage 26€ la demi-heure,
Bain retouches poil long (maine coon, persan …) 62€.
Autres prestations
Ongles 5€,
Retouches 5€.`;
const titres = new Set(['Petits chiens < 10 kg', 'Chiens moyens 11 & 35 kg', 'chats', 'Autres prestations']);
const date = (citation) => contexteDe(citation, page, titres).mention_date;

test('une date ne passe pas à la catégorie suivante', () => {
  for (const c of ['Bain retouches 20€ à 30€,', 'Bain retouches 30€ à 50€,', 'Tonte 50€,', 'Coupe pantalon 54€,', 'Bain retouches 50€,', 'Ongles 5€,']) {
    assert.equal(date(c), null, c);
  }
  for (const c of ['Bain retouches 30€ à 55€,', 'Bain retouches 45€ à 85€,', 'Tonte 58€,', 'Démêlage 26€ la demi-heure,']) {
    assert.equal(date(c), DATE, c);
  }
});

const brut = (citation, montant) => ({ type: 'prix_prestation', libelle: 'x', montant_min: montant, montant_max: montant, unite: 'inconnue', citation });

test('la ponctuation finale changée par le modèle est tolérée, pas le reste', () => {
  assert.equal(controler(brut('Coupe ciseaux 50€,', 50), page).donnee.citation, 'Coupe ciseaux 50€');
  assert.ok(controler(brut('Bain retouches poil long (maine coon, persan …) 62€,', 62), page).ok);
  assert.equal(controler(brut('Coupe ciseaux 55€,', 55), page).ok, false);
  assert.equal(controler(brut('Coupe ciseaux 5', 5), page).ok, false);
});

test('même citation dans deux grilles : contexte incertain', () => {
  const c = contexteDe('Coupe ciseaux 60€', page, titres);
  assert.equal(c.mention_date, null);
  assert.match(c.alerte, /plusieurs endroits/);
});

const donnee = (citation, montant_min, montant_max = montant_min) => ({ citation, montant_min, montant_max });

test('les lignes avec un prix non reprises sont repérées', () => {
  const p = `chats
Tonte + bain 45€,
Tonte seule 30€.
Bain retouches 20€ à 30€,
Forfait 40€ puis 10€ par nœud.
Coupe ciseaux 60€.
Chiens
Coupe ciseaux 60€.
Sur devis`;
  const r = lignesNonReprises(p, titres, [donnee('Tonte seule 30€.', 30), donnee('Bain retouches 20€ à 30€,', 20, 30),
    donnee('Forfait 40€ puis 10€ par nœud.', 40), donnee('Coupe ciseaux 60€', 60), donnee('Texte disparu 9€', 9)]);
  assert.equal(r.avecPrix, 6);
  assert.deepEqual(r.manquantes.map((m) => [m.ligne.split(' ')[0], m.raison.split(' :')[0]]), [
    ['Tonte', 'non reprise'], ['Forfait', 'reprise en partie'],
    ['Coupe', 'citation à plusieurs endroits'], ['Coupe', 'citation à plusieurs endroits']]);
  assert.equal(r.introuvables, 1);
});

test('le même montant repris ailleurs ne couvre pas une autre ligne', () => {
  const r = lignesNonReprises('Tonte 30€.\nTonte seule 30€.', new Set(), [donnee('Tonte seule 30€.', 30)]);
  assert.deepEqual(r.manquantes.map((m) => m.ligne), ['Tonte 30€.']);
});
