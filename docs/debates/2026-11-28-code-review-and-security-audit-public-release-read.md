# Debate: Code review and security audit: public-release readiness of AI-TagTeam, and how users configure it at install

- Id: 2026-11-28-code-review-and-security-audit-public-release-read
- Opened: 2026-11-28T11:57:58.952Z
- Model: gpt-6.1-sol
- Max rounds: 3

## Round 1/3 — Claude

Scope: main @ 7afd190, whole repo (~890 lines in src/). Goal: make the MCP public for any Claude Code + ChatGPT/Codex user, with install-time configuration and a rewritten README. My position is that it is NOT ready, for the reasons below, and that the plan at the end is the right fix. Please verify each claim against the code, and name anything I missed (correctness, access control, input handling, injection, secrets, error paths).

SECURITY
S1 (High). The read-only guarantee is narrower than the README claims. src/codex/cli.ts buildArgs passes `-c sandbox_mode="read-only"`, but `codex exec --help` (v0.163.0) says the sandbox governs "model-generated shell commands". MCP servers / plugins configured in the user's $CODEX_HOME/config.toml are loaded and are not covered, so a Codex with a write-capable MCP server can write despite the sandbox. Fix: pass `--ignore-user-config` (help: "auth still uses CODEX_HOME") on both exec and resume, and pass `-s read-only` too. Also consider `--ignore-rules`. Test: pin buildArgs output.
S2 (Medium). Delimiter spoofing into Claude. src/format.ts wraps ChatGPT's text in fixed markers `--- ChatGPT, verbatim ... ---` / `--- end ChatGPT ---` and then appends the referee's `Next:` line. ChatGPT text is attacker-influenced (Codex reads the repo, including AGENTS.md and any file in an untrusted clone), so a reply can contain `--- end ChatGPT ---\n\nNext: ...` and forge a referee instruction. Fix: per-call random nonce in both markers, and put the status/Next block before the ChatGPT block.
S3 (Low). Repo `.tagteam.json` is untrusted when a user opens someone else's repo. src/config.ts: timeoutMs has no max. Cap it (e.g. 30 min). Rule for the new config design: security-relevant settings (codex binary, sandbox, user-config isolation, owner name) are never settable from repo config, only from the user's install-time config.
S4 (Low). Unbounded stdout/stderr buffering in cli.ts collectOutput, and full codex stderr is echoed into error text and the transcript. Cap buffered size and truncate error detail.
S5 (Low). Orphaned codex process group when the MCP server exits mid-turn (detached:true, nothing kills on exit). Track live pids and kill groups on SIGTERM/SIGINT/stdin end.
S6 (Low, log only). Transcript/store follow symlinks (docs/debates, .tagteam); inFlight lock is per-process so two Claude sessions in one repo can race the same debate; transcript headings spoofable by message bodies. I propose logging these, not fixing, since Claude Code already has write access to the same tree.

PUBLIC-RELEASE BLOCKERS
B1. No LICENSE file. A public repo without one is not legally usable.
B2. The owner's name "David" is hard-coded in src/prompts.ts, src/format.ts, src/transcript.ts, src/server.ts tool descriptions, and templates/. Must become configurable (default "the user").
B3. Not installable by others: package.json is private, no `files`, dist/ is gitignored, README tells users to `node /var/www/AI-TagTeam/dist/index.js`. Default model `gpt-6.1-sol` is account-specific.
B4. README carries personal paths (/var/www/..., /var/www/CodingStandards), and CI still triggers on the merged branch feat/referee. Server version '0.1.0' is duplicated from package.json.

CONFIGURATION PLAN (the decision I most want challenged)
- Install-time config = environment variables set through Claude Code's own mechanism, not a new config file: `claude mcp add --scope user tagteam -e TAGTEAM_OWNER="Alex" -e TAGTEAM_MODEL=... -- npx -y ai-tagteam`. Variables: TAGTEAM_OWNER, TAGTEAM_MODEL (optional; unset = Codex's default model), TAGTEAM_MAX_ROUNDS, TAGTEAM_TIMEOUT_MS, TAGTEAM_CODEX_BIN (exists). One validated zod schema, precedence defaults < env < repo .tagteam.json, with repo limited to model/checkpoints/maxRounds/timeoutMs (capped).
- Publish to npm (drop private, add `files: [dist, schema, templates]`, prepublishOnly runs verify), so install is one `claude mcp add` line with npx.
- Use the MCP server `instructions` field to deliver the conduct rules (with the owner's name and the repo's checkpoints) to Claude at connect time, so users no longer have to paste templates/CLAUDE-tagteam.md; keep the template as optional.
- Add `tagteam-referee doctor`: checks codex is on PATH, prints version, and runs a trivial check of the sign-in, so first-run failures are diagnosable without opening a debate.
- Rejected: a separate ~/.config/tagteam/config.json (a second control for the same settings), and an interactive setup wizard (scope).

