import { mkdir, mkdtemp, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RefereeError } from '../src/rules.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { Transcript, renderChatGpt, renderEscalated, renderHeader } from '../src/transcript.js';
import type { ChatGptTurn, DebateState } from '../src/types.js';

const turn = (overrides: Partial<ChatGptTurn>): ChatGptTurn => ({
  verdict: 'OBJECT',
  argument: 'Because.',
  agreedSolution: '',
  valid: true,
  raw: '{}',
  ...overrides,
});

describe('Transcript', () => {
  it('replaces docs/debates/<id>.md atomically, leaving no temp files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tagteam-transcript-'));
    const transcript = new Transcript(root);
    expect(await transcript.read('d-1')).toBe('');
    await transcript.write('d-1', 'one\n');
    await transcript.write('d-1', 'one\ntwo\n');
    expect(transcript.pathFor('d-1')).toBe(join('docs', 'debates', 'd-1.md'));
    expect(await readFile(join(root, 'docs', 'debates', 'd-1.md'), 'utf8')).toBe('one\ntwo\n');
    expect(await readdir(join(root, 'docs', 'debates'))).toEqual(['d-1.md']);
    expect(await transcript.exists('d-1')).toBe(true);
  });
});

describe('Transcript symlinks', () => {
  it('refuses a symlinked debates folder', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tagteam-transcript-'));
    const elsewhere = await mkdtemp(join(tmpdir(), 'tagteam-elsewhere-'));
    await mkdir(join(root, 'docs'));
    await symlink(elsewhere, join(root, 'docs', 'debates'));
    await expect(new Transcript(root).write('d-1', 'x')).rejects.toThrow(/symlink/);
    expect(await readdir(elsewhere)).toEqual([]);
  });

  it('refuses a symlinked transcript file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tagteam-transcript-'));
    const victim = join(root, 'victim.txt');
    await writeFile(victim, 'keep');
    await mkdir(join(root, 'docs', 'debates'), { recursive: true });
    await symlink(victim, join(root, 'docs', 'debates', 'd-1.md'));
    await expect(new Transcript(root).write('d-1', 'x')).rejects.toThrow(/symlink/);
    expect(await readFile(victim, 'utf8')).toBe('keep');
  });
  it('rejects path-like ids', async () => {
    const transcript = new Transcript(await mkdtemp(join(tmpdir(), 'tagteam-transcript-')));
    await expect(transcript.write('../x', 'y')).rejects.toThrow(RefereeError);
  });
});

describe('renderers', () => {
  it('keeps ChatGPT text verbatim', () => {
    const argument = 'Line 1\n\n```ts\nconst x = `a`;\n```\n— ünïcode *not emphasis*';
    expect(renderChatGpt(2, 3, turn({ argument }))).toContain(argument);
  });

  it('shows the raw reply for an invalid turn', () => {
    const text = renderChatGpt(
      1,
      3,
      turn({ valid: false, raw: 'free text', argument: '[referee] rejected' }),
    );
    expect(text).toContain('[referee] rejected');
    expect(text).toContain('free text');
  });

  it('puts both final positions side by side on escalation', () => {
    const text = renderEscalated(
      {
        lastClaude: 'Claude final',
        lastChatGpt: 'ChatGPT final',
      } as DebateState,
      'Alex',
    );
    expect(text).toContain('ESCALATED to Alex');
    expect(text.indexOf('Claude final')).toBeLessThan(text.indexOf('ChatGPT final'));
  });
});

describe('renderHeader', () => {
  it('discloses that the transcript is AI-generated', () => {
    const text = renderHeader(
      { topic: 'T', id: 'd-1', createdAt: 'now' } as DebateState,
      DEFAULT_CONFIG,
    );
    expect(text).toContain('AI-generated');
    expect(text).toContain('Claude (Anthropic) and ChatGPT (OpenAI');
  });
});
