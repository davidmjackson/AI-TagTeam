import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const INIT = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'pack-check', version: '0' },
  },
};

function handshake(bin: string, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [], { cwd, env: { ...process.env, TAGTEAM_OWNER: 'Pack Check' } });
    let out = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`no initialize response; got: ${out}`));
    }, 15_000);
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      if (!out.includes('\n')) return;
      clearTimeout(timer);
      child.kill();
      resolve(out);
    });
    child.stdin.write(`${JSON.stringify(INIT)}\n`);
  });
}

async function main(): Promise<void> {
  const work = await mkdtemp(join(tmpdir(), 'tagteam-pack-'));
  try {
    const tarball = execFileSync('npm', ['pack', '--silent', '--pack-destination', work], {
      encoding: 'utf8',
    }).trim();
    execFileSync('npm', ['install', '--silent', '--no-save', join(work, tarball)], {
      cwd: work,
      stdio: 'inherit',
    });
    const reply = await handshake(join(work, 'node_modules', '.bin', 'tagteam'), work);
    if (!reply.includes('"name":"tagteam"') || !reply.includes('only Pack Check can'))
      throw new Error(`unexpected initialize response: ${reply}`);
    process.stdout.write(`PACK OK: ${tarball} installs and serves\n`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`PACK FAILED: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
