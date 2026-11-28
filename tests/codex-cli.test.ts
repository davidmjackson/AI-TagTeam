import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CodexCli,
  DETAIL_LIMIT,
  buildArgs,
  killAllCodex,
  truncate,
  type CodexCliOptions,
} from '../src/codex/cli.js';
import { CodexError } from '../src/codex/errors.js';

const FAKE = fileURLToPath(new URL('./fixtures/fake-codex.mjs', import.meta.url));
const options = (overrides: Partial<CodexCliOptions> = {}): CodexCliOptions => ({
  bin: FAKE,
  cwd: process.cwd(),
  model: 'gpt-test',
  schemaPath: '/abs/reply.schema.json',
  timeoutMs: 5_000,
  ...overrides,
});
const echoed = (text: string): { argv: string[]; stdin: string } =>
  JSON.parse(text) as { argv: string[]; stdin: string };

afterEach(() => {
  delete process.env.FAKE_CODEX_MODE;
});

describe('buildArgs', () => {
  const isolation = (args: string[]): string[] => args.slice(0, args.indexOf('--json'));

  it('starts read-only, isolated from user config, with the schema and stdin prompt', () => {
    const args = buildArgs(options(), null);
    expect(args.slice(0, 5)).toEqual([
      'exec',
      '-s',
      'read-only',
      '--ignore-user-config',
      '--ignore-rules',
    ]);
    for (const feature of ['apps', 'plugins', 'hooks', 'computer_use', 'browser_use'])
      expect(args.join(' ')).toContain(`--disable ${feature}`);
    expect(args.slice(-5)).toEqual([
      '--output-schema',
      '/abs/reply.schema.json',
      '-m',
      'gpt-test',
      '-',
    ]);
  });

  it('applies the same isolation before the resume subcommand', () => {
    const start = buildArgs(options(), null);
    const resume = buildArgs(options(), 'thread-9');
    expect(isolation(resume)).toEqual(isolation(start));
    expect(resume.slice(-3)).toEqual(['resume', 'thread-9', '-']);
  });
});

describe('buildArgs model', () => {
  it('omits -m when no model is configured', () => {
    expect(buildArgs(options({ model: null }), null)).not.toContain('-m');
  });
});

describe('truncate', () => {
  it('keeps short text and cuts long text', () => {
    expect(truncate('abc', 5)).toBe('abc');
    expect(truncate('abcdefgh', 5)).toBe('abcde… [truncated]');
  });
});

describe('CodexCli', () => {
  it('returns the thread id and reply text', async () => {
    const reply = await new CodexCli(options()).start('hello');
    expect(reply.threadId).toBe('thread-123');
    expect(echoed(reply.text).stdin).toBe('hello');
  });

  it('passes a hostile prompt byte-for-byte on stdin, never in argv', async () => {
    const prompt = 'He said "no"; `rm -rf /` $(whoami) \'q\'\nline 2 — ünïcode';
    const reply = await new CodexCli(options()).resume('thread-123', prompt);
    const { argv, stdin } = echoed(reply.text);
    expect(stdin).toBe(prompt);
    expect(argv.join(' ')).not.toContain('whoami');
    expect(argv.slice(0, 3)).toEqual(['exec', '-s', 'read-only']);
  });
});

describe('CodexCli error events', () => {
  it('classifies an auth failure reported only as an error event', async () => {
    process.env.FAKE_CODEX_MODE = 'error-event';
    await expect(new CodexCli(options()).start('x')).rejects.toMatchObject({
      kind: 'auth',
      message: 'unauthorized (401)',
    });
  });
});

describe('CodexCli failures', () => {
  it('classifies an auth failure', async () => {
    process.env.FAKE_CODEX_MODE = 'auth';
    await expect(new CodexCli(options()).start('x')).rejects.toMatchObject({ kind: 'auth' });
  });

  it('reports a crash with its stderr', async () => {
    process.env.FAKE_CODEX_MODE = 'crash';
    await expect(new CodexCli(options()).start('x')).rejects.toThrow('boom');
  });

  it('times out a hung process', async () => {
    process.env.FAKE_CODEX_MODE = 'hang';
    const error = await new CodexCli(options({ timeoutMs: 300 }))
      .start('x')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CodexError);
    expect(error).toMatchObject({ kind: 'timeout' });
  });

  it('treats an empty final message as no reply', async () => {
    process.env.FAKE_CODEX_MODE = 'empty';
    await expect(new CodexCli(options()).start('x')).rejects.toMatchObject({ kind: 'failed' });
  });

  it('reports a missing binary as a failure', async () => {
    await expect(
      new CodexCli(options({ bin: '/nonexistent/codex' })).start('x'),
    ).rejects.toMatchObject({
      kind: 'failed',
    });
  });
});

describe('CodexCli output handling', () => {
  it('decodes a multi-byte character split across chunks', async () => {
    process.env.FAKE_CODEX_MODE = 'split-utf8';
    const reply = await new CodexCli(options()).start('x');
    expect(reply.text).toBe('ünï €');
  });

  it('kills codex and fails when output exceeds the limit', async () => {
    process.env.FAKE_CODEX_MODE = 'flood';
    await expect(new CodexCli(options()).start('x')).rejects.toThrow('size limit');
  });

  it('truncates long error detail', async () => {
    process.env.FAKE_CODEX_MODE = 'long-error';
    const error = (await new CodexCli(options()).start('x').catch((e: unknown) => e)) as CodexError;
    expect(error.message.length).toBeLessThan(DETAIL_LIMIT + 20);
  });

  it('kills live codex processes on shutdown', async () => {
    process.env.FAKE_CODEX_MODE = 'hang';
    const pending = new CodexCli(options({ timeoutMs: 10_000 })).start('x');
    await new Promise((r) => setTimeout(r, 200));
    killAllCodex();
    await expect(pending).rejects.toThrow();
  });
});
