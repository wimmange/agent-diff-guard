import { basename, resolve } from 'node:path';
import { git, refExists } from './git.js';

export function defaultBranchName(dir: string): string {
  const slug = basename(resolve(dir))
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `agent/${slug === '' ? 'task' : slug}`;
}

export interface AddWorktreeOptions {
  dir: string;
  branch?: string;
  base?: string;
  cwd: string;
}

export function addWorktree(options: AddWorktreeOptions): { dir: string; branch: string; base: string } {
  const dir = resolve(options.cwd, options.dir);
  const branch = options.branch ?? defaultBranchName(options.dir);
  const base = options.base ?? 'HEAD';

  if (refExists(`refs/heads/${branch}`, options.cwd)) {
    throw new Error(`Branch "${branch}" already exists. Pass --branch with a different name.`);
  }

  git(['worktree', 'add', '-b', branch, dir, base], options.cwd);
  return { dir, branch, base };
}

export function listWorktrees(cwd: string): string {
  return git(['worktree', 'list'], cwd);
}

export function removeWorktree(dir: string, force: boolean, cwd: string): string {
  const args = ['worktree', 'remove'];
  if (force) args.push('--force');
  args.push(resolve(cwd, dir));
  git(args, cwd);
  return resolve(cwd, dir);
}
