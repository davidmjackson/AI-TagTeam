#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { killAllCodex } from './codex/cli.js';
import { DEFAULT_CONFIG, parseEnv } from './config.js';
import { runDoctor } from './doctor.js';
import { createServer } from './server.js';
import { makeReferee } from './wiring.js';

function fail(err: unknown): never {
  process.stderr.write(`tagteam: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
}

function shutdown(): void {
  killAllCodex();
  process.exit(0);
}

async function serve(): Promise<void> {
  const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
  const owner = parseEnv(process.env).owner ?? DEFAULT_CONFIG.owner;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, shutdown);
  process.stdin.on('end', shutdown);
  await createServer(() => makeReferee(root), { owner }).connect(new StdioServerTransport());
}

const command = process.argv[2];
if (command === 'doctor') {
  runDoctor().then((ok) => process.exit(ok ? 0 : 1), fail);
} else if (command === undefined) {
  serve().catch(fail);
} else {
  fail(`unknown command "${command}". Run with no arguments to serve, or "doctor" to check setup.`);
}
