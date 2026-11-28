import { AUTH_HINT, CodexError } from './codex/errors.js';
import type { CodexReply, CodexRunner } from './codex/runner.js';
import { dayStamp, slugify } from './ids.js';
import { followUpPrompt, openingPrompt } from './prompts.js';
import { RefereeError, STILL_WORKING, assertAllowed, nextStatus } from './rules.js';
import type { Store } from './store.js';
import {
  type Transcript,
  renderAgreed,
  renderChatGpt,
  renderClaude,
  renderEscalated,
  renderHeader,
  renderNote,
  renderRuling,
} from './transcript.js';
import type { DebateState, TagteamConfig, TurnResult } from './types.js';
import { parseReply, spoken } from './verdict.js';

export interface RefereeDeps {
  runner: CodexRunner;
  store: Store;
  transcript: Transcript;
  config: TagteamConfig;
  now?: () => Date;
}

export interface OpenInput {
  topic: string;
  claudePosition: string;
  files?: string[];
}

const AWAITING =
  'Awaiting ChatGPT. If this persists, the referee was interrupted: call debate_retry.';
const PENDING =
  'An interrupted write is pending; any debate action, such as debate_retry, finishes it.';
const MAX_SUFFIX = 1000;

interface StateSeed {
  id: string;
  topic: string;
  createdAt: Date;
  transcriptPath: string;
  maxRounds: number;
}

function newState({ createdAt, ...seed }: StateSeed): DebateState {
  return {
    ...seed,
    createdAt: createdAt.toISOString(),
    threadId: null,
    round: 0,
    status: 'open',
    lastVerdict: null,
    lastClaude: '',
    lastChatGpt: '',
    agreedSolution: '',
    pendingPrompt: null,
    lastError: null,
    pendingCommit: null,
  };
}

function describeFailure(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return err instanceof CodexError && err.kind === 'auth' ? `${message} ${AUTH_HINT}` : message;
}

