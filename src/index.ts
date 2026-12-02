#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { formatAnnotationNotice, formatAnnotations } from './annotations.js';
import { loadConfig } from './config.js';
import { runCheck } from './check.js';
import { formatReport } from './report.js';
import { buildSarif } from './sarif.js';
import { appendSummary, formatSummary } from './summary.js';
import { addWorktree, listWorktrees, removeWorktree } from './worktree.js';
import { VERSION } from './version.js';

const USAGE = `agent-diff-guard v${VERSION} - diff & worktree guardrails for AI coding agents

Usage:
  guard check [options]                    Audit the current branch's changes against the policy
  guard worktree add <dir> [options]       Create an isolated worktree on a new agent branch
  guard worktree list                      List worktrees
  guard worktree remove <dir> [--force]    Remove a worktree

Check options:
  --base <ref>              Git ref to compare against (default: origin/main, main, ...)
  --config <path>           Policy file (default: ./guard.config.json)
  --json                    Print a machine-readable JSON result
  --summary                 Append a Markdown job summary to $GITHUB_STEP_SUMMARY
  --summary-file <path>     Append the same Markdown summary to a file
  --annotations             Emit GitHub check annotations for each violation
  --sarif <path>            Write a SARIF 2.1.0 report for GitHub code scanning
  --no-untracked            Ignore untracked files
  --max-changed-files <n>   Override the changed-file limit (0 disables)
  --max-changed-lines <n>   Override the changed-line limit (0 disables)

Worktree options:
  --branch <name>           Branch to create (default: agent/<dir name>)
  --base <ref>              Commit to branch from (default: HEAD)

Exit codes: 0 clean, 1 violations, 2 error
`;

interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | true>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | true> = {};

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;

    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const separator = body.indexOf('=');
      if (separator !== -1) {
        flags[body.slice(0, separator)] = body.slice(separator + 1);
        continue;
      }
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith('-')) {
        flags[body] = next;
        index += 1;
      } else {
        flags[body] = true;
      }
      continue;
    }

    if (arg === '-h') {
      flags.help = true;
      continue;
    }
    if (arg === '-v') {
      flags.version = true;
      continue;
    }
    positionals.push(arg);
  }

  return { positionals, flags };
}

function stringFlag(flags: ParsedArgs['flags'], key: string): string | undefined {
  const value = flags[key];
  if (value === undefined) return undefined;
  if (value === true) throw new Error(`--${key} requires a value.`);
  return value;
}

function numberFlag(flags: ParsedArgs['flags'], key: string): number | undefined {
  const raw = stringFlag(flags, key);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`--${key} must be a non-negative number.`);
  return value;
}

function runCheckCommand(flags: ParsedArgs['flags']): number {
  const config = loadConfig(stringFlag(flags, 'config'));

  const maxChangedFiles = numberFlag(flags, 'max-changed-files');
  if (maxChangedFiles !== undefined) config.maxChangedFiles = maxChangedFiles;

  const maxChangedLines = numberFlag(flags, 'max-changed-lines');
  if (maxChangedLines !== undefined) config.maxChangedLines = maxChangedLines;

  const result = runCheck({
    base: stringFlag(flags, 'base'),
    config,
    includeUntracked: flags['no-untracked'] !== true,
  });

  if (flags.json === true) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(formatReport(result, VERSION));
  }

  const summaryFile = stringFlag(flags, 'summary-file');
  const summaryPath = summaryFile ?? (flags.summary === true ? process.env.GITHUB_STEP_SUMMARY : undefined);

  if (flags.summary === true && (summaryPath === undefined || summaryPath === '')) {
    throw new Error('--summary needs GITHUB_STEP_SUMMARY to be set. Run inside GitHub Actions, or use --summary-file <path>.');
  }

  if (summaryPath !== undefined && summaryPath !== '') {
    appendSummary(formatSummary(result), summaryPath);
    console.error(`Summary appended to ${summaryPath}`);
  }

  if (flags.annotations === true) {
    for (const annotation of formatAnnotations(result)) console.log(annotation);
    const notice = formatAnnotationNotice(result);
    if (notice !== undefined) console.error(notice);
  }

  const sarifPath = stringFlag(flags, 'sarif');
  if (sarifPath !== undefined) {
    writeFileSync(sarifPath, `${JSON.stringify(buildSarif(result, VERSION), null, 2)}\n`);
    console.error(`SARIF written to ${sarifPath}`);
  }

  return result.ok ? 0 : 1;
}

function runWorktreeCommand(positionals: string[], flags: ParsedArgs['flags']): number {
  const action = positionals[1];
  const cwd = process.cwd();

  if (action === 'add') {
    const dir = positionals[2];
    if (!dir) throw new Error('Usage: guard worktree add <dir> [--branch <name>] [--base <ref>]');
    const created = addWorktree({
      dir,
      branch: stringFlag(flags, 'branch'),
      base: stringFlag(flags, 'base'),
      cwd,
    });
    console.log(`Created worktree ${created.dir} on branch ${created.branch} (from ${created.base}).`);
    return 0;
  }

  if (action === 'list') {
    process.stdout.write(listWorktrees(cwd));
    return 0;
  }

  if (action === 'remove') {
    const dir = positionals[2];
    if (!dir) throw new Error('Usage: guard worktree remove <dir> [--force]');
    const removed = removeWorktree(dir, flags.force === true, cwd);
    console.log(`Removed worktree ${removed}.`);
    return 0;
  }

  throw new Error('Usage: guard worktree <add|list|remove> ...');
}

export function main(argv: string[]): number {
  const { positionals, flags } = parseArgs(argv);

  if (flags.version === true) {
    console.log(VERSION);
    return 0;
  }

  const command = positionals[0];

  if (flags.help === true || command === undefined || command === 'help') {
    process.stdout.write(USAGE);
    return 0;
  }

  try {
    if (command === 'check') return runCheckCommand(flags);
    if (command === 'worktree') return runWorktreeCommand(positionals, flags);
  } catch (error) {
    console.error(`error: ${(error as Error).message}`);
    return 2;
  }

  console.error(`error: unknown command "${command}"`);
  process.stderr.write(USAGE);
  return 2;
}

if (process.argv[1] !== undefined) {
  process.exitCode = main(process.argv.slice(2));
}
