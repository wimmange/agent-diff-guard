import { execFileSync } from 'node:child_process';
import type { ScannedLine } from './types.js';

export function git(args: string[], cwd: string, allowFailure = false): string {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    if (allowFailure) return '';
    const failure = error as { stderr?: Buffer | string; message?: string };
    const stderr = failure.stderr ? failure.stderr.toString().trim() : '';
    throw new Error(`git ${args.join(' ')} failed${stderr ? `: ${stderr}` : ''}`);
  }
}

export function isGitRepo(cwd: string): boolean {
  return git(['rev-parse', '--is-inside-work-tree'], cwd, true).trim() === 'true';
}

export function refExists(ref: string, cwd: string): boolean {
  return git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd, true).trim() !== '';
}

const BASE_CANDIDATES = ['origin/main', 'origin/master', 'main', 'master'];

export function resolveBase(explicit: string | undefined, cwd: string): string {
  if (explicit) {
    if (!refExists(explicit, cwd)) throw new Error(`Base ref "${explicit}" was not found in this repository.`);
    return explicit;
  }

  const envBase = process.env.GITHUB_BASE_REF;
  if (envBase) {
    const remote = `origin/${envBase}`;
    if (refExists(remote, cwd)) return remote;
    if (refExists(envBase, cwd)) return envBase;
  }

  for (const candidate of BASE_CANDIDATES) {
    if (refExists(candidate, cwd)) return candidate;
  }

  if (refExists('HEAD~1', cwd)) return 'HEAD~1';

  throw new Error('Could not determine a base ref. Pass --base <ref> (for example --base origin/main).');
}

export function mergeBase(ref: string, cwd: string): string {
  const base = git(['merge-base', ref, 'HEAD'], cwd, true).trim();
  if (base !== '') return base;
  const resolved = git(['rev-parse', ref], cwd, true).trim();
  return resolved !== '' ? resolved : ref;
}

export interface DiffStatusEntry {
  status: string;
  path: string;
  oldPath?: string;
}

export function diffNameStatus(ref: string, cwd: string): DiffStatusEntry[] {
  const raw = git(['diff', '--name-status', '-z', '--no-ext-diff', ref], cwd, true);
  const parts = raw.split('\0');
  const entries: DiffStatusEntry[] = [];

  for (let index = 0; index < parts.length; index += 1) {
    const token = parts[index];
    if (token === '') continue;
    const status = token[0] ?? '';
    if (status === 'R' || status === 'C') {
      const oldPath = parts[index + 1];
      const path = parts[index + 2];
      index += 2;
      if (path) entries.push({ status, path, ...(oldPath ? { oldPath } : {}) });
    } else {
      const path = parts[index + 1];
      index += 1;
      if (path) entries.push({ status, path });
    }
  }

  return entries;
}

export function diffNumstat(ref: string, cwd: string): Map<string, { added: number; deleted: number }> {
  const raw = git(['diff', '--numstat', '-z', '--no-ext-diff', ref], cwd, true);
  const parts = raw.split('\0');
  const stats = new Map<string, { added: number; deleted: number }>();
  const asNumber = (value: string | undefined): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  for (let index = 0; index < parts.length; index += 1) {
    const record = parts[index];
    if (!record) continue;
    const fields = record.split('\t');
    const added = asNumber(fields[0]);
    const deleted = asNumber(fields[1]);
    const path = fields[2];
    if (path === undefined || path === '') {
      const newPath = parts[index + 2];
      index += 2;
      if (newPath) stats.set(newPath, { added, deleted });
    } else {
      stats.set(path, { added, deleted });
    }
  }

  return stats;
}

export function untrackedFiles(cwd: string): string[] {
  const raw = git(['ls-files', '--others', '--exclude-standard', '-z'], cwd, true);
  return raw.split('\0').filter((entry) => entry !== '');
}

/** Every line added by the diff against `ref`, with its file and new line number. */
export function collectAddedLines(ref: string, cwd: string): ScannedLine[] {
  const raw = git(['diff', '-U0', '--no-color', '--no-ext-diff', ref], cwd, true);
  const lines: ScannedLine[] = [];
  let currentFile: string | undefined;
  let newLineNumber = 0;

  for (const line of raw.split('\n')) {
    if (line.startsWith('diff --git ')) {
      currentFile = undefined;
      continue;
    }
    if (line.startsWith('+++ ')) {
      const target = line.slice(4).trim();
      currentFile = target === '/dev/null' ? undefined : target.replace(/^b\//, '');
      continue;
    }
    if (line.startsWith('@@')) {
      const match = /\+(\d+)(?:,\d+)?/.exec(line);
      newLineNumber = match ? Number(match[1]) : 0;
      continue;
    }
    if (currentFile === undefined) continue;
    if (line.startsWith('+')) {
      lines.push({ file: currentFile, line: newLineNumber, text: line.slice(1) });
      newLineNumber += 1;
    } else if (line.startsWith('-')) {
      // Removed lines do not advance the new-file line counter.
    }
  }

  return lines;
}
