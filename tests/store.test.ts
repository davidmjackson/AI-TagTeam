import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RefereeError } from '../src/rules.js';
import { Store } from '../src/store.js';
import type { DebateState } from '../src/types.js';

const state = (id: string): DebateState => ({
  id,
  topic: 't',
  createdAt: '2026-10-16T00:00:00.000Z',
  transcriptPath: `docs/debates/${id}.md`,
  threadId: null,
  round: 0,
  maxRounds: 3,
  status: 'open',
  lastVerdict: null,
  lastClaude: '',
  lastChatGpt: '',
  agreedSolution: '',
  pendingPrompt: null,
  lastError: null,
  pendingCommit: null,
});

const fresh = async () => {
  const root = await mkdtemp(join(tmpdir(), 'tagteam-store-'));
  return { root, store: new Store(root), file: join(root, '.tagteam', 'state', 'd-1.json') };
};

describe('Store', () => {
  it('round-trips state and gitignores its folder', async () => {
    const { root, store } = await fresh();
    await store.save(state('d-1'));
    expect(await store.load('d-1')).toEqual(state('d-1'));
    expect(await store.exists('d-1')).toBe(true);
    expect(await store.exists('d-2')).toBe(false);
    expect(await readFile(join(root, '.tagteam', '.gitignore'), 'utf8')).toBe('*\n');
  });

  it('loads state written before pendingCommit existed', async () => {
    const { store, file } = await fresh();
    await store.save(state('d-1'));
    const old: Partial<DebateState> = state('d-1');
    delete old.pendingCommit;
    await writeFile(file, JSON.stringify(old));
    expect((await store.load('d-1')).pendingCommit).toBeNull();
  });
});

describe('Store errors', () => {
  it('reports an unknown debate', async () => {
    const { store } = await fresh();
    await expect(store.load('missing')).rejects.toThrow('No debate with id "missing"');
  });

  it.each([
    ['{broken', /unreadable/],
    ['{"id":"d-1"}', /invalid/],
    [JSON.stringify({ ...state('other'), id: 'other' }), /invalid/],
  ])('rejects bad state %s', async (text, message) => {
    const { store, file } = await fresh();
    await store.save(state('d-1'));
    await writeFile(file, text);
    await expect(store.load('d-1')).rejects.toThrow(message);
  });

  it('rejects path-like ids before touching disk', async () => {
    const { store } = await fresh();
    await expect(store.load('../../etc/passwd')).rejects.toThrow(RefereeError);
  });
});

describe('Store symlinks', () => {
  it('refuses to overwrite through a planted .tagteam/.gitignore symlink', async () => {
    const { root, store } = await fresh();
    const target = join(root, 'victim.txt');
    await writeFile(target, 'keep me');
    await mkdir(join(root, '.tagteam'));
    await symlink(target, join(root, '.tagteam', '.gitignore'));
    await expect(store.save(state('d-1'))).rejects.toThrow(/symlink/);
    expect(await readFile(target, 'utf8')).toBe('keep me');
  });

  it('refuses a symlinked state directory', async () => {
    const { root, store } = await fresh();
    const elsewhere = await mkdtemp(join(tmpdir(), 'tagteam-elsewhere-'));
    await symlink(elsewhere, join(root, '.tagteam'));
    await expect(store.save(state('d-1'))).rejects.toThrow(/symlink/);
  });
});

describe('Store locks', () => {
  it('grants one lock at a time and releases it', async () => {
    const { store } = await fresh();
    expect(await store.tryLock('d-1')).toBe(true);
    expect(await store.tryLock('d-1')).toBe(false);
    expect((await store.lockInfo('d-1'))?.pid).toBe(process.pid);
    await store.unlock('d-1');
    expect(await store.lockInfo('d-1')).toBeNull();
    expect(await store.tryLock('d-1')).toBe(true);
  });

  it.each([
    [
      'a lock from a dead process',
      '{"pid":999999999,"since":"2026-01-01T00:00:00Z"}',
      /pid 999999999 since 2026/,
    ],
    ['an unreadable lock', 'garbage', /unknown process/],
  ])('refuses %s with recovery steps and never reclaims it', async (_label, content, owner) => {
    const { root, store } = await fresh();
    await store.tryLock('d-1');
    const lockFile = join(root, '.tagteam', 'state', 'd-1.lock');
    await writeFile(lockFile, content);
    await expect(store.lock('d-1')).rejects.toThrow(owner);
    await expect(store.lock('d-1')).rejects.toThrow(`delete ${lockFile}`);
    expect(await readFile(lockFile, 'utf8')).toBe(content);
  });
});
