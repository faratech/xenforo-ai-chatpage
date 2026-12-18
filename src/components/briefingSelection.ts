import type { Evidence, ForumFinding, ForumItem, ForumPage } from '../services/memberForum';

export type Story = {
  lead: ForumItem;
  refs: ForumItem[];
  finding?: ForumFinding;
};

export function evidenceFor(p: ForumItem, items: ForumItem[] = []): Evidence {
  return {
    id: p.id, revision: p.revision, ...(p.passage && { passage: p.passage }),
    ...(p.linkedTo && items.some(row => row.id === p.linkedTo) ? { anchor: p.linkedTo } : {}),
  };
}

export const citedJob = (items: ForumItem[], page?: ForumPage) => ({
  ids: items.map(row => row.id),
  ...(page?.edition && { evidence: items.map(row => evidenceFor(row, items)) }),
});

export function isNew(p: ForumItem) {
  return !!p.change && p.change !== 'seen';
}

export function sourceName(p: ForumItem) {
  if (p.type === 'tutorials') return p.reference ? 'Reference guide' : 'Tutorial';
  if (p.type === 'alerts') return 'Security alert';
  if (p.type === 'news') return 'Windows News';
  if (p.assistant) return 'AI reply';
  return p.accepted ? 'Accepted answer' : 'Member post';
}

export function primaryAction(story: Story, replyAllowed: boolean, builds: boolean) {
  const { lead, finding, refs } = story;
  if (replyAllowed && finding?.kind === 'follow_up' && lead.canReply) return 'reply';
  if (builds && refs.some(p => p.codes?.some(code => /^KB\d+$/.test(code)))) return 'build';
  if (finding?.next === 'compare' && refs.length > 1) return 'compare';
  if (refs.some(p => p.type === 'tutorials')) return 'setting';
  return refs.length > 1 ? 'compare' : 'read';
}

/** Reserve room for a lead, one relevant news item and a reusable guide.
 * Supporting passages are attached to the discussion, never separate leads. */
export function selectEdition(groups: ForumItem[][]) {
  const candidates = groups.map(group => group.filter(p => p.public && p.useful && p.excerpt)
    .sort((a, b) => Number(a.change === 'seen') - Number(b.change === 'seen'))).filter(g => g.length);
  const articles = candidates.flat().filter(p => p.article);
  const primary = candidates.filter(([p]) => !p.article);
  const order = (p: ForumItem) => p.kind === 'quote' || p.kind === 'mention' ? 0
    : (p.tracked && isNew(p)) || p.issue ? 1 : p.correction || p.accepted || isNew(p) ? 2
    : p.kind === 'own' ? 3 : p.kind === 'community' ? 6 : 4;
  const rank = (a: ForumItem, b: ForumItem) => Number(!!a.reduced) - Number(!!b.reduced)
    || Number(a.change === 'seen') - Number(b.change === 'seen') || order(a) - order(b);
  primary.sort(([a], [b]) => rank(a,b));
  const extra = articles.filter(p => !p.linkedTo && !p.reduced).sort((a, b) =>
    Number(!!b.issue) - Number(!!a.issue) || Number(!!b.match) - Number(!!a.match) || b.time - a.time);
  const preferred = primary.map(g => g[0]).filter(p => p.kind !== 'community');
  const leads = [...preferred, ...extra.filter(p => p.issue && p.change !== 'seen')]
    .sort(rank).slice(0, 3);
  if (!leads.length && primary.length) leads.push(primary[0][0]);
  for (const type of ['news', 'tutorials', 'alerts']) {
    if (leads.length >= 3) break;
    const candidate = extra.find(p => p.type === type && !leads.includes(p));
    if (candidate && !articles.some(p => p.type === type && leads.some(l => l.id === p.linkedTo || l === p))) leads.push(candidate);
  }
  for (const [post] of primary) if (leads.length < 3 && !leads.includes(post)) leads.push(post);
  if (!leads.length) leads.push(...articles.slice(0, 2));
  const conversations = primary.filter(([p]) => leads.includes(p));
  const related = leads.map(p => articles.filter(a => a.linkedTo === p.id));
  const ordered = [
    ...leads,
    ...related.flatMap(links => links.slice(0, 1)),
    ...related.flatMap(links => links.slice(1, 2)),
    ...conversations.flatMap(group => group.slice(1, 2)),
    ...related.flatMap(links => links.slice(2)),
    ...conversations.flatMap(group => group.slice(2)),
  ];
  return [...new Set(ordered)].slice(0, 6);
}

export function storiesFor(sources: ForumItem[], findings: ForumFinding[], focused: boolean): Story[] {
  const result: Story[] = [];
  const seen = new Set<number>();
  for (const f of findings) {
    const refs = sources.filter(p => f.ids.includes(p.id)).sort((a,b) => f.ids.indexOf(a.id) - f.ids.indexOf(b.id));
    if (!refs.length || refs.length !== f.ids.length) continue;
    const lead = refs.find(p => !p.article) ?? sources.find(p => p.id === refs[0].linkedTo) ?? refs[0];
    const attached = sources.filter(p => p.linkedTo === lead.id);
    const group = [...new Set([lead, ...refs, ...attached])];
    if (!focused && seen.has(lead.thread)) continue;
    result.push({ lead, refs: group, finding: f });
    group.forEach(p => seen.add(p.thread));
  }
  if (!focused || !findings.length) {
    for (const lead of sources) {
      if (seen.has(lead.thread) || lead.linkedTo && sources.some(p => p.id === lead.linkedTo)) continue;
      const refs = sources.filter(p => p.thread === lead.thread || p.linkedTo === lead.id);
      result.push({ lead, refs });
      refs.forEach(p => seen.add(p.thread));
    }
  }
  return result.slice(0, focused ? 4 : 3);
}

export function editionKey(page: ForumPage, sources: ForumItem[]) {
  const p = page.preferences;
  return JSON.stringify(['edition-2.1', page.community, p.automatic, p.news, p.tutorials, p.alerts, p.topics, p.muted,
    sources.map(row => [row.id, row.revision, row.passage, row.linkedTo]).sort()]);
}
