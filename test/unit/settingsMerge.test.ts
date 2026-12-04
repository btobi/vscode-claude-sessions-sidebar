import { describe, expect, it } from 'vitest';
import { HOOK_EVENTS } from '../../src/types';
import { MARKER, addHooks, hookEntry, hookStatus, removeHooks } from '../../src/hook/settingsMerge';

const entry = hookEntry('/usr/bin/node', `/home/user/.claude/${MARKER}`);
const userStop = { hooks: [{ type: 'command', command: 'echo done' }] };
const userPre = { matcher: 'Bash', hooks: [{ type: 'command', command: 'lint.sh' }] };
const withHooks = () => ({ model: 'opus', hooks: { PreToolUse: [userPre], Stop: [userStop] } });

describe('settingsMerge', () => {
  it('hookEntry has the exact shape', () => {
    expect(entry).toEqual({ type: 'command', command: '/usr/bin/node', args: [`/home/user/.claude/${MARKER}`], async: true, timeout: 5 });
  });

  it('adds 12 entries and keeps user hooks', () => {
    const s = withHooks();
    const out = addHooks(s, entry);
    expect(Object.keys(out.hooks).sort()).toEqual([...HOOK_EVENTS, 'PreToolUse'].sort());
    for (const ev of HOOK_EVENTS) {
      expect(out.hooks[ev].flatMap((g: any) => g.hooks).filter((h: any) => h.args?.[0]?.includes(MARKER))).toEqual([entry]);
    }
    expect(out.hooks.PreToolUse).toEqual([userPre]);
    expect(out.hooks.Stop[0]).toEqual(userStop);
    expect(out.model).toBe('opus');
    expect(s).toEqual(withHooks()); // input not mutated
  });

  it('idempotent', () => {
    const once = addHooks(withHooks(), entry);
    expect(addHooks(once, entry)).toEqual(once);
  });

  it('replaces outdated entry', () => {
    const once = addHooks(withHooks(), entry);
    const moved = hookEntry('/opt/node', `/x/${MARKER}`);
    const out = addHooks(once, moved);
    for (const ev of HOOK_EVENTS) {
      const ours = out.hooks[ev].flatMap((g: any) => g.hooks).filter((h: any) => h.args?.[0]?.includes(MARKER));
      expect(ours).toEqual([moved]);
    }
    expect(out.hooks.Stop[0]).toEqual(userStop);
  });

  it('collapses duplicate marked entries', () => {
    const s = { hooks: { Stop: [{ hooks: [entry] }, { hooks: [entry, { type: 'command', command: 'x' }] }] } };
    const out = addHooks(s, entry);
    expect(out.hooks.Stop).toEqual([{ hooks: [entry] }, { hooks: [{ type: 'command', command: 'x' }] }]);
  });

  it('remove restores original', () => {
    for (const s of [withHooks(), { model: 'x' }, {}, { hooks: {} }]) {
      const had = Object.prototype.hasOwnProperty.call(s, 'hooks');
      expect(removeHooks(addHooks(s, entry), had)).toEqual(s);
    }
  });

  it('removes hooks matching the marker via command too, and nothing else', () => {
    const s = { hooks: { Stop: [{ hooks: [{ type: 'command', command: `node ${MARKER}` }, { type: 'command', command: 'keep' }] }] } };
    expect(removeHooks(s, true)).toEqual({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'keep' }] }] } });
  });

  it('hookStatus', () => {
    const full = addHooks({}, entry);
    expect(hookStatus(full)).toBe('installed');
    expect(hookStatus({})).toBe('missing');
    expect(hookStatus({ ...full, allowManagedHooksOnly: true })).toBe('blocked');
    expect(hookStatus({ ...full, disableAllHooks: true })).toBe('blocked');
    const partial = structuredClone(full);
    delete partial.hooks.SessionEnd;
    expect(hookStatus(partial)).toBe('outdated');
  });
});
