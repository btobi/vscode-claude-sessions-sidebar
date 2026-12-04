import { describe, it, expect } from 'vitest';
import { belongsToWorkspace, normalizePath } from '../../src/store/workspaceFilter';

describe('workspaceFilter', () => {
  it('inside folder', () => {
    expect(belongsToWorkspace({ cwd: '/a/foo/src' }, ['/a/foo'], 'linux')).toBe(true);
  });
  it('equal folder', () => {
    expect(belongsToWorkspace({ cwd: '/a/foo' }, ['/a/foo/'], 'linux')).toBe(true);
  });
  it('sibling with shared prefix is outside', () => {
    expect(belongsToWorkspace({ cwd: '/a/foobar' }, ['/a/foo'], 'linux')).toBe(false);
  });
  it('projectDir wins over cwd', () => {
    expect(belongsToWorkspace({ cwd: '/elsewhere', projectDir: '/a/foo' }, ['/a/foo'], 'linux')).toBe(true);
    expect(belongsToWorkspace({ cwd: '/a/foo', projectDir: '/elsewhere' }, ['/a/foo'], 'linux')).toBe(false);
  });
  it('worktree under .claude/worktrees is inside', () => {
    expect(belongsToWorkspace({ cwd: '/a/foo/.claude/worktrees/w1' }, ['/a/foo'], 'linux')).toBe(true);
  });
  it('win32 paths case-insensitive with backslashes', () => {
    expect(belongsToWorkspace({ cwd: 'C:\\Repo\\x' }, ['c:/repo'], 'win32')).toBe(true);
    expect(normalizePath('C:\\Repo\\x\\', 'win32')).toBe('c:/repo/x');
  });
  it('no dir or no folders is outside', () => {
    expect(belongsToWorkspace({}, ['/a'], 'linux')).toBe(false);
    expect(belongsToWorkspace({ cwd: '/a' }, [], 'linux')).toBe(false);
  });
});
