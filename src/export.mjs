const cellule = (v) => {
  let s = v == null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // évite qu'Excel exécute une formule
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function versCsv(lignes) {
  if (!lignes.length) return '';
  const cles = Object.keys(lignes[0]);
  return '﻿' + [cles.join(';'), ...lignes.map((l) => cles.map((c) => cellule(l[c])).join(';'))].join('\r\n') + '\r\n';
}
