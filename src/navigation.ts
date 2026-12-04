import type { ViewModel } from './viewModel';

/** Next/previous session in displayed order (open card groups; collapsed groups and done excluded), wrapping around. */
export function nextId(vm: Pick<ViewModel, 'groups'>, activeId: string | undefined, dir: 1 | -1): string | undefined {
  const ids = vm.groups.filter(g => g.open).flatMap(g => g.cards).map(c => c.id);
  if (ids.length === 0) return undefined;
  const i = activeId === undefined ? -1 : ids.indexOf(activeId);
  if (i < 0) return dir === 1 ? ids[0] : ids[ids.length - 1];
  return ids[(i + dir + ids.length) % ids.length];
}

/** Next waiting session after `activeId` in displayed order (wrapping); undefined when none is waiting. */
export function nextWaitingId(vm: Pick<ViewModel, 'waiting'>, activeId: string | undefined): string | undefined {
  const ids = vm.waiting.map(c => c.id);
  if (ids.length === 0) return undefined;
  const i = activeId === undefined ? -1 : ids.indexOf(activeId);
  if (i < 0) return ids[0];
  // Only one waiting session and it is already active: nothing to move to.
  return ids.length === 1 ? undefined : ids[(i + 1) % ids.length];
}
