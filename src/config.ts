import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { RefereeError } from './rules.js';
import type { TagteamConfig } from './types.js';

export const DEFAULT_CONFIG: TagteamConfig = {
  owner: 'the user',
  model: null,
  checkpoints: [],
  maxRounds: 3,
  timeoutMs: 300_000,
};

const model = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/, 'must be a model name like "gpt-5"');
const maxRounds = z.number().int().min(1).max(10);
const timeoutMs = z.number().int().min(1000).max(1_800_000);

// Repo config is untrusted when the repo is someone else's: it may only tune the debate.
const RepoSchema = z
  .object({
    model,
    checkpoints: z.array(z.string().min(1).max(200)).max(20),
    maxRounds,
    timeoutMs,
  })
  .partial()
  .strict();

const EnvSchema = z
  .object({
    owner: z.string().regex(/^[\p{L}\p{N} .'-]{1,60}$/u, 'must be a plain name, 1-60 characters'),
    model,
    maxRounds: z.coerce.number().pipe(maxRounds),
    timeoutMs: z.coerce.number().pipe(timeoutMs),
  })
  .partial();

const ENV_NAMES = {
  owner: 'TAGTEAM_OWNER',
  model: 'TAGTEAM_MODEL',
  maxRounds: 'TAGTEAM_MAX_ROUNDS',
  timeoutMs: 'TAGTEAM_TIMEOUT_MS',
} as const;

type ConfigPart = z.infer<typeof RepoSchema> & z.infer<typeof EnvSchema>;

function validate<T extends ConfigPart>(
  schema: z.ZodType<T>,
  raw: unknown,
  source: string,
  name: (key: string) => string = (k) => k,
): T {
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const issues = result.error.issues.map((i) =>
    i.path.length > 0 ? `${name(i.path.join('.'))}: ${i.message}` : i.message,
  );
  throw new RefereeError(`${source} is invalid: ${issues.join('; ')}`);
}

export function parseConfig(text: string): z.infer<typeof RepoSchema> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new RefereeError(`.tagteam.json is not valid JSON: ${(err as Error).message}`);
  }
  return validate(RepoSchema, raw, '.tagteam.json');
}

export function parseEnv(env: NodeJS.ProcessEnv): z.infer<typeof EnvSchema> {
  const raw = Object.fromEntries(
    Object.entries(ENV_NAMES)
      .map(([key, name]) => [key, env[name]?.trim()])
      .filter(([, value]) => value !== undefined && value !== ''),
  );
  return validate(
    EnvSchema,
    raw,
    'TagTeam environment',
    (k) => ENV_NAMES[k as keyof typeof ENV_NAMES] ?? k,
  );
}

async function readRepoConfig(root: string): Promise<z.infer<typeof RepoSchema>> {
  try {
    return parseConfig(await readFile(join(root, '.tagteam.json'), 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw err;
  }
}

export async function loadConfig(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<TagteamConfig> {
  return { ...DEFAULT_CONFIG, ...parseEnv(env), ...(await readRepoConfig(root)) };
}
