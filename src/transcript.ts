import { join } from 'node:path';
import { assertValidId } from './ids.js';
import { readIfPresent, writeAtomic } from './safefs.js';
import type { ChatGptTurn, DebateState, TagteamConfig } from './types.js';

export class Transcript {
  constructor(private readonly root: string) {}

  pathFor(id: string): string {
    assertValidId(id);
    return join('docs', 'debates', `${id}.md`);
  }

  async read(id: string): Promise<string> {
    const text = (await readIfPresent(this.root, this.pathFor(id))) ?? '';
    return text === '' ? '' : `${text.replace(/\n+$/, '')}\n\n`;
  }

  // Stored with exactly one trailing newline; read() restores the blank line before the next entry.
  async write(id: string, text: string): Promise<void> {
    await writeAtomic(this.root, this.pathFor(id), `${text.replace(/\n+$/, '')}\n`);
  }

  async exists(id: string): Promise<boolean> {
    return (await readIfPresent(this.root, this.pathFor(id))) !== null;
  }
}
export function renderHeader(state: DebateState, config: TagteamConfig): string {
  return `# Debate: ${state.topic}\n\n> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.\n\n- Id: ${state.id}\n- Opened: ${state.createdAt}\n- Model: ${config.model ?? 'Codex default'}\n- Max rounds: ${config.maxRounds}\n\n`;
}

export function renderClaude(round: number, maxRounds: number, text: string): string {
  return `## Round ${round}/${maxRounds} — Claude\n\n${text}\n\n`;
}

export function renderChatGpt(round: number, maxRounds: number, turn: ChatGptTurn): string {
  const raw = turn.valid ? '' : `Raw reply:\n\n\`\`\`\`text\n${turn.raw}\n\`\`\`\`\n\n`;
  return `## Round ${round}/${maxRounds} — ChatGPT: ${turn.verdict}\n\n${turn.argument}\n\n${raw}`;
}

export function renderAgreed(solution: string): string {
  return `## Outcome: AGREED\n\n**Agreed solution, in ChatGPT's words:**\n\n${solution}\n\n`;
}

export function renderEscalated(state: DebateState, owner: string): string {
  return `## Outcome: ESCALATED to ${owner}\n\n### Claude's final position\n\n${state.lastClaude}\n\n### ChatGPT's final position\n\n${state.lastChatGpt}\n\n`;
}

export function renderRuling(ruling: string, owner: string): string {
  return `## Ruling by ${owner} (relayed by Claude)\n\n${ruling}\n\n`;
}

export function renderNote(text: string): string {
  return `> **Referee:** ${text}\n\n`;
}
