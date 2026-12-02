import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { GuardConfig } from './config.js';
import {
  collectAddedLines,
  diffNameStatus,
  diffNumstat,
  isGitRepo,
  mergeBase,
  resolveBase,
  untrackedFiles,
} from './git.js';
import { matchesAny } from './paths.js';
import { checkRules } from './rules.js';
import type { ChangedFile, ScannedLine, Violation } from './types.js';

export interface CheckResult {
  ok: boolean;
  base: string;
  mergeBase: string;
  includeUntracked: boolean;
  files: ChangedFile[];
  addedLines: number;
  deletedLines: number;
  scannedLines: number;
  violations: Violation[];
}

export interface CheckOptions {
  cwd?: string;
  base?: string;
  config: GuardConfig;
  includeUntracked?: boolean;
}

const MAX_SCAN_BYTES = 1024 * 1024;

function readTextFile(path: string): string | null {
  try {
    if (!statSync(path).isFile()) return null;
    if (statSync(path).size > MAX_SCAN_BYTES) return null;
    const buffer = readFileSync(path);
    if (buffer.includes(0)) return null;
    return buffer.toString('utf8');
  } catch {
    return null;
  }
}

function untrackedLines(cwd: string): ScannedLine[] {
  const lines: ScannedLine[] = [];
  for (const path of untrackedFiles(cwd)) {
    const text = readTextFile(join(cwd, path));
    if (text === null) continue;
    text.split('\n').forEach((line, index) => {
      lines.push({ file: path, line: index + 1, text: line });
    });
  }
  return lines;
}

export function runCheck(options: CheckOptions): CheckResult {
  const cwd = options.cwd ?? process.cwd();
  const { config } = options;
  const includeUntracked = options.includeUntracked ?? true;

  if (!isGitRepo(cwd)) {
    throw new Error('Not a git repository. Run the guard from inside a checkout.');
  }

  const base = resolveBase(options.base ?? config.base, cwd);
  const baseCommit = mergeBase(base, cwd);
  const isIgnored = (path: string): boolean => matchesAny(path, config.ignorePaths);

  const numstat = diffNumstat(baseCommit, cwd);
  const files: ChangedFile[] = [];
  for (const entry of diffNameStatus(baseCommit, cwd)) {
    if (isIgnored(entry.path)) continue;
    const stat = numstat.get(entry.path);
    files.push({
      path: entry.path,
      status: entry.status,
      added: stat?.added ?? 0,
      deleted: stat?.deleted ?? 0,
      ...(entry.oldPath ? { oldPath: entry.oldPath } : {}),
    });
  }

  if (includeUntracked) {
    for (const path of untrackedFiles(cwd)) {
      if (isIgnored(path)) continue;
      if (files.some((file) => file.path === path)) continue;
      const text = readTextFile(join(cwd, path));
      files.push({ path, status: 'A', added: text === null ? 0 : text.split('\n').length - 1, deleted: 0 });
    }
  }

  const addedLines = files.reduce((total, file) => total + file.added, 0);
  const deletedLines = files.reduce((total, file) => total + file.deleted, 0);

  const scannedLines = [
    ...collectAddedLines(baseCommit, cwd),
    ...(includeUntracked ? untrackedLines(cwd) : []),
  ].filter((line) => !isIgnored(line.file));

  const violations = checkRules({ files, addedLines, deletedLines, scannedLines, config });

  return {
    ok: violations.length === 0,
    base,
    mergeBase: baseCommit,
    includeUntracked,
    files,
    addedLines,
    deletedLines,
    scannedLines: scannedLines.length,
    violations,
  };
}
