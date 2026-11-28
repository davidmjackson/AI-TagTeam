export type Verdict = 'AGREE' | 'OBJECT';

export type DebateStatus = 'open' | 'stalled' | 'agreed' | 'escalated' | 'ruled';

export interface ChatGptTurn {
  verdict: Verdict;
  argument: string;
  agreedSolution: string;
  valid: boolean;
  raw: string;
}

export interface DebateState {
  id: string;
  topic: string;
  createdAt: string;
  transcriptPath: string;
  threadId: string | null;
  round: number;
  maxRounds: number;
  status: DebateStatus;
  lastVerdict: Verdict | null;
  lastClaude: string;
  lastChatGpt: string;
  agreedSolution: string;
  pendingPrompt: string | null;
  lastError: string | null;
  pendingCommit: PendingCommit | null;
}

// The full transcript a state change will write, saved before it is written.
export interface PendingCommit {
  transcript: string;
}

export interface TagteamConfig {
  owner: string;
  model: string | null;
  checkpoints: string[];
  maxRounds: number;
  timeoutMs: number;
}

export interface TurnResult {
  id: string;
  status: DebateStatus;
  round: number;
  maxRounds: number;
  verdict: Verdict | null;
  chatgpt: string;
  agreedSolution: string;
  transcriptPath: string;
  error: string | null;
  blocked?: Blocked;
}

// Set by debate_status when the stored status is not final.
export type Blocked =
  { kind: 'working' } | { kind: 'pending' } | { kind: 'stale-lock'; lockPath: string };
