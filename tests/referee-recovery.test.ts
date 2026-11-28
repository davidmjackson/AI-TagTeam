import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/config.js';
import { formatResult } from '../src/format.js';
import { Referee } from '../src/referee.js';
import { Store } from '../src/store.js';
import { Transcript } from '../src/transcript.js';
import type { DebateState } from '../src/types.js';
import { FakeRunner, agree, object } from './fake-runner.js';

// Fails the Nth matching call once, simulating a crash or a full disk at that step.
class FlakyStore extends Store {
  failOn = 0;
  private saves = 0;
  override async save(state: DebateState): Promise<void> {
    this.saves += 1;
    if (this.saves === this.failOn) throw new Error('disk full (save)');
    return super.save(state);
  }
}

class FlakyTranscript extends Transcript {
  failOn = 0;
  private writes = 0;
  constructor(private readonly dir: string) {
    super(dir);
  }
  override async write(id: string, text: string): Promise<void> {
    this.writes += 1;
    if (this.writes !== this.failOn) return super.write(id, text);
    const file = join(this.dir, this.pathFor(id));
    await writeFile(`${file}.partial.tmp`, text.slice(0, Math.floor(text.length / 2)));
    throw new Error('disk full (transcript)');
  }
}

async function setup(replies: string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'tagteam-recovery-'));
  const runner = new FakeRunner(replies);
  const store = new FlakyStore(dir);
  const transcript = new FlakyTranscript(dir);
  const referee = new Referee({ runner, store, transcript, config: DEFAULT_CONFIG });
  const read = async (id: string) => readFile(join(dir, transcript.pathFor(id)), 'utf8');
  return { dir, runner, store, transcript, referee, read };
}

const open = { topic: 'Recover', claudePosition: 'Position.' };

// Commit order for open(): save pending(1), write(1), save(2) for the Claude turn;
// then save pending(3), write(2), save(4) for ChatGPT's reply.
describe('interrupted commit of an AGREE', () => {
  it.each([
    ['the final state save', 'store', 4],
    ['the transcript write, leaving a partial temp file', 'transcript', 2],
  ])('finishes recording after %s without calling Codex again', async (_label, which, n) => {
    const t = await setup([agree('Use tabs.'), object('SHOULD NOT BE ASKED')]);
    (which === 'store' ? t.store : t.transcript).failOn = n;
    await expect(t.referee.open(open)).rejects.toThrow(/disk full/);
    const id = (await readdir(join(t.dir, '.tagteam', 'state')))
      .find((f) => f.endsWith('.json'))!
      .replace('.json', '');
    const shown = formatResult(await t.referee.status(id), 'Alex');
    expect(shown).toContain('interrupted write is pending');
    expect(shown).not.toContain('Proceed with the agreed solution');
    const recovered = await t.referee.retry(id);
    expect(recovered).toMatchObject({ status: 'agreed', round: 1, agreedSolution: 'Use tabs.' });
    expect(t.runner.calls).toHaveLength(1);
    const text = await t.read(id);
    expect(text.match(/Round 1\/3 — ChatGPT/g)).toHaveLength(1);
    expect(text.match(/## Outcome: AGREED/g)).toHaveLength(1);
    expect(text.endsWith('Use tabs.\n')).toBe(true);
  });
});

describe('interrupted commit of a ruling', () => {
  it('keeps the original ruling exactly once and refuses a substitute', async () => {
    const t = await setup([object('A'), object('B'), object('C')]);
    const { id } = await t.referee.open(open);
    await t.referee.reply(id, 'r2');
    await t.referee.reply(id, 'r3');
    t.transcript.failOn = 7;
    await expect(t.referee.recordRuling(id, 'Spaces.')).rejects.toThrow(/disk full/);
    await expect(t.referee.recordRuling(id, 'Tabs instead.')).rejects.toThrow(/is ruled/);
    const text = await t.read(id);
    expect(text.match(/Spaces\./g)).toHaveLength(1);
    expect(text).not.toContain('Tabs instead.');
    expect((await t.referee.status(id)).status).toBe('ruled');
  });
});

describe('the completion window', () => {
  it('holds the lock until the finished turn is saved, so retry cannot double-call', async () => {
    const t = await setup([agree('S'), agree('S2')]);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const original = t.store.save.bind(t.store);
    let saves = 0;
    t.store.save = async (state) => {
      saves += 1;
      if (saves === 4) await gate;
      return original(state);
    };
    const opening = t.referee.open(open);
    while (saves < 4) await new Promise((r) => setTimeout(r, 5));
    const id = (await readdir(join(t.dir, '.tagteam', 'state')))
      .find((f) => f.endsWith('.json'))!
      .replace('.json', '');
    await expect(t.referee.retry(id)).rejects.toThrow(/locked/);
    const shown = formatResult(await t.referee.status(id), 'Alex');
    expect(shown).toContain('still working');
    expect(shown).not.toContain('call debate_retry only when');
    release();
    await expect(opening).resolves.toMatchObject({ status: 'agreed' });
    expect(t.runner.calls).toHaveLength(1);
  });
});

describe('opening failures', () => {
  it('releases the candidate lock when the existence check throws', async () => {
    const t = await setup([object('A')]);
    t.transcript.exists = async () => {
      throw new Error('EIO');
    };
    await expect(t.referee.open(open)).rejects.toThrow('EIO');
    expect(await readdir(join(t.dir, '.tagteam', 'state'))).toEqual([]);
  });
});
