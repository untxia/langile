const ENTITES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€', eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', acirc: 'â', ccedil: 'ç', ocirc: 'ô', ucirc: 'û', icirc: 'î', sup2: '²', sup3: '³', rsquo: '’' };

export function htmlVersTexte(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|table|section|article)\s*>|<br\s*\/?>/gi, '\n')
    .replace(/<\/(td|th)\s*>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (tout, e) => {
      if (e[0] !== '#') return ENTITES[e.toLowerCase()] ?? tout;
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return n <= 0x10ffff ? String.fromCodePoint(n) : tout;
    })
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n[\n ]*/g, '\n')
    .trim();
}

/** Ne garde que les passages autour des montants, avec leur intertitre et les mentions de date. */
export function passagesAvecPrix(texte, maximum = 12000, estUtile = () => false) {
  const lignes = texte.split('\n');
  const garder = new Set();
  lignes.forEach((l, i) => {
    if (!/€|\beuros?\b/i.test(l)) return;
    for (let j = i - 2; j <= i + 1; j++) if (j >= 0 && j < lignes.length) garder.add(j);
    for (let j = i - 3; j >= 0 && i - j <= 15; j--) {
      if (estUtile(lignes[j])) { garder.add(j); break; }
    }
  });
  return [...garder].sort((a, b) => a - b).map((i) => lignes[i]).join('\n').slice(0, maximum);
}
