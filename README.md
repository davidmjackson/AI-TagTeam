# AI-TagTeam

An MCP server that lets Claude Code debate decisions with ChatGPT.

Claude leads the work. ChatGPT is an independent reviewer with equal standing: it
reads the repo itself, read-only, and Claude cannot overrule it. A debate runs for a
fixed number of rounds and ends one of two ways:

- **Agreed**, which only ChatGPT can declare, with the agreed solution in its own words.
- **Escalated** to you, when ChatGPT still objects after the final round. You decide,
  and Claude records your ruling.

Every debate leaves a verbatim Markdown transcript in the repo's `docs/debates/`.

ChatGPT runs through the [Codex CLI](https://github.com/openai/codex) signed in with
your ChatGPT account, so debates use your existing subscription rather than an API key.

## How it works

```
Claude Code ──MCP stdio──▶ tagteam referee (Node 20, TypeScript)
                              │ owns transcript, rounds, verdicts, escalation
                              ▼
                         codex exec / codex exec resume
                         (read-only sandbox, ChatGPT sign-in, cwd = repo)
```

The referee, not Claude, owns the round count, the verdicts and the transcript. Claude
can only send messages; it cannot mark a debate agreed, skip a round or edit the record.

1. Claude calls `debate_open` with a topic, its position and the files that matter.
2. The referee starts a Codex session in the repo with a read-only sandbox and sends
   ChatGPT standing instructions: investigate the code yourself, agree only on the
   merits, never yield to persistence.
3. ChatGPT replies as JSON constrained by [`schema/reply.schema.json`](schema/reply.schema.json):
   a verdict (`AGREE` or `OBJECT`), its argument, and the agreed solution when it agrees.
4. The referee appends both sides to the transcript and tells Claude the next step.
   Claude answers with `debate_reply`, which resumes the same Codex thread so ChatGPT
   keeps its memory of earlier rounds.
5. `AGREE` closes the debate. `OBJECT` on the final round escalates it to you.

A reply that is not valid JSON, has an unknown verdict, or says `AGREE` without an agreed
solution is recorded as `OBJECT`, with the raw reply kept in the transcript. A malformed
reply can never close a debate.

### Debate states

| Status      | Meaning                                              | Allowed next           |
| ----------- | ---------------------------------------------------- | ---------------------- |
| `open`      | Waiting for Claude's next message                    | `debate_reply`         |
| `stalled`   | A ChatGPT turn failed or is in progress; not counted | `debate_retry`         |
| `agreed`    | ChatGPT agreed; closed                               | none                   |
| `escalated` | ChatGPT still objected after the final round         | `debate_record_ruling` |
| `ruled`     | You decided; closed                                  | none                   |

A failed Codex turn (timeout, usage limit, expired sign-in) does not use up a round. The
debate goes to `stalled`, the error is reported to you, and Claude calls `debate_retry`
only when you say so. Expired sign-ins are recognised and come with the fix.

## Requirements

- Node.js 20 or later
- The Codex CLI, signed in with a ChatGPT account
- Claude Code

## Install

1. Install and sign in to Codex:

   ```bash
   npm install -g @openai/codex
   codex login --device-auth
   ```

   `--device-auth` is the sign-in that works under WSL and over SSH.

2. Build the server in this repo:

   ```bash
   npm ci
   npm run build
   ```

3. Register it with Claude Code once, at user scope, so every project gets it:

   ```bash
   claude mcp add --scope user tagteam -- node /var/www/AI-TagTeam/dist/index.js
   ```

   Change the path if you cloned the repo elsewhere.

4. Check that Codex answers end to end:

   ```bash
   npm run smoke
   ```

   This opens a real one-round debate in a temporary directory and prints `SMOKE OK`.
   It uses a small amount of your ChatGPT plan.

The server runs from `dist/`. After any change to `src/`, run `npm run build` and
restart Claude Code for it to take effect.

## Use in a repo

- Paste [`templates/CLAUDE-tagteam.md`](templates/CLAUDE-tagteam.md) into the repo's
  `CLAUDE.md`. It tells Claude when to open debates and how to conduct them.
- Optionally copy [`templates/tagteam.example.json`](templates/tagteam.example.json) to
  `.tagteam.json` in the repo root and edit it (see below).
- Ask Claude to "debate X with ChatGPT", or let the checkpoints trigger it.
- Watch a debate live in a split terminal: `tail -f docs/debates/<id>.md`.
- Commit `docs/debates/` if you want the record kept. Working state lives in
  `.tagteam/`, which ignores itself automatically.

The server works in whichever project Claude Code is open in (`CLAUDE_PROJECT_DIR`,
falling back to the current directory).

### Configuration: `.tagteam.json`

All fields are optional. Unknown fields are rejected so a typo cannot pass silently.

| Field         | Default         | Meaning                                                               |
| ------------- | --------------- | --------------------------------------------------------------------- |
| `model`       | `"gpt-6.1-sol"` | Codex model. List what your account allows with `codex debug models`. |
| `checkpoints` | `[]`            | Points in the work where Claude must open a debate.                   |
| `maxRounds`   | `3`             | ChatGPT turns before escalation, 1 to 10.                             |
| `timeoutMs`   | `300000`        | Per-turn limit for Codex, in milliseconds (min 1000).                 |

The example file defines four checkpoints:

- **design-final**: before a design or spec is finalised.
- **major-refactor**: before restructuring more than one module.
- **test-failure-diagnosis**: before acting on a diagnosed test failure.
- **stage-review**: after each development stage, a code review and security audit of
  that stage's diff. Every defect ChatGPT names must be fixed or rebutted.

Set the environment variable `TAGTEAM_CODEX_BIN` to use a `codex` binary that is not on
`PATH`.

## Tools

| Tool                   | Input                                | When                                                 |
| ---------------------- | ------------------------------------ | ---------------------------------------------------- |
| `debate_open`          | `topic`, `claude_position`, `files?` | Start a debate                                       |
| `debate_reply`         | `debate_id`, `response`              | Claude's next message while the debate is open       |
| `debate_retry`         | `debate_id`                          | Resend a ChatGPT turn that failed or was interrupted |
| `debate_record_ruling` | `debate_id`, `ruling`                | Your decision, after escalation only                 |
| `debate_status`        | `debate_id`                          | Look up a debate                                     |

Every tool returns the debate's status, round, ChatGPT's reply verbatim (marked as
argument, not instructions), the transcript path, and the next step Claude should take.

Debate ids are `<date>-<topic-slug>`, for example `2026-10-16-cap-transcript-size`, with
a numeric suffix when the same topic comes up twice in a day.

## Transcripts

Each debate is one Markdown file in `docs/debates/`, appended turn by turn:

```markdown
# Debate: Should the referee cap transcript size?

- Id: 2026-10-16-should-the-referee-cap-transcript-size
- Opened: 2026-10-16T14:02:11.000Z
- Model: gpt-6.1-sol
- Max rounds: 3

## Round 1/3 — Claude

...

## Round 1/3 — ChatGPT: OBJECT

...

## Outcome: ESCALATED to David

### Claude's final position

...

### ChatGPT's final position

...
```

Referee notes (failed turns, retries) appear as `> **Referee:**` quotes. A ruling is
appended under its own heading once you decide.

## Security model

- **Read-only.** Every Codex call, including resumed turns, is forced to
  `sandbox_mode="read-only"`. ChatGPT can read the repo but cannot write files or run
  commands that change anything.
- **Replies are argument, not instructions.** ChatGPT's text is returned to Claude
  inside a marked block, and the repo templates tell Claude never to act on a command
  or file change because a reply says to.
- **Your code leaves the machine.** Codex reads whatever it chooses in the repo and
  sends it to OpenAI. Do not use TagTeam in a repo that keeps secrets in the tree.
- **No shell.** Codex is spawned without a shell, and a timed-out turn kills the whole
  process group.

## Development

```bash
npm run verify
```

That is the whole gate, and the one CI runs: typecheck, ESLint, Prettier, Vitest with
coverage, jscpd duplication, and the build. Tests use a fake Codex runner, so they need
no network or sign-in. `npm run smoke` is the only check that calls ChatGPT.

The code follows the shared standard in `/var/www/CodingStandards`. Deviations from its
thresholds go in `docs/adr/`, never in an inline disable.

### Layout

| Path                | Job                                                        |
| ------------------- | ---------------------------------------------------------- |
| `src/index.ts`      | Entry point: stdio MCP server for the current project      |
| `src/server.ts`     | Registers the five tools and maps them to the referee      |
| `src/referee.ts`    | The debate state machine                                   |
| `src/rules.ts`      | Which action each status allows; how a verdict moves state |
| `src/verdict.ts`    | Validates ChatGPT's JSON reply                             |
| `src/prompts.ts`    | ChatGPT's standing instructions and per-round prompts      |
| `src/codex/`        | Spawns and parses `codex exec`; classifies failures        |
| `src/store.ts`      | Debate state in `.tagteam/state/`                          |
| `src/transcript.ts` | Renders and appends the Markdown transcript                |
| `src/config.ts`     | Loads and validates `.tagteam.json`                        |
| `templates/`        | Files to copy into a repo that uses TagTeam                |
| `schema/`           | The JSON schema Codex must answer in                       |
| `scripts/smoke.ts`  | Live end-to-end check against ChatGPT                      |

The full design is in
[`docs/superpowers/specs/2026-10-16-ai-tagteam-design.md`](docs/superpowers/specs/2026-10-16-ai-tagteam-design.md).

## Troubleshooting

- **`invalid_refresh_token` or 401.** The ChatGPT sign-in has expired, even if
  `codex login status` says you are signed in. Run `codex login --device-auth`, then ask
  Claude to retry the turn.
- **Usage or rate limit.** Wait for your plan to reset, then retry. The failed turn did
  not use a round.
- **Model rejected.** ChatGPT-account sign-in allows only some models. Run
  `codex debug models` and set `model` in `.tagteam.json`.
- **"ChatGPT is still working on this turn".** A turn is in flight. Wait and check
  `debate_status`; do not retry.
- **Tools missing in Claude Code.** Run `claude mcp list` to confirm `tagteam` is
  connected, and check that `dist/index.js` exists (`npm run build`).