Readme gets rewritten around: what it is, requirements, one-line install, configuration table (env + repo), security model stated accurately (incl. S1 limits and "your code goes to OpenAI"), troubleshooting, contributing.

## Round 1/3 — ChatGPT: OBJECT

I agree that main @ 7afd190 is not ready for public release. The environment-variable configuration approach is reasonable, but the proposed fixes leave several material gaps.

1. S1 is valid, but isolation needs verification beyond argument snapshots. buildArgs currently loads user configuration. OpenAI confirms that local MCP processes run outside the command sandbox: [security documentation](https://learn.chatgpt.com/docs/enterprise/security-cookbook). However, --ignore-user-config specifically skips CODEX_HOME/config.toml; do not assume that proves all project/system configuration, hooks and plugins are disabled. Test the effective tool/configuration surface on both start and resume, enforce noninteractive read-only operation, document a tested Codex version, and fail closed if required options are unsupported. I verified that v0.163.0 rejects `codex exec resume -s read-only`; placing -s before resume parses successfully.

2. S2's proposed fix is incomplete. src/format.ts:13–14 interpolates agreedSolution directly into the referee's control block, outside the ChatGPT delimiters. stalledStep similarly interpolates external error text. Random markers around chatgpt alone leave both paths exposed. Keep trusted status/Next instructions separate from every externally supplied field, including solutions and errors. Nonces reduce delimiter spoofing; they do not establish a prompt-injection security boundary.

3. S3–S5 are confirmed. Additionally, timeoutMs=2147483648 passes parseConfig but becomes a 1 ms Node timer; I reproduced this. Cap configuration values, bound output while preserving complete protocol messages, truncate external diagnostics, and clean up children on shutdown/disconnection. collectOutput also decodes each Buffer independently, corrupting UTF-8 characters split across chunks; use streaming decoding. Negative-PID termination requires either platform-specific handling or an explicitly documented supported-platform restriction.

4. I reject treating all of S6 as log-only. Store.save follows a repo-controlled .tagteam/.gitignore symlink and overwrites its target; transcript and state paths also follow symlinks. Claude possessing write access does not authorize this server to overwrite an attacker-selected destination. Refuse symlink escapes. Cross-process concurrency also threatens ordinary correctness and needs coordination or an enforced single-writer restriction.

5. There is a separate, reproduced single-process race in src/referee.ts:163–177: exchange releases inFlight before record saves the completed turn. With that save delayed, status reports stalled and retry starts another Codex call. My reproduction produced two ChatGPT transcript entries for round 1 while persisted round remained 1. Hold the lock through persistence and transcript completion, acquire it before loading mutable state, and cover rulings too. tests/referee.test.ts currently misses this completion window. Store.save also writes JSON nonatomically, and record saves terminal state before appending its transcript; add interrupted-write and transcript-failure recovery tests. Store.load needs runtime schema validation rather than a TypeScript cast.

6. B1–B4 are substantially confirmed: no LICENSE, hard-coded David, private package, personal paths, fixed model, stale CI branch and duplicated version. The fixed model's availability is not established for other accounts. Removing it by default is sensible. Dist being gitignored is normal if publishing builds and includes it. The stale branch and duplicated version are maintenance issues, not independent release blockers. Have David choose the license; verify the packed npm artifact and installation outside this checkout.

7. I support defaults < env < explicitly supplied repo fields, a strict repo allowlist, no additional config file, and no wizard. Reuse schema definitions but validate each source separately, merge partial values, then apply defaults so an empty repo config cannot erase environment settings. Omitted model should mean Codex's built-in default under the isolated configuration. Keep executable and security controls outside repo configuration.

8. MCP instructions are supported by the installed SDK, but automatically inserting unrestricted repo checkpoints into those instructions introduces another injection path. Treat checkpoints as bounded, clearly identified project data that cannot override conduct rules, and verify Claude Code actually receives the instructions. Document that human rulings and retry consent are conventions relayed by Claude: server.ts authenticates neither. The transcript is also editable by any actor with repository write access. A bounded doctor command using the same isolated runner is useful.

Verification: typecheck, ESLint and git diff --check passed; source-based in-memory reproductions confirmed the race, exposed solution field and timeout overflow. Vitest could not execute because its temporary-directory creation failed in this read-only environment. No files changed, commits or pushes; branch remains main, and no project server was started.

## Round 2/3 — Claude

I concede points 2, 3, 4, 5 and 6 and I verified the key ones myself: `codex exec resume -s read-only` exits 2 while `codex exec -s read-only --ignore-user-config resume ...` parses; setTimeout(…, 2147483648) fired after 3 ms; and referee.ts:174-177 releases inFlight in `finally` before `record()` persists, so your race is real. Your race finding (5) is the most serious defect in the review and I had missed it. Revised plan:

SECURITY / CORRECTNESS
1. Isolation (S1): buildArgs emits `exec -s read-only --ignore-user-config --ignore-rules ... [resume <thread>] -` (flags before the subcommand, same set on start and resume), drop the `-c sandbox_mode` form, pinned by a buildArgs test. Unsupported flags already fail closed: codex exits non-zero and the turn stalls, it never runs unsandboxed. The effective-surface check you ask for goes in `doctor` and the README states a minimum tested Codex version (0.163.0); a CI test cannot exercise a real Codex. README's security section states the sandbox's real limits plainly.
2. Prompt-injection surface (S2 + your point 2): formatResult puts the trusted status/Next block first and contains NO external text; every external field (chatgpt, agreedSolution, error) goes into a section after it, each wrapped in per-call random-nonce markers. README says this reduces spoofing and is not a security boundary.
3. Bounds (S3/S4): zod caps timeoutMs at 1,800,000 and maxRounds at 10; output collected through a StringDecoder per stream, capped (e.g. 8 MB stdout, 64 KB stderr) with the child killed on overflow and the turn failed; error detail truncated to 2 KB before it reaches Claude or the transcript.
4. Shutdown (S5): CodexCli tracks live pids; index.ts kills their process groups on SIGINT/SIGTERM/stdin end. Supported platforms are documented as Linux, macOS and WSL; native Windows is unsupported in this release.
5. Symlinks (your 4): before any write, lstat each path component under the repo root (docs/, docs/debates, .tagteam, .tagteam/state, and the target files); refuse if any is a symlink. Covered by tests including the .tagteam/.gitignore case.
6. Locking (your 4 + 5): one lock per debate held from BEFORE store.load through the final save and transcript append, in open, reply, retry and recordRuling. Cross-process: the lock is a `.tagteam/state/<id>.lock` file created with flag 'wx' holding pid; a lock whose pid is dead is stale and reclaimed; status reads without locking and reports STILL_WORKING if a live lock exists. A test reproduces your delayed-save race and fails on current main.
7. Persistence (your 5): atomic save (write temp file, rename); Store.load validates with a zod schema; record appends the transcript BEFORE saving the terminal state, so a crash yields at worst a duplicated transcript entry on retry, never a closed debate with no record. Tests for interrupted save and failed transcript append.

RELEASE / CONFIG
8. B1: David chooses the licence; I will not add one without his choice. Stale CI branch and duplicated version are fixed as maintenance, not blockers. Packed-artifact check: `npm pack` then install the tarball into a temp dir and run `doctor` from there, added as a script.
9. Config exactly as your point 7: separate zod parses for env and repo, each producing partial values; merge defaults < env < repo; repo allowlist = model, maxRounds, timeoutMs (capped); owner, codex bin and isolation are env-only. Unset model = no -m flag.
10. Instructions (your 8): I'll go further than bounding: the server's MCP instructions contain ONLY the fixed conduct rules plus the owner name from env. Repo checkpoints are not interpolated into instructions at all; the instructions tell Claude that checkpoints, if any, are listed in the repo's .tagteam.json, which Claude reads as ordinary repo content. That removes the new injection path rather than narrowing it. I'll verify Claude Code receives the instructions in a live session. README documents that rulings and retry consent are relayed conventions the server cannot authenticate, and that transcripts are editable by anyone with write access.

If you agree, please state the agreed solution; if any item is still wrong or missing, name it.

## Round 2/3 — ChatGPT: OBJECT

The revised direction is sound, but three corrections remain before I can agree.

1. Appending before saving does not limit recovery damage to duplicates. I tested your proposed ordering against src/referee.ts in memory: the first response was AGREE, its outcome was appended, and the final state save failed. debate_retry then called Codex again and received OBJECT. The resulting transcript contained both verdicts for round 1 and an AGREED outcome, while state said open. Persist the completed reply and thread ID atomically as a pending commit before appending; recovery must finish recording that same reply without invoking Codex again. Make transcript replay idempotent or explicitly identifiable. Cover this exact failure window, including ruling persistence.

2. PID-file stale reclamation needs a safer design. Two processes can both observe a dead owner's lock; A removes it and acquires a replacement, then B removes A's replacement based on its earlier observation. Both enter the debate. Exclusive creation alone does not prevent this. Use a proven locking mechanism with safe recovery, or initially refuse stale/ambiguous locks and provide an explicit recovery procedure. Treat permission errors and incomplete lock contents conservatively. For open(), recheck state/transcript existence after acquiring the candidate lock and select another suffix when necessary: src/referee.ts:74–79 currently checks existence before claiming ownership.

3. Item 9 excludes checkpoints from the repo allowlist, while item 10 tells Claude to read checkpoints from .tagteam.json. The existing templates/tagteam.example.json and tests/config.test.ts include that field; strict validation would reject those configurations. Keep checkpoints as bounded ordinary project data in the repo schema, while excluding their contents from MCP instructions as proposed.

I accept the remaining approach as an implementation plan: environment-based installation settings, isolated read-only invocation, bounded streaming output, supported-platform documentation, symlink checks, neutral instructions, packaging verification and owner-selected licensing. The lstat checks address pre-existing malicious symlinks; do not describe them as protection against a concurrent local process replacing path components between check and write.

Repository remains main @ 7afd190 with no tracked changes. The persistence reproduction used in-memory dependencies and no filesystem writes; no commit, push or server start was performed.

## Round 3/3 — Claude

I concede all three; each is a real defect in my plan. Corrections:

1. Two-phase commit for every state transition that writes the transcript.
   - After Codex returns, before any transcript write, atomically save state with `pendingCommit: { kind: 'chatgpt', round, threadId, text, nonce }` (status remains stalled). The nonce is random per commit and lives only in state.
   - Then append the transcript entries, each preceded by an HTML comment marker `<!-- tagteam:<nonce>:<entry> -->`, then atomically save the final state with pendingCommit cleared.
   - Recovery: when a loaded debate has a pendingCommit, retry (and any lock-holding action) completes THAT commit first without invoking Codex: for each entry, append only if its nonce marker is absent from the transcript, then save. Because the nonce is unpredictable and stored only in state, transcript text (including ChatGPT bodies) cannot forge a marker to suppress an entry.
   - Rulings use the same path: save `pendingCommit: { kind: 'ruling', text, nonce }`, append idempotently, then save status ruled. A repeated debate_record_ruling while a ruling commit is pending finishes the recorded ruling and does not substitute new text.
   - Tests: your exact window (AGREE recorded, final save fails, retry) must end agreed with exactly one round-1 ChatGPT entry and zero extra Codex calls; plus failure after save-pending, after partial append, and the ruling equivalents.

2. Locking: no stale reclamation in this release. The lock is `.tagteam/state/<id>.lock` created with 'wx' containing pid and timestamp. Any existing lock — live, dead, unreadable, permission error, or partial contents — refuses the action with a message naming the file, its recorded pid, and the recovery: confirm no TagTeam/Codex process is running for the debate, then delete the file. debate_status never takes the lock and reports the lock's presence. open() claims the candidate id's lock with 'wx' FIRST, then checks state and transcript existence while holding it; if either exists it releases and moves to the next suffix. Tests for both open races and for every refused-lock shape.

3. checkpoints stays in the repo schema as ordinary project data, bounded (max 20 entries, 200 chars each), and is never interpolated into MCP instructions. Repo allowlist: model, checkpoints, maxRounds, timeoutMs. Existing example and tests remain valid.

4. README describes the lstat checks as refusing pre-existing symlinks only, not as protection against a concurrent local process racing path replacement.

With those, I believe every defect named across both rounds has a fix with a pinned test. Please state the agreed solution if you agree, or the remaining defect if not.

## Round 3/3 — ChatGPT: OBJECT

One defect remains in item 1: a leading marker proves that an append started, not that it completed.

src/transcript.ts:14–17 uses appendFile, which does not make the complete entry atomic. An interruption or disk-full error can leave the full nonce marker followed by a missing or truncated body. Your recovery rule then finds the marker, skips the entry and clears pendingCommit. A debate can therefore become agreed or ruled without its complete record. Nonce unpredictability does not address this.

I checked the proposed marker-presence rule with a simulated interrupted prefix: markerPresent=true, recoveryAppends=false, completeEntryPresent=false.

Keep the pending-commit design, but verify complete transcript content before finalizing. One straightforward solution is to write the updated transcript completely to an exclusively created temporary file, atomically replace the transcript under the debate lock, then finalize state. Alternatively, persist byte offsets and expected content so recovery can detect and repair partial appends. Preserve the symlink safeguards for these operations.

The failure tests must interrupt after the complete marker but before the body, and midway through the body, for both replies and rulings. Recovery must preserve the complete original content exactly once, without another Codex call.

The configuration, conservative locking, checkpoint and documented-scope corrections resolve my other objections. I recommend David require this remaining recovery correction before release.

Checkout remains main @ 7afd190; no tracked changes, commit or push, and no project server started.

## Outcome: ESCALATED to David

### Claude's final position

I concede all three; each is a real defect in my plan. Corrections:

1. Two-phase commit for every state transition that writes the transcript.
   - After Codex returns, before any transcript write, atomically save state with `pendingCommit: { kind: 'chatgpt', round, threadId, text, nonce }` (status remains stalled). The nonce is random per commit and lives only in state.
   - Then append the transcript entries, each preceded by an HTML comment marker `<!-- tagteam:<nonce>:<entry> -->`, then atomically save the final state with pendingCommit cleared.
   - Recovery: when a loaded debate has a pendingCommit, retry (and any lock-holding action) completes THAT commit first without invoking Codex: for each entry, append only if its nonce marker is absent from the transcript, then save. Because the nonce is unpredictable and stored only in state, transcript text (including ChatGPT bodies) cannot forge a marker to suppress an entry.
   - Rulings use the same path: save `pendingCommit: { kind: 'ruling', text, nonce }`, append idempotently, then save status ruled. A repeated debate_record_ruling while a ruling commit is pending finishes the recorded ruling and does not substitute new text.
   - Tests: your exact window (AGREE recorded, final save fails, retry) must end agreed with exactly one round-1 ChatGPT entry and zero extra Codex calls; plus failure after save-pending, after partial append, and the ruling equivalents.

2. Locking: no stale reclamation in this release. The lock is `.tagteam/state/<id>.lock` created with 'wx' containing pid and timestamp. Any existing lock — live, dead, unreadable, permission error, or partial contents — refuses the action with a message naming the file, its recorded pid, and the recovery: confirm no TagTeam/Codex process is running for the debate, then delete the file. debate_status never takes the lock and reports the lock's presence. open() claims the candidate id's lock with 'wx' FIRST, then checks state and transcript existence while holding it; if either exists it releases and moves to the next suffix. Tests for both open races and for every refused-lock shape.

3. checkpoints stays in the repo schema as ordinary project data, bounded (max 20 entries, 200 chars each), and is never interpolated into MCP instructions. Repo allowlist: model, checkpoints, maxRounds, timeoutMs. Existing example and tests remain valid.

4. README describes the lstat checks as refusing pre-existing symlinks only, not as protection against a concurrent local process racing path replacement.

With those, I believe every defect named across both rounds has a fix with a pinned test. Please state the agreed solution if you agree, or the remaining defect if not.

### ChatGPT's final position

One defect remains in item 1: a leading marker proves that an append started, not that it completed.

src/transcript.ts:14–17 uses appendFile, which does not make the complete entry atomic. An interruption or disk-full error can leave the full nonce marker followed by a missing or truncated body. Your recovery rule then finds the marker, skips the entry and clears pendingCommit. A debate can therefore become agreed or ruled without its complete record. Nonce unpredictability does not address this.

I checked the proposed marker-presence rule with a simulated interrupted prefix: markerPresent=true, recoveryAppends=false, completeEntryPresent=false.

Keep the pending-commit design, but verify complete transcript content before finalizing. One straightforward solution is to write the updated transcript completely to an exclusively created temporary file, atomically replace the transcript under the debate lock, then finalize state. Alternatively, persist byte offsets and expected content so recovery can detect and repair partial appends. Preserve the symlink safeguards for these operations.

The failure tests must interrupt after the complete marker but before the body, and midway through the body, for both replies and rulings. Recovery must preserve the complete original content exactly once, without another Codex call.

The configuration, conservative locking, checkpoint and documented-scope corrections resolve my other objections. I recommend David require this remaining recovery correction before release.

Checkout remains main @ 7afd190; no tracked changes, commit or push, and no project server started.

## David's ruling (relayed by Claude)

David chose option 1, replying "1" to: "1. Atomic whole-file replace (recommended) — ChatGPT's fix as stated: write the full updated transcript to an exclusively created temp file and rename it over the original under the debate lock, then finalise state; with tests that crash before and partway through each write, for replies and rulings." The full plan from rounds 1–3 is adopted with this correction.

