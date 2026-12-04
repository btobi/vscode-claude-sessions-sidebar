import { statusLists, type CardVM, type GroupVM, type ViewModel } from '../viewModel';

/** Reorders `next` cards to match the order of `shown` for ids present in both; new ids go last in their incoming order. */
function follow(next: CardVM[], shown: CardVM[]): CardVM[] {
  const rank = new Map(shown.map((c, i) => [c.id, i]));
  const known = next.filter(c => rank.has(c.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  return [...known, ...next.filter(c => !rank.has(c.id))];
}

/** Fresh content, but each group keeps the order currently on screen (`shown` is the order captured when the pointer entered the list). */
export function freezeOrder(next: ViewModel, shown: ViewModel): ViewModel {
  const groups: GroupVM[] = next.groups.map(g => {
    const before = shown.groups.find(s => s.key === g.key);
    return before ? { ...g, cards: follow(g.cards, before.cards) } : g;
  });
  return { ...next, groups, ...statusLists(groups) };
}

const sameIds = (a: CardVM[], b: CardVM[]): boolean => a.length === b.length && a.every((c, i) => c.id === b[i].id);

/** True when any group's card order (or membership) differs, compared per group so a card moving between groups is never masked. */
export function orderDiffers(shown: ViewModel, next: ViewModel): boolean {
  if (shown.groups.length !== next.groups.length) return true;
  return shown.groups.some((g, i) => g.key !== next.groups[i].key || !sameIds(g.cards, next.groups[i].cards));
}
