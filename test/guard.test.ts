import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { runCheck } from '../src/check.js';
import { DEFAULT_CONFIG, loadConfig, type GuardConfig } from '../src/config.js';
import { matchPath } from '../src/paths.js';

function config(overrides: Partial<GuardConfig> = {}): GuardConfig {
  return { ...DEFAULT_CONFIG, ...overrides };
}

function createRepo(): { dir: string; git: (...args: string[]) => string } {
  const dir = mkdtempSync(join(tmpdir(), 'diff-guard-'));
  const git = (...args: string[]): string =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'guard@example.test');
  git('config', 'user.name', 'Guard Test');
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'test'), { recursive: true });
  writeFileSync(join(dir, 'src', 'app.ts'), 'export const value = 1;\n');
  writeFileSync(join(dir, 'test', 'app.test.ts'), 'test("value", () => {});\n');
  writeFileSync(join(dir, 'README.md'), '# fixture\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  git('checkout', '-q', '-b', 'feature');

  return { dir, git };
}

function commit(git: (...args: string[]) => string, message: string): void {
  git('add', '-A');
  git('commit', '-q', '-m', message);
}

test('matchPath handles directories, basenames and globs', () => {
  assert.equal(matchPath('src/index.ts', 'src/'), true);
  assert.equal(matchPath('src/index.ts', 'src'), true);
  assert.equal(matchPath('src/index.ts', 'test/'), false);
  assert.equal(matchPath('config/.env', '.env'), true);
  assert.equal(matchPath('.env.local', '.env.*'), true);
  assert.equal(matchPath('certs/server.pem', '**/*.pem'), true);
  assert.equal(matchPath('test/app.test.ts', '*.test.*'), true);
  assert.equal(matchPath('src/app.ts', '*.test.*'), false);
});

test('loadConfig rejects unknown options and missing explicit files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'diff-guard-config-'));
  try {
    writeFileSync(join(dir, 'guard.config.json'), JSON.stringify({ maxChangeFiles: 3 }));
    assert.throws(() => loadConfig(join(dir, 'guard.config.json')), /Unknown option "maxChangeFiles"/);
    assert.throws(() => loadConfig(join(dir, 'missing.json')), /Config file not found/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a source change with a test change passes', () => {
  const { dir, git } = createRepo();
  try {
    writeFileSync(join(dir, 'src', 'app.ts'), 'export const value = 2;\n');
    writeFileSync(join(dir, 'test', 'app.test.ts'), 'test("value", () => { expect(2).toBe(2); });\n');
    commit(git, 'feat: value 2');

    const result = runCheck({
      cwd: dir,
      base: 'main',
      config: config({ requireTestsForSrcChanges: true }),
    });

    assert.equal(result.ok, true);
    assert.deepEqual(result.violations, []);
    assert.equal(result.files.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('source changes without tests are reported', () => {
  const { dir, git } = createRepo();
  try {
    writeFileSync(join(dir, 'src', 'app.ts'), 'export const value = 3;\n');
    commit(git, 'refactor: value 3');

    const result = runCheck({
      cwd: dir,
      base: 'main',
      config: config({ requireTestsForSrcChanges: true }),
    });

    assert.equal(result.ok, false);
    assert.deepEqual(result.violations.map((violation) => violation.rule), ['tests-missing']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('protected paths are reported even with tests present', () => {
  const { dir, git } = createRepo();
  try {
    writeFileSync(join(dir, '.env'), 'TOKEN=1\n');
    writeFileSync(join(dir, 'test', 'app.test.ts'), 'test("env", () => {});\n');
    commit(git, 'chore: env');

    const result = runCheck({ cwd: dir, base: 'main', config: config() });

    assert.equal(result.ok, false);
    assert.ok(result.violations.some((violation) => violation.rule === 'protected-path' && violation.file === '.env'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('deleted test files are reported', () => {
  const { dir, git } = createRepo();
  try {
    git('rm', '-q', 'test/app.test.ts');
    commit(git, 'test: drop coverage');

    const result = runCheck({ cwd: dir, base: 'main', config: config() });

    assert.equal(result.ok, false);
    assert.deepEqual(result.violations.map((violation) => violation.rule), ['test-deletion']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('denied patterns in added lines are reported', () => {
  // Assembled at runtime so the guard's own secret scan does not flag this fixture.
  const fakeKey = ['AK', 'IA', 'IOSFODNN7EXAMPLE'].join('');
  const { dir, git } = createRepo();
  try {
    writeFileSync(join(dir, 'src', 'app.ts'), `export const key = "${fakeKey}";\n`);
    writeFileSync(join(dir, 'test', 'app.test.ts'), 'test("key", () => {});\n');
    commit(git, 'feat: credentials');

    const result = runCheck({ cwd: dir, base: 'main', config: config() });

    assert.equal(result.ok, false);
    const hit = result.violations.find((violation) => violation.rule === 'deny-pattern');
    assert.ok(hit);
    assert.equal(hit.file, 'src/app.ts');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the changed-file limit is enforced', () => {
  const { dir, git } = createRepo();
  try {
    writeFileSync(join(dir, 'src', 'app.ts'), 'export const value = 4;\n');
    writeFileSync(join(dir, 'test/app.test.ts'), 'test("value", () => { expect(4).toBe(4); });\n');
    commit(git, 'feat: value 4');

    const result = runCheck({ cwd: dir, base: 'main', config: config({ maxChangedFiles: 1 }) });

    assert.equal(result.ok, false);
    assert.ok(result.violations.some((violation) => violation.rule === 'max-changed-files'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
