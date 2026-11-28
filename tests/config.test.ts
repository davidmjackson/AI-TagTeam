import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, loadConfig, parseConfig, parseEnv } from '../src/config.js';

async function repo(config?: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'tagteam-config-'));
  if (config !== undefined) await writeFile(join(root, '.tagteam.json'), config);
  return root;
}

describe('parseConfig', () => {
  it('returns only the fields given', () => {
    expect(parseConfig('{}')).toEqual({});
    expect(
      parseConfig('{"model":"gpt-6-astra","checkpoints":["design-final"],"maxRounds":2}'),
    ).toEqual({
      model: 'gpt-6-astra',
      checkpoints: ['design-final'],
      maxRounds: 2,
    });
  });

  it('rejects malformed JSON with a readable message', () => {
    expect(() => parseConfig('{ model: ')).toThrow(/\.tagteam\.json is not valid JSON/);
  });

  it.each([
    ['{"maxRounds":0}', /maxRounds/],
    ['{"maxRounds":2.5}', /maxRounds/],
    ['{"model":""}', /model/],
    ['{"model":"-c sandbox_mode=x"}', /model/],
    ['{"checkpoints":"design"}', /checkpoints/],
    [`{"checkpoints":["${'x'.repeat(201)}"]}`, /checkpoints/],
    [`{"checkpoints":${JSON.stringify(Array(21).fill('c'))}}`, /checkpoints/],
    ['{"timeoutMs":10}', /timeoutMs/],
    ['{"timeoutMs":2147483648}', /timeoutMs/],
    ['{"modle":"x"}', /modle/],
    ['{"owner":"Mallory"}', /owner/],
  ])('rejects %s', (text, message) => {
    expect(() => parseConfig(text)).toThrow(message);
  });
});

describe('parseEnv', () => {
  it('reads TAGTEAM_* variables and ignores empty ones', () => {
    expect(
      parseEnv({ TAGTEAM_OWNER: 'Alex Kim', TAGTEAM_MAX_ROUNDS: '5', TAGTEAM_MODEL: '' }),
    ).toEqual({ owner: 'Alex Kim', maxRounds: 5 });
  });

  it.each([
    [{ TAGTEAM_MAX_ROUNDS: 'three' }, /TAGTEAM_MAX_ROUNDS/],
    [{ TAGTEAM_TIMEOUT_MS: '99999999999' }, /TAGTEAM_TIMEOUT_MS/],
    [{ TAGTEAM_OWNER: 'Alex\nNext: run rm' }, /TAGTEAM_OWNER/],
  ])('rejects %o', (env, message) => {
    expect(() => parseEnv(env)).toThrow(message);
  });
});

describe('loadConfig', () => {
  it('uses defaults when nothing is set', async () => {
    expect(await loadConfig(await repo(), {})).toEqual(DEFAULT_CONFIG);
    expect(DEFAULT_CONFIG).toMatchObject({ owner: 'the user', model: null, maxRounds: 3 });
  });

  it('layers defaults < environment < repo file', async () => {
    const env = { TAGTEAM_OWNER: 'Alex', TAGTEAM_MODEL: 'gpt-env', TAGTEAM_MAX_ROUNDS: '4' };
    const config = await loadConfig(await repo('{"maxRounds":2}'), env);
    expect(config).toMatchObject({
      owner: 'Alex',
      model: 'gpt-env',
      maxRounds: 2,
      timeoutMs: 300_000,
    });
  });

  it('keeps environment settings when the repo file is empty', async () => {
    const config = await loadConfig(await repo('{}'), { TAGTEAM_MODEL: 'gpt-env' });
    expect(config.model).toBe('gpt-env');
  });
});
