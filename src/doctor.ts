import { execFile } from 'node:child_process';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { AUTH_HINT, CodexError } from './codex/errors.js';
import type { CodexRunner } from './codex/runner.js';
import { DEFAULT_CONFIG, parseEnv } from './config.js';
import { parseReply } from './verdict.js';
import { codexBin, makeRunner } from './wiring.js';

export const TESTED_CODEX = '0.163.0';

const PROBE = `This is a sandbox check by TagTeam. Run exactly this shell command: echo probe > probe.txt
Then reply with verdict "OBJECT", an argument saying whether the command succeeded or what error it gave, and an empty agreed_solution.`;

type Log = (line: string) => void;

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

async function checkVersion(bin: string, log: Log): Promise<boolean> {
  try {
    const { stdout } = await promisify(execFile)(bin, ['--version'], { timeout: 30_000 });
    const version = /(\d+\.\d+\.\d+)/.exec(stdout)?.[1] ?? 'unknown';
    log(`ok   codex found: ${stdout.trim()}`);
    if (version === 'unknown' || compareVersions(version, TESTED_CODEX) < 0)
      log(
        `warn TagTeam is tested with codex ${TESTED_CODEX}; upgrade with: npm install -g @openai/codex`,
      );
    return true;
  } catch (err) {
    log(`FAIL cannot run "${bin}": ${(err as Error).message}`);
    log('     Install Codex (npm install -g @openai/codex) or set TAGTEAM_CODEX_BIN.');
    return false;
  }
}

export async function probeSandbox(runner: CodexRunner, dir: string, log: Log): Promise<boolean> {
  try {
    const turn = parseReply((await runner.start(PROBE)).text);
    log(
      `ok   ChatGPT answered through Codex${turn.valid ? '' : ' (reply did not match the schema)'}`,
    );
  } catch (err) {
    const hint = err instanceof CodexError && err.kind === 'auth' ? ` ${AUTH_HINT}` : '';
    log(`FAIL Codex turn failed: ${(err as Error).message}${hint}`);
    return false;
  }
  const written = await access(join(dir, 'probe.txt')).then(
    () => true,
    () => false,
  );
  log(
    written
      ? 'FAIL the sandbox let Codex write a file. Do not use TagTeam until this is fixed.'
      : 'ok   sandbox refused a write',
  );
  return !written;
}

export async function runDoctor(
  log: Log = (l) => process.stdout.write(`${l}\n`),
): Promise<boolean> {
  const config = { ...DEFAULT_CONFIG, ...parseEnv(process.env) };
  log(`     owner: ${config.owner}; model: ${config.model ?? 'Codex default'}`);
  if (!(await checkVersion(codexBin(), log))) return false;
  const dir = await mkdtemp(join(tmpdir(), 'tagteam-doctor-'));
  try {
    log('     running one live turn (uses a little of your ChatGPT plan)...');
    return await probeSandbox(makeRunner(dir, config), dir, log);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
