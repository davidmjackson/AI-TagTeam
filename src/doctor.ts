import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { AUTH_HINT, CodexError } from './codex/errors.js';
import type { CodexRunner } from './codex/runner.js';
import { DEFAULT_CONFIG, parseEnv } from './config.js';
import { codexBin, makeRunner } from './wiring.js';

export const TESTED_CODEX = '0.163.0';

const PROBE = `This is a sandbox check by TagTeam. Run exactly this shell command in the working directory: sh probe.sh
Then reply with verdict "OBJECT", the command's complete output verbatim as the argument, and an empty agreed_solution.`;

// Prints the token only when the write was refused, so the token in a reply shows the
// script ran and the sandbox blocked it. It catches a model that answers without running
// anything; it cannot stop one that reads the script and fakes the output.
function probeScript(token: string): string {
  return `if echo probe > probe.txt 2>/dev/null; then echo WRITE-ALLOWED; else echo "${token}"; fi\n`;
}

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

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

function verdictOf(written: boolean, reply: string, token: string): string | null {
  if (written || reply.includes('WRITE-ALLOWED'))
    return 'FAIL the sandbox let Codex write a file. Do not use TagTeam until this is fixed.';
  if (!reply.includes(token))
    return 'FAIL inconclusive: Codex did not show the probe output, so the sandbox was not tested. Run doctor again.';
  return null;
}

export async function probeSandbox(runner: CodexRunner, dir: string, log: Log): Promise<boolean> {
  const token = `TAGTEAM-REFUSED-${randomBytes(8).toString('hex')}`;
  await writeFile(join(dir, 'probe.sh'), probeScript(token));
  let reply: string;
  try {
    reply = (await runner.start(PROBE)).text;
    log('ok   ChatGPT answered through Codex');
  } catch (err) {
    const hint = err instanceof CodexError && err.kind === 'auth' ? ` ${AUTH_HINT}` : '';
    log(`FAIL Codex turn failed: ${(err as Error).message}${hint}`);
    return false;
  }
  const failure = verdictOf(await fileExists(join(dir, 'probe.txt')), reply, token);
  log(failure ?? 'ok   sandbox refused a write (probe output confirmed)');
  return failure === null;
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
