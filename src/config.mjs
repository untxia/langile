import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const CONFIG = {
  base: process.env.LANGILE_DB || path.join(RACINE, 'data', 'langile.db'),
  fichierCle: process.env.LANGILE_FICHIER_CLE || path.join(RACINE, 'data', 'cle-api'),
  ollamaUrl: process.env.OLLAMA_URL || 'http://127.0.0.1:11434',
  modele: process.env.LANGILE_MODELE || 'qwen3:8b',
  searxngUrl: process.env.SEARXNG_URL || 'http://127.0.0.1:8888',
  zone: 'Pays Basque Béarn',
  agent: 'LangileBot/0.1 (collecte de prix a petit volume)',
  delaiMs: 20000,
  tailleMaxOctets: 2_000_000,
  pauseMs: 2000,
};
