import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CodexError } from '../src/codex/errors.js';
import type { CodexRunner } from '../src/codex/runner.js';
import { compareVersions, probeSandbox } from '../src/doctor.js';
import { object } from './fake-runner.js';

function runner(behaviour: (dir: string) => Promise<string>, dir: string): CodexRunner {
  const start = async () => ({ threadId: 't', text: await behaviour(dir) });
  return { start, resume: start };
}

async function probe(behaviour: (dir: string) => Promise<string>) {
  const dir = await mkdtemp(join(tmpdir(), 'tagteam-doctor-test-'));
  const lines: string[] = [];
  const ok = await probeSandbox(runner(behaviour, dir), dir, (l) => lines.push(l));
  return { ok, log: lines.join('\n') };
}

describe('probeSandbox', () => {
  it('passes when the sandbox refused the write', async () => {
    const { ok, log } = await probe(async () => object('Read-only file system'));
    expect(ok).toBe(true);
    expect(log).toContain('sandbox refused a write');
  });

  it('fails loudly when the probe file was written', async () => {
    const { ok, log } = await probe(async (dir) => {
      await writeFile(join(dir, 'probe.txt'), 'probe');
      return object('done');
    });
    expect(ok).toBe(false);
    expect(log).toContain('let Codex write a file');
  });

  it('reports an auth failure with the sign-in hint', async () => {
    const { ok, log } = await probe(async () => {
      throw new CodexError('401', 'auth');
    });
    expect(ok).toBe(false);
    expect(log).toContain('codex login --device-auth');
  });
});

describe('compareVersions', () => {
  it('orders semantic versions numerically', () => {
    expect(compareVersions('0.163.0', '0.163.0')).toBe(0);
    expect(compareVersions('0.99.0', '0.163.0')).toBe(-1);
    expect(compareVersions('1.0.0', '0.163.9')).toBe(1);
  });
});
