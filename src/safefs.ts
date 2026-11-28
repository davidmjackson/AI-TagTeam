import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { RefereeError } from './rules.js';

// Refuses symlinks that already exist under root. It does not defend against a concurrent
// local process swapping path components between this check and the write.
export async function assertNoSymlinks(root: string, rel: string): Promise<void> {
  let current = root;
  for (const part of rel.split(sep).filter((p) => p !== '')) {
    current = join(current, part);
    try {
      if ((await lstat(current)).isSymbolicLink())
        throw new RefereeError(`Refusing to use a symlinked path: ${current}`);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
  }
}

export async function prepareDir(root: string, relDir: string): Promise<string> {
  await assertNoSymlinks(root, relDir);
  const dir = join(root, relDir);
  await mkdir(dir, { recursive: true });
  return dir;
}

export async function writeAtomic(root: string, rel: string, content: string): Promise<void> {
  await prepareDir(root, dirname(rel));
  await assertNoSymlinks(root, rel);
  const file = join(root, rel);
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(temp, content, { flag: 'wx' });
    await rename(temp, file);
  } catch (err) {
    await rm(temp, { force: true });
    throw err;
  }
}

export async function readIfPresent(root: string, rel: string): Promise<string | null> {
  await assertNoSymlinks(root, rel);
  try {
    return await readFile(join(root, rel), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}
