# agent-diff-guard

AI coding agents can quietly wander: a "small refactor" that deletes a test suite, a
stray `.env`, a lockfile rewrite nobody reviewed. `agent-diff-guard` is a small,
zero-dependency CLI that compares an agent's branch against a policy file and fails
before those changes reach `main`, locally or in CI.

It does one thing: it looks at the diff, applies your rules, prints what it found, and
exits non-zero. No server, no account, no vendor lock-in.

![CI](https://github.com/wimmange/agent-diff-guard/actions/workflows/ci.yml/badge.svg)

## Quickstart

```bash
git clone https://github.com/wimmange/agent-diff-guard.git
cd agent-diff-guard
npm install
npm run build

# in any repository you want to guard:
node /path/to/agent-diff-guard/dist/index.js check --base main
```

Prefer a global `guard` command:

```bash
npm link    # run once inside this checkout
guard check --base main
```

Copy `guard.config.example.json` to `guard.config.json` in your repository to set your
own policy. Without a config file the built-in defaults apply.

## What it looks like

Given a branch that refactored `src/app.ts`, deleted a test and committed a `.env`:

```text
$ guard check --base main --config guard.config.example.json
agent-diff-guard v0.1.1
base: main (merge-base 40c0ba10)
scope: 3 changed files (+3 / -2)
  A .env +1 / -0
  M src/app.ts +2 / -1
  D test/app.test.ts +0 / -1

FAIL [protected-path] Protected path modified: .env (matched ".env").
FAIL [test-deletion] Test file deleted: test/app.test.ts.
FAIL [tests-missing] Source changed without any test change: src/app.ts.

3 violations found
```

Add `--json` for the same data as machine-readable output (files, line counts and a
`violations` array). Exit codes: `0` clean, `1` violations, `2` error.

## Policy file

```json
{
  "maxChangedFiles": 15,
  "protectedPaths": [".env", ".github/workflows/", "pnpm-lock.yaml", "package-lock.json"],
  "requireTestsForSrcChanges": true
}
```

Every option, with its default:

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `maxChangedFiles` | number | `50` | Maximum changed files. `0` disables the rule. |
| `maxChangedLines` | number | `1000` | Maximum added + deleted lines. `0` disables the rule. |
| `protectedPaths` | string[] | `.env`, `.env.*`, `**/*.pem`, `**/*.key` | Paths an agent must not modify. |
| `requireTestsForSrcChanges` | boolean | `false` | Fail when source changes and no test file is added or modified. |
| `srcPaths` | string[] | `src/` | What counts as source. |
| `testPaths` | string[] | `test/`, `tests/`, `__tests__/`, `*.test.*`, `*.spec.*`, `*_test.*` | What counts as a test. |
| `denyTestDeletion` | boolean | `true` | Fail when a test file is deleted or renamed away. |
| `denyPatterns` | object[] | built-in secret and shell patterns | `{ "name", "pattern", "message?" }`, tested against every added line. |
| `ignorePaths` | string[] | `[]` | Paths ignored entirely: not counted, not scanned. |
| `base` | string | auto-detect | Ref to compare against. |

Path patterns can be:

- `src/` — a directory (everything under it)
- `src/index.ts` — an exact path
- `.env` — a bare filename, matched anywhere in the tree
- `**/*.pem`, `*.test.*` — globs with `*`, `**` and `?`

The built-in `denyPatterns` cover private keys, AWS/GitHub/Slack/OpenAI/Google
credentials, and `curl ... | sh`. Provide your own array to replace them.

Since `unknown` keys are rejected, a typo such as `maxChangeFiles` fails loudly instead
of silently disabling a rule.

## Rules

| Rule | Trigger |
| --- | --- |
| `max-changed-files` | More changed files than `maxChangedFiles`. |
| `max-changed-lines` | More added + deleted lines than `maxChangedLines`. |
| `protected-path` | A changed file matches `protectedPaths`. |
| `test-deletion` | A test file is deleted. |
| `tests-missing` | Source changed, but no test was added or modified. |
| `deny-pattern` | An added line matches a `denyPatterns` expression. |

Untracked files are included by default so half-finished agent output is caught too;
pass `--no-untracked` to ignore them.

## Isolated worktrees

Agents that run in parallel need separate checkouts. The built-in helpers wrap
`git worktree`:

```bash
guard worktree add ../task-42 --branch agent/task-42 --base main
cd ../task-42        # the agent works here
guard check --base main
guard worktree remove ../task-42
```

`worktree add` creates the branch for you and refuses to reuse an existing branch name.

## GitHub Actions

The repository's own CI (`.github/workflows/ci.yml`) typechecks, runs the test suite,
then guards the pull request diff with `guard.config.json`:

```yaml
- uses: actions/checkout@v5
  with:
    fetch-depth: 0

- uses: actions/setup-node@v5
  with:
    node-version: 20
    cache: npm

- run: npm ci
- run: npm run build

- name: Guard
  run: node dist/index.js check --base "origin/${{ github.base_ref }}" --summary --annotations --sarif guard.sarif

- name: Upload SARIF
  if: always() && hashFiles('guard.sarif') != ''
  uses: github/codeql-action/upload-sarif@v4
  with:
    sarif_file: guard.sarif
    category: agent-diff-guard
```

`fetch-depth: 0` matters: the guard needs the base branch history to compute the diff.
Uploading SARIF needs `permissions: security-events: write` on the workflow (or the job).

With `--summary`, the guard appends a Markdown section to the run's job summary, so the
pull request's checks page shows what tripped - rule, location and detail - even when the
step fails the job:

| Rule | Location | Detail |
| --- | --- | --- |
| `protected-path` | `.env` | Protected path modified: .env (matched ".env"). |
| `test-deletion` | `test/app.test.ts` | Test file deleted: test/app.test.ts. |
| `tests-missing` | `src/app.ts` | Source changed without any test change: src/app.ts. |

It writes to `$GITHUB_STEP_SUMMARY` (set automatically inside Actions). Outside CI, use
`--summary-file guard-summary.md` to write the same Markdown anywhere.

With `--annotations`, each violation is also emitted as a GitHub check annotation, so it
appears on the pull request's **Files changed** tab for every viewer - no sign-in, no
summary panel:

```text
::error file=.env,line=1,endLine=1,title=protected-path::Protected path modified: .env (matched ".env").
::error file=src/app.ts,line=4,endLine=4,title=deny-pattern::AWS access key id added at src/app.ts:4.
```

The `file`, `line` and `endLine` properties put a comment on the offending line. File-level
rules such as `protected-path` point at line 1, deleted files stay file-level, `tests-missing` points at the source file it names, and the
two size limits (`max-changed-files`, `max-changed-lines`) have no path and become
check-level annotations.
GitHub accepts at most 10 workflow-command annotations per step, so the guard annotates
the first 10 and reports the remainder on stderr and in the job summary.

With `--sarif guard.sarif` the guard also writes a SARIF 2.1.0 log. Upload it with
`github/codeql-action/upload-sarif` and each violation becomes a code scanning alert,
listed in the Security tab and flagged on the pull request:

```json
{
  "ruleId": "deny-pattern",
  "level": "error",
  "message": { "text": "AWS access key id added at src/app.ts:4." },
  "locations": [
    {
      "physicalLocation": {
        "artifactLocation": { "uri": "src/app.ts", "uriBaseId": "%SRCROOT%" },
        "region": { "startLine": 4, "endLine": 4 }
      }
    }
  ]
}
```

Code scanning discards results that have no location, so `tests-missing` is reported
against the source file it names and the two size limits (`max-changed-files`,
`max-changed-lines`) are anchored to the first changed file instead of being dropped.
Every alert carries a stable fingerprint, so a violation keeps its
alert identity as the branch moves rather than looking new on every push.

## Status

**Works today (v0.1.1)** — the `check` command with the six rules above, JSON output,
GitHub Actions job summaries (`--summary` / `--summary-file`), inline check annotations
(`--annotations`), SARIF output (`--sarif`) for GitHub code scanning, untracked-file
handling, `worktree add/list/remove`, and the CI self-check. Covered by tests that build
real temporary Git repositories.

**Not built yet** — deliberately left out of v0.1.1:

- Per-worktree allowed-path manifests that reject stray writes at commit time
- Baseline suppression so existing debt does not block adoption
- A `guard init` wizard and an npm release (`npx agent-diff-guard`)

## Limits

This is a heuristic diff guard, not a security product. The secret patterns are
regular expressions: they will miss novel token formats and they cannot tell a real key
from a convincing test fixture. It only inspects the diff against one base ref, and it
cannot stop an agent from writing files — it reports what happened, fast and
deterministically, so a human or CI can act on it.

## License

MIT — Copyright © 2026 [Wim Mangé](https://github.com/wimmange).
