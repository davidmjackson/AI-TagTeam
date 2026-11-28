import { fileURLToPath } from 'node:url';
import { CodexCli } from './codex/cli.js';
import { loadConfig } from './config.js';
import { Referee } from './referee.js';
import { Store } from './store.js';
import { Transcript } from './transcript.js';
import type { TagteamConfig } from './types.js';

export const REPLY_SCHEMA_PATH = fileURLToPath(
  new URL('../schema/reply.schema.json', import.meta.url),
);

export function codexBin(): string {
  return process.env.TAGTEAM_CODEX_BIN ?? 'codex';
}

export function makeRunner(root: string, config: TagteamConfig): CodexCli {
  return new CodexCli({
    bin: codexBin(),
    cwd: root,
    model: config.model,
    schemaPath: REPLY_SCHEMA_PATH,
    timeoutMs: config.timeoutMs,
  });
}

export async function makeReferee(root: string): Promise<Referee> {
  const config = await loadConfig(root);
  const runner = makeRunner(root, config);
  return new Referee({ runner, store: new Store(root), transcript: new Transcript(root), config });
}
