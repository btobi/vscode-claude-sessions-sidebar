import type { GroupVM, ViewModel } from '../viewModel';

/** A card group narrowed to the query; `count` is [matches, total]. */
export interface FilteredGroup extends GroupVM { count: [number, number] }

export interface FilteredView {
  groups: FilteredGroup[]; done: ViewModel['done'];
  counts: { done: [number, number] };
  doneOpen: boolean; query: string;
}

const norm = (q: string) => q.trim().toLowerCase();
const haystack = (x: { title: string; branch?: string }) => `${x.title}\n${x.branch ?? ''}`.toLowerCase();

export function filterView(vm: ViewModel, query: string, savedDoneOpen: boolean): FilteredView {
  const q = norm(query);
  const pick = <T extends { title: string; branch?: string }>(xs: T[]) => (q ? xs.filter(x => haystack(x).includes(q)) : xs);
  const done = pick(vm.done);
  // A collapsible group (like Done) opens while the query has matches in it, and returns to its saved state when cleared.
  const groups = vm.groups.map((g): FilteredGroup => {
    const cards = pick(g.cards);
    return { ...g, cards, count: [cards.length, g.cards.length], open: g.collapsible && q ? cards.length > 0 : g.open };
  });
  return {
    groups, done,
    counts: { done: [done.length, vm.done.length] },
    doneOpen: q ? done.length > 0 : savedDoneOpen,
    query: q,
  };
}

/** First case-insensitive match of the query within text, split into segments; null when no query or no match. */
export function highlight(text: string, query: string): { before: string; match: string; after: string } | null {
  const q = norm(query);
  if (!q) return null;
  const at = text.toLowerCase().indexOf(q);
  if (at < 0) return null;
  return { before: text.slice(0, at), match: text.slice(at, at + q.length), after: text.slice(at + q.length) };
}
