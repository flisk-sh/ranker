// Competitors, worked out from what each repo says about itself: its name, description and topics. Nothing is listed by hand.
// A repo can also name one outright, with the topic `<name>-alternative` or `alternative-to-<name>`, or "alternative to
// <name>" in its description; the two then show each other first.
import { isAwesome } from './score.js';

const STOP = new Set('a an and are as at be by can for from get how in into is it its of on or that the this to use using with without you your my our we any all no not one more most best free open source opensource tool app project simple fast easy new build built based just like via up out do does'.split(' '));
// Alike enough to call competitors: the share of rare words two repos have in common (cosine of IDF weights).
const MIN_SCORE = 0.2, MIN_WORDS = 2;

const words = (s) => (String(s).toLowerCase().replace(/https?:\/\/\S+/g, ' ').match(/[\p{L}\p{N}]+/gu) || [])
  .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('os') ? w.slice(0, -1) : w))
  .filter((w) => w.length > 1 && !STOP.has(w));
const key = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// The product names a repo says it is an alternative to.
function claims(p) {
  const out = String(p.topics || '').split(',').map((t) => /^alternative-to-(.+)$/.exec(t)?.[1] || /^(.+)-alternative$/.exec(t)?.[1]).filter(Boolean).map(key);
  const said = /\balternative to ((?:[\p{L}\p{N}._-]+ ?){1,3})/iu.exec(p.tagline || '')?.[1].trim().split(' ') || [];
  for (let n = said.length; n > 0; n--) out.push(key(said.slice(0, n).join(' ')));
  return out;
}

// Takes ranked rows (slug, name, tagline, topics, stars) and returns slug -> up to `n` competitor slugs.
export function competitors(rows, n = 4) {
  const list = rows.filter((p) => !isAwesome(p));
  const docs = list.map((p) => [...new Set(words(`${p.name} ${p.tagline} ${p.topics}`))]);
  const posting = new Map();
  docs.forEach((d, i) => d.forEach((w) => (posting.get(w) || posting.set(w, []).get(w)).push(i)));
  const weight = new Map([...posting].map(([w, at]) => [w, Math.log(list.length / at.length) ** 2]));
  const norm = docs.map((d) => Math.sqrt(d.reduce((a, w) => a + weight.get(w), 0)));

  // Names are not unique on GitHub: a claim points at the most starred product of that name.
  const byName = new Map();
  list.forEach((p, i) => { const k = key(p.name), at = byName.get(k); if (at === undefined || p.stars > list[at].stars) byName.set(k, i); });
  const named = list.map(() => new Set());
  list.forEach((p, i) => { const j = claims(p).map((c) => byName.get(c)).find((x) => x !== undefined && x !== i); if (j !== undefined) { named[i].add(j); named[j].add(i); } });

  const index = new Map(list.map((p, i) => [p.slug, i]));
  return (slug) => {
    const i = index.get(slug);
    if (i === undefined) return [];
    const shared = new Map();
    for (const w of docs[i]) for (const j of posting.get(w)) {
      if (j === i) continue;
      const s = shared.get(j) || shared.set(j, { sum: 0, words: 0 }).get(j);
      s.sum += weight.get(w);
      s.words++;
    }
    const alike = [...shared].map(([j, s]) => [j, s.words >= MIN_WORDS && s.sum ? s.sum / (norm[i] * norm[j]) : 0])
      .filter(([j, score]) => score >= MIN_SCORE && !named[i].has(j)).sort((a, b) => b[1] - a[1]).map(([j]) => j);
    const first = [...named[i]].sort((a, b) => list[b].stars - list[a].stars);
    return [...first, ...alike].slice(0, n).map((j) => list[j].slug);
  };
}
