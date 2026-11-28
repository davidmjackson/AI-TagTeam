import { open as openFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { assertValidId } from './ids.js';
import { RefereeError } from './rules.js';
import { prepareDir, readIfPresent, writeAtomic } from './safefs.js';
import type { DebateState } from './types.js';

const STATE_DIR = join('.tagteam', 'state');

const StateSchema = z.object({
  id: z.string(),
  topic: z.string(),
  createdAt: z.string(),
  transcriptPath: z.string(),
  threadId: z.string().nullable(),
  round: z.number().int().min(0),
  maxRounds: z.number().int().min(1),
  status: z.enum(['open', 'stalled', 'agreed', 'escalated', 'ruled']),
  lastVerdict: z.enum(['AGREE', 'OBJECT']).nullable(),
  lastClaude: z.string(),
  lastChatGpt: z.string(),
  agreedSolution: z.string(),
  pendingPrompt: z.string().nullable(),
  lastError: z.string().nullable(),
  pendingCommit: z.object({ transcript: z.string() }).nullable().default(null),
}) satisfies z.ZodType<DebateState, unknown>;

export interface LockInfo {
  path: string;
  pid: number | null;
  since: string | null;
}

export class Store {
  constructor(private readonly root: string) {}

  async save(state: DebateState): Promise<void> {
    await writeAtomic(this.root, join('.tagteam', '.gitignore'), '*\n');
    await writeAtomic(this.root, this.relState(state.id), `${JSON.stringify(state, null, 2)}\n`);
  }

  async load(id: string): Promise<DebateState> {
    const text = await readIfPresent(this.root, this.relState(id));
    if (text === null) throw new RefereeError(`No debate with id "${id}".`);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new RefereeError(`State for debate "${id}" is unreadable: ${this.statePath(id)}`);
    }
    const parsed = StateSchema.safeParse(raw);
    if (!parsed.success || parsed.data.id !== id)
      throw new RefereeError(`State for debate "${id}" is invalid: ${this.statePath(id)}`);
    return parsed.data;
  }

  async exists(id: string): Promise<boolean> {
    return (await readIfPresent(this.root, this.relState(id))) !== null;
  }

  statePath(id: string): string {
    return join(this.root, this.relState(id));
  }

  async tryLock(id: string): Promise<boolean> {
    const dir = await prepareDir(this.root, STATE_DIR);
    try {
      const handle = await openFile(join(dir, this.lockName(id)), 'wx');
      await handle.writeFile(JSON.stringify({ pid: process.pid, since: new Date().toISOString() }));
      await handle.close();
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw err;
    }
  }

  async lock(id: string): Promise<void> {
    if (await this.tryLock(id)) return;
    const info = await this.lockInfo(id);
    const owner = info?.pid === null || info === null ? 'an unknown process' : `pid ${info.pid}`;
    throw new RefereeError(
      `Debate "${id}" is locked by ${owner}${info?.since ? ` since ${info.since}` : ''}. ChatGPT may still be working on it. If no TagTeam or Codex process is running for this debate, delete ${info?.path ?? this.lockPath(id)} and try again.`,
    );
  }

  async unlock(id: string): Promise<void> {
    await unlink(this.lockPath(id)).catch(() => undefined);
  }

  async lockInfo(id: string): Promise<LockInfo | null> {
    const path = this.lockPath(id);
    const text = await readIfPresent(this.root, join(STATE_DIR, this.lockName(id))).catch(() => '');
    if (text === null) return null;
    try {
      const { pid, since } = JSON.parse(text) as { pid?: unknown; since?: unknown };
      return {
        path,
        pid: typeof pid === 'number' ? pid : null,
        since: typeof since === 'string' ? since : null,
      };
    } catch {
      return { path, pid: null, since: null };
    }
  }

  private relState(id: string): string {
    assertValidId(id);
    return join(STATE_DIR, `${id}.json`);
  }

  private lockName(id: string): string {
    assertValidId(id);
    return `${id}.lock`;
  }

  private lockPath(id: string): string {
    return join(this.root, STATE_DIR, this.lockName(id));
  }
}
