import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface DenyPattern {
  /** Short label shown in the report. */
  name: string;
  /** JavaScript regular expression source, tested against added lines. */
  pattern: string;
  /** Optional message shown instead of the default one. */
  message?: string;
}

export interface GuardConfig {
  /** Base ref to diff against. When omitted the guard auto-detects one. */
  base?: string;
  /** Maximum number of changed files. 0 disables the rule. */
  maxChangedFiles: number;
  /** Maximum number of added + deleted lines. 0 disables the rule. */
  maxChangedLines: number;
  /** Paths or globs that an agent must not touch. */
  protectedPaths: string[];
  /** Fail when srcPaths change without any matching testPaths change. */
  requireTestsForSrcChanges: boolean;
  /** Paths or globs treated as source code. */
  srcPaths: string[];
  /** Paths or globs treated as tests. */
  testPaths: string[];
  /** Fail when a test file is deleted. */
  denyTestDeletion: boolean;
  /** Regular expressions tested against every added line. */
  denyPatterns: DenyPattern[];
  /** Paths that are ignored entirely (not counted, not scanned). */
  ignorePaths: string[];
}

export const DEFAULT_DENY_PATTERNS: DenyPattern[] = [
  {
    name: 'private-key',
    pattern: '-----BEGIN [A-Z ]*PRIVATE KEY-----',
    message: 'Private key material added',
  },
  {
    name: 'aws-access-key',
    pattern: '\\bAKIA[0-9A-Z]{16}\\b',
    message: 'AWS access key id added',
  },
  {
    name: 'github-token',
    pattern: '\\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\\b',
    message: 'GitHub token added',
  },
  {
    name: 'slack-token',
    pattern: '\\bxox[baprs]-[A-Za-z0-9-]{10,}',
    message: 'Slack token added',
  },
  {
    name: 'openai-key',
    pattern: '\\bsk-[A-Za-z0-9]{32,}',
    message: 'API key added',
  },
  {
    name: 'google-api-key',
    pattern: '\\bAIza[0-9A-Za-z_-]{35}',
    message: 'Google API key added',
  },
  {
    name: 'curl-pipe-shell',
    pattern: 'curl\\s+[^|\\n]*\\|\\s*(?:sudo\\s+)?(?:ba|z|k)?sh\\b',
    message: 'Piping a remote script straight into a shell',
  },
];

export const DEFAULT_CONFIG: GuardConfig = {
  maxChangedFiles: 50,
  maxChangedLines: 1000,
  protectedPaths: ['.env', '.env.*', '**/*.pem', '**/*.key'],
  requireTestsForSrcChanges: false,
  srcPaths: ['src/'],
  testPaths: ['test/', 'tests/', '__tests__/', '*.test.*', '*.spec.*', '*_test.*'],
  denyTestDeletion: true,
  denyPatterns: DEFAULT_DENY_PATTERNS,
  ignorePaths: [],
};

const KNOWN_KEYS = new Set([
  'base',
  'maxChangedFiles',
  'maxChangedLines',
  'protectedPaths',
  'requireTestsForSrcChanges',
  'srcPaths',
  'testPaths',
  'denyTestDeletion',
  'denyPatterns',
  'ignorePaths',
]);

function cloneDefaults(): GuardConfig {
  return {
    ...DEFAULT_CONFIG,
    protectedPaths: [...DEFAULT_CONFIG.protectedPaths],
    srcPaths: [...DEFAULT_CONFIG.srcPaths],
    testPaths: [...DEFAULT_CONFIG.testPaths],
    denyPatterns: DEFAULT_DENY_PATTERNS.map((entry) => ({ ...entry })),
    ignorePaths: [...DEFAULT_CONFIG.ignorePaths],
  };
}

function fail(message: string): never {
  throw new Error(message);
}

function readStringArray(value: unknown, key: string): string[] {
  if (value === undefined) fail(`"${key}" must be an array of strings.`);
  if (!Array.isArray(value)) fail(`"${key}" must be an array of strings.`);
  if (value.some((entry) => typeof entry !== 'string')) fail(`"${key}" must contain only strings.`);
  return value as string[];
}

function readNumber(value: unknown, key: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    fail(`"${key}" must be a non-negative number.`);
  }
  return value;
}

function readBoolean(value: unknown, key: string): boolean {
  if (typeof value !== 'boolean') fail(`"${key}" must be true or false.`);
  return value;
}

export function validateConfig(raw: unknown, source: string): GuardConfig {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(`${source} must contain a JSON object.`);
  }

  const input = raw as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!KNOWN_KEYS.has(key)) {
      fail(`Unknown option "${key}" in ${source}. Known options: ${[...KNOWN_KEYS].join(', ')}.`);
    }
  }

  const config = cloneDefaults();

  if (input.base !== undefined) {
    if (typeof input.base !== 'string' || input.base.trim() === '') fail('"base" must be a non-empty string.');
    config.base = input.base;
  }
  if (input.maxChangedFiles !== undefined) config.maxChangedFiles = readNumber(input.maxChangedFiles, 'maxChangedFiles');
  if (input.maxChangedLines !== undefined) config.maxChangedLines = readNumber(input.maxChangedLines, 'maxChangedLines');
  if (input.protectedPaths !== undefined) config.protectedPaths = readStringArray(input.protectedPaths, 'protectedPaths');
  if (input.srcPaths !== undefined) config.srcPaths = readStringArray(input.srcPaths, 'srcPaths');
  if (input.testPaths !== undefined) config.testPaths = readStringArray(input.testPaths, 'testPaths');
  if (input.ignorePaths !== undefined) config.ignorePaths = readStringArray(input.ignorePaths, 'ignorePaths');
  if (input.requireTestsForSrcChanges !== undefined) {
    config.requireTestsForSrcChanges = readBoolean(input.requireTestsForSrcChanges, 'requireTestsForSrcChanges');
  }
  if (input.denyTestDeletion !== undefined) {
    config.denyTestDeletion = readBoolean(input.denyTestDeletion, 'denyTestDeletion');
  }
  if (input.denyPatterns !== undefined) {
    if (!Array.isArray(input.denyPatterns)) fail('"denyPatterns" must be an array.');
    config.denyPatterns = input.denyPatterns.map((entry, index) => {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        fail(`"denyPatterns[${index}]" must be an object with "name" and "pattern".`);
      }
      const pattern = entry as Record<string, unknown>;
      if (typeof pattern.name !== 'string' || pattern.name.trim() === '') {
        fail(`"denyPatterns[${index}].name" must be a non-empty string.`);
      }
      if (typeof pattern.pattern !== 'string' || pattern.pattern === '') {
        fail(`"denyPatterns[${index}].pattern" must be a non-empty string.`);
      }
      try {
        new RegExp(pattern.pattern);
      } catch (error) {
        fail(`"denyPatterns[${index}].pattern" is not a valid regular expression: ${(error as Error).message}`);
      }
      if (pattern.message !== undefined && typeof pattern.message !== 'string') {
        fail(`"denyPatterns[${index}].message" must be a string.`);
      }
      const result: DenyPattern = { name: pattern.name, pattern: pattern.pattern };
      if (pattern.message !== undefined) result.message = pattern.message;
      return result;
    });
  }

  return config;
}

export function loadConfig(explicitPath?: string): GuardConfig {
  const path = explicitPath ? resolve(explicitPath) : resolve('guard.config.json');

  if (!existsSync(path)) {
    if (explicitPath) throw new Error(`Config file not found: ${explicitPath}`);
    return cloneDefaults();
  }

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Could not parse ${path}: ${(error as Error).message}`);
  }

  return validateConfig(raw, path);
}
