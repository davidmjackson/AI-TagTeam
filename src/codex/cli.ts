import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { CodexError, classify } from './errors.js';
import { parseEvents } from './events.js';
import type { CodexReply, CodexRunner } from './runner.js';

export interface CodexCliOptions {
  bin: string;
  cwd: string;
  model: string | null;
  schemaPath: string;
  timeoutMs: number;
}

interface ProcessResult {
  stdout: string;
  stderr: string;
  code: number | null;
  timedOut: boolean;
  overflow: boolean;
}

const STDOUT_LIMIT = 8 * 1024 * 1024;
const STDERR_LIMIT = 64 * 1024;
export const DETAIL_LIMIT = 2000;

// Features that reach beyond the read-only shell sandbox. Verified against codex-cli 0.163.0.
const DISABLED_FEATURES = [
  'apps',
  'plugins',
  'remote_plugin',
  'hooks',
  'browser_use',
  'browser_use_external',
  'computer_use',
  'in_app_browser',
  'image_generation',
  'skill_mcp_dependency_install',
  'in_app_local_automation',
];

const live = new Set<number>();

export function buildArgs(opts: CodexCliOptions, threadId: string | null): string[] {
  const isolation = [
    'exec',
    '-s',
    'read-only',
    '--ignore-user-config',
    '--ignore-rules',
    ...DISABLED_FEATURES.flatMap((f) => ['--disable', f]),
    '--skip-git-repo-check',
    '--json',
    '--output-schema',
    opts.schemaPath,
    ...(opts.model === null ? [] : ['-m', opts.model]),
  ];
  return threadId === null ? [...isolation, '-'] : [...isolation, 'resume', threadId, '-'];
}

export function truncate(text: string, limit = DETAIL_LIMIT): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}… [truncated]`;
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // group already gone
  }
}

export function killAllCodex(): void {
  for (const pid of live) killGroup(pid);
  live.clear();
}

function collect(
  stream: NodeJS.ReadableStream,
  limit: number,
  append: (text: string) => number,
  onOverflow: () => void,
): void {
  const decoder = new StringDecoder('utf8');
  stream.on('data', (chunk: Buffer) => {
    if (append(decoder.write(chunk)) > limit) onOverflow();
  });
  stream.on('end', () => append(decoder.end()));
}

function collectOutput(
  child: ChildProcessWithoutNullStreams,
  result: ProcessResult,
  onOverflow: () => void,
): void {
  collect(child.stdout, STDOUT_LIMIT, (t) => (result.stdout += t).length, onOverflow);
  collect(child.stderr, STDERR_LIMIT, (t) => (result.stderr += t).length, onOverflow);
}

function track(child: ChildProcessWithoutNullStreams, timeoutMs: number): Promise<ProcessResult> {
  const result: ProcessResult = {
    stdout: '',
    stderr: '',
    code: null,
    timedOut: false,
    overflow: false,
  };
  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (finish: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.pid !== undefined) live.delete(child.pid);
      finish();
    };
    const abort = (flag: 'timedOut' | 'overflow'): void => {
      result[flag] = true;
      killGroup(child.pid);
      settle(() => resolve({ ...result }));
    };
    const timer = setTimeout(() => abort('timedOut'), timeoutMs);
    collectOutput(child, result, () => abort('overflow'));
    child.on('error', (err) => {
      settle(() => reject(new CodexError(`Could not start codex: ${err.message}`, 'failed')));
    });
    child.on('close', (code) => settle(() => resolve({ ...result, code })));
  });
}

function runProcess(opts: CodexCliOptions, args: string[], input: string): Promise<ProcessResult> {
  const child = spawn(opts.bin, args, { cwd: opts.cwd, shell: false, detached: true });
  if (child.pid !== undefined) live.add(child.pid);
  const done = track(child, opts.timeoutMs);
  child.stdin.on('error', () => undefined);
  child.stdin.end(input);
  return done;
}

function exitDetail(result: ProcessResult, lastError: string | null): string | null {
  if (result.code === 0) return null;
  return result.stderr.trim() || lastError || `codex exited with code ${result.code}`;
}

function toReply(result: ProcessResult, timeoutMs: number, knownThread: string | null): CodexReply {
  if (result.timedOut) throw new CodexError(`codex timed out after ${timeoutMs} ms`, 'timeout');
  if (result.overflow) throw new CodexError('codex output exceeded the size limit', 'failed');
  const run = parseEvents(result.stdout);
  const detail = run.failure ?? exitDetail(result, run.lastError);
  if (detail !== null)
    throw new CodexError(truncate(detail), classify(`${detail}\n${result.stderr}`));
  const threadId = run.threadId ?? knownThread;
  if (threadId === null || run.text === null || run.text.trim() === '')
    throw new CodexError('codex produced no reply', 'failed');
  return { threadId, text: run.text };
}

export class CodexCli implements CodexRunner {
  constructor(private readonly opts: CodexCliOptions) {}

  async start(prompt: string): Promise<CodexReply> {
    const result = await runProcess(this.opts, buildArgs(this.opts, null), prompt);
    return toReply(result, this.opts.timeoutMs, null);
  }

  async resume(threadId: string, prompt: string): Promise<CodexReply> {
    const result = await runProcess(this.opts, buildArgs(this.opts, threadId), prompt);
    return toReply(result, this.opts.timeoutMs, threadId);
  }
}
