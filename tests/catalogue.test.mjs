// Données fictives : aucun fournisseur ni prix réel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lireTarif, lireNombre, proposerArticles, preparerCommandes } from '../integration/chantierbot/catalogue-fournisseur.mjs';
import { construireListeAchats } from '../integration/chantierbot/liste-achats.mjs';

const colonnes = { reference: 'Ref', designation: 'Libellé', prix: 'Prix net', unite: 'UV', stock: 'Dispo' };
const options = { fournisseur: 'Négoce Fictif', taxe: 'HT', date: '2026-11-01', agence: 'Agence test', stockReleveLe: '2026-11-30T08:00:00Z' };
const csv = '﻿Ref;Libellé;Prix net;UV;Dispo\r\nA1;"Colle carrelage ; sac 25 kg";"1 012,50 €";sac;10\r\nA2;Croisillons;3,20;sachet;\r\n'
  + 'A3;Prix flou;1.234;u;1\r\nA4;Double;2;u;1\r\nA4;Double bis;3;u;1\r\nA4;Double ter;4;u;1\r\n';

test('tarif : prix ambigus et doublons écartés, stock vide = inconnu', () => {
  const { articles, erreurs } = lireTarif(csv, colonnes, options);
  assert.deepEqual(articles.map((a) => a.reference), ['A1', 'A2']);
  assert.equal(articles[0].prix, 1012.5);
  assert.equal(articles[0].designation, 'Colle carrelage ; sac 25 kg');
  assert.equal(articles[1].stock, null);
  assert.deepEqual(erreurs.map((e) => e.ligne), [4, 6, 7]);
  assert.match(erreurs[1].raison, /toutes ses lignes/);
  assert.deepEqual([lireNombre('1,234.50'), lireNombre('12.50'), lireNombre('-3')], [null, 12.5, null]);
  assert.throws(() => lireTarif(csv, colonnes, { ...options, taxe: undefined }), /HT ou TTC/);
  assert.throws(() => lireTarif(csv, colonnes, { ...options, agence: null }), /agence/);
  assert.throws(() => lireTarif(csv, { ...colonnes, prix: 'Absente' }, options), /absente/);
});

test('commandes : référence confirmée, arrondi à l\'unité vendue, stock daté', () => {
  const { articles } = lireTarif(csv, colonnes, options);
  assert.equal(proposerArticles('Colle à carrelage', articles)[0].reference, 'A1');
  const { lignes } = construireListeAchats({
    besoins: [{ article: 'Colle à carrelage', categorie: 'materiau', unite: 'kg', quantite_exacte: 130, conditionnement: 20 },
      { article: 'Croisillons', categorie: 'materiau', unite: 'unité', quantite_exacte: 300 }],
    stock: [{ article: 'Colle à carrelage', unite: 'kg', quantite: 20 }],
  });
  const choix = [{ article: 'Colle à carrelage', unite: 'kg', fournisseur: 'Négoce Fictif', reference: 'A1', contenance: 25 }];
  const r = preparerCommandes({ lignes, catalogue: articles, choix, maintenant: Date.parse('2026-11-30T17:00:00Z') });
  const [l] = r.commandes[0].lignes;
  // 130 kg − 20 en stock = 110 kg → 5 sacs de 25 kg (et non l'arrondi par 20 kg de la règle).
  assert.deepEqual([l.nombre, l.cout, l.stock.etat], [5, 5062.5, 'suffisant au relevé']);
  assert.deepEqual(r.commandes[0].totaux, { HT: 5062.5 });
  assert.equal(r.a_traiter[0].article, 'Croisillons');
  assert.equal(r.statut, 'brouillon');
  const tard = preparerCommandes({ lignes, catalogue: articles, choix, maintenant: Date.parse('2026-12-03T08:00:00Z') });
  assert.match(tard.commandes[0].lignes[0].stock.etat, /reconfirmer/);
  const double = preparerCommandes({ lignes, catalogue: articles, choix: [...choix, { ...choix[0], reference: 'A2' }] });
  assert.equal(double.commandes.length, 0);
});
