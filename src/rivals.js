// Direct competitors: repos that do the same job. GitHub cannot say this (two of them may share no language or topic),
// so they are written down here. Each group is a list of repos; a repo's rivals are the others in its groups.
export const RIVALS = [
  ['walidboulanouar/freefall', 'flisk-sh/control'], // talk to your Mac and it does it
];

const low = (x) => String(x || '').toLowerCase();
const topicsOf = (p) => String(p.topics || '').split(',').filter(Boolean);

export const rivalsOf = (repo) => RIVALS.filter((g) => g.some((r) => low(r) === low(repo))).flat().filter((r) => low(r) !== low(repo));

// The listed rivals of p among `rows`, and its alternatives: rivals first, then by shared topics, then the same language.
export function alternatives(p, rows, n = 4) {
  const want = rivalsOf(p.repo).map(low), mine = new Set(topicsOf(p));
  const rivals = rows.filter((r) => want.includes(low(r.repo)));
  const score = (r) => [rivals.includes(r) ? 1 : 0, topicsOf(r).filter((t) => mine.has(t)).length, r.language === p.language ? 1 : 0];
  const rest = rows.filter((r) => r.slug !== p.slug).map((r) => [r, score(r)])
    .sort(([, a], [, b]) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
  return { rivals, alts: rest.slice(0, n).map(([r]) => r) };
}