function isAlive(pid: number | null): boolean {
  if (pid === null) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export class Referee {
  constructor(private readonly deps: RefereeDeps) {}

  async open(input: OpenInput): Promise<TurnResult> {
    const now = (this.deps.now ?? (() => new Date()))();
    const id = await this.claimNewId(`${dayStamp(now)}-${slugify(input.topic)}`);
    return this.locked(id, async () => {
      const { maxRounds, owner } = this.deps.config;
      const state = newState({
        id,
        topic: input.topic,
        createdAt: now,
        transcriptPath: this.deps.transcript.pathFor(id),
        maxRounds,
      });
      const prompt = openingPrompt({ ...input, files: input.files ?? [] }, maxRounds, owner);
      const header = renderHeader(state, this.deps.config);
      return this.claudeTurn(state, header, input.claudePosition, prompt);
    });
  }

  async reply(id: string, response: string): Promise<TurnResult> {
    await this.deps.store.lock(id);
    return this.locked(id, async () => {
      const state = await this.recover(id);
      assertAllowed('reply', state.status);
      const prompt = followUpPrompt(
        response,
        state.round + 1,
        state.maxRounds,
        this.deps.config.owner,
      );
      return this.claudeTurn(state, await this.deps.transcript.read(id), response, prompt);
    });
  }

  async retry(id: string): Promise<TurnResult> {
    await this.deps.store.lock(id);
    return this.locked(id, async () => {
      const before = await this.deps.store.load(id);
      const state = await this.recover(id, before);
      if (before.pendingCommit !== null) return this.result(state);
      assertAllowed('retry', state.status);
      const transcript = `${await this.deps.transcript.read(id)}${renderNote('Retrying the failed ChatGPT turn.')}`;
      await this.commit(transcript, state);
      return this.exchange(state, transcript, state.pendingPrompt ?? '');
    });
  }

  async recordRuling(id: string, ruling: string): Promise<TurnResult> {
    await this.deps.store.lock(id);
    return this.locked(id, async () => {
      const state = await this.recover(id);
      assertAllowed('ruling', state.status);
      const next: DebateState = { ...state, status: 'ruled' };
      const transcript = `${await this.deps.transcript.read(id)}${renderRuling(ruling, this.deps.config.owner)}`;
      await this.commit(transcript, next);
      return this.result(next);
    });
  }

  async status(id: string): Promise<TurnResult> {
    const state = await this.deps.store.load(id);
    const result = this.result(state);
    const lock = await this.deps.store.lockInfo(id);
    if (lock !== null) {
      if (isAlive(lock.pid)) return { ...result, error: STILL_WORKING };
      return {
        ...result,
        error: `Lock ${lock.path} was left by a process that is no longer running. Delete it to continue the debate.`,
      };
    }
    return state.pendingCommit === null ? result : { ...result, error: PENDING };
  }

  private async claimNewId(base: string): Promise<string> {
    for (let n = 1; n <= MAX_SUFFIX; n += 1) {
      const id = n === 1 ? base : `${base}-${n}`;
      if (!(await this.deps.store.tryLock(id))) continue;
      const taken = (await this.deps.store.exists(id)) || (await this.deps.transcript.exists(id));
      if (!taken) return id;
      await this.deps.store.unlock(id);
    }
    throw new RefereeError(`Too many debates named "${base}" today.`);
  }

  private async locked(id: string, work: () => Promise<TurnResult>): Promise<TurnResult> {
    try {
      return await work();
    } finally {
      await this.deps.store.unlock(id);
    }
  }

  private async recover(id: string, loaded?: DebateState): Promise<DebateState> {
    const state = loaded ?? (await this.deps.store.load(id));
    if (state.pendingCommit === null) return state;
    await this.deps.transcript.write(id, state.pendingCommit.transcript);
    const done = { ...state, pendingCommit: null };
    await this.deps.store.save(done);
    return done;
  }

  private async commit(transcript: string, next: DebateState): Promise<void> {
    await this.deps.store.save({ ...next, pendingCommit: { transcript } });
    await this.deps.transcript.write(next.id, transcript);
    await this.deps.store.save({ ...next, pendingCommit: null });
  }

  private async claudeTurn(
    state: DebateState,
    transcriptSoFar: string,
    message: string,
    prompt: string,
  ): Promise<TurnResult> {
    const transcript = `${transcriptSoFar}${renderClaude(state.round + 1, state.maxRounds, message)}`;
    const awaiting: DebateState = {
      ...state,
      lastClaude: message,
      status: 'stalled',
      pendingPrompt: prompt,
      lastError: AWAITING,
    };
    await this.commit(transcript, awaiting);
    return this.exchange(awaiting, transcript, prompt);
  }

  private async exchange(
    state: DebateState,
    transcript: string,
    prompt: string,
  ): Promise<TurnResult> {
    let reply: CodexReply;
    try {
      reply = await (state.threadId === null
        ? this.deps.runner.start(prompt)
        : this.deps.runner.resume(state.threadId, prompt));
    } catch (err) {
      const message = describeFailure(err);
      const stalled: DebateState = {
        ...state,
        status: 'stalled',
        pendingPrompt: prompt,
        lastError: message,
      };
      await this.commit(
        `${transcript}${renderNote(`ChatGPT turn failed; round not counted. ${message}`)}`,
        stalled,
      );
      return this.result(stalled);
    }
    return this.record(state, transcript, reply);
  }

  private async record(
    state: DebateState,
    transcript: string,
    reply: CodexReply,
  ): Promise<TurnResult> {
    const turn = parseReply(reply.text);
    const round = state.round + 1;
    const next: DebateState = {
      ...state,
      threadId: reply.threadId,
      round,
      lastVerdict: turn.verdict,
      lastChatGpt: spoken(turn),
      agreedSolution: turn.agreedSolution,
      pendingPrompt: null,
      lastError: null,
      status: nextStatus(turn.verdict, round, state.maxRounds),
    };
    const outcome =
      next.status === 'agreed'
        ? renderAgreed(turn.agreedSolution)
        : next.status === 'escalated'
          ? renderEscalated(next, this.deps.config.owner)
          : '';
    await this.commit(
      `${transcript}${renderChatGpt(round, state.maxRounds, turn)}${outcome}`,
      next,
    );
    return this.result(next);
  }

  private result(state: DebateState): TurnResult {
    return {
      id: state.id,
      status: state.status,
      round: state.round,
      maxRounds: state.maxRounds,
      verdict: state.lastVerdict,
      chatgpt: state.lastChatGpt,
      agreedSolution: state.agreedSolution,
      transcriptPath: state.transcriptPath,
      error: state.lastError,
    };
  }
}
