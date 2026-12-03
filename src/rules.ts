import type { GuardConfig } from './config.js';
import { matchPath, matchesAny } from './paths.js';
import type { ChangedFile, ScannedLine, Violation } from './types.js';

export interface RuleInput {
  files: ChangedFile[];
  addedLines: number;
  deletedLines: number;
  scannedLines: ScannedLine[];
  config: GuardConfig;
}

export function isTestPath(filePath: string, config: GuardConfig): boolean {
  return matchesAny(filePath, config.testPaths);
}

export function isSourcePath(filePath: string, config: GuardConfig): boolean {
  return matchesAny(filePath, config.srcPaths);
}

export function checkRules(input: RuleInput): Violation[] {
  const { files, config, scannedLines } = input;
  const violations: Violation[] = [];

  if (config.maxChangedFiles > 0 && files.length > config.maxChangedFiles) {
    violations.push({
      rule: 'max-changed-files',
      message: `${files.length} changed files exceeds the limit of ${config.maxChangedFiles}.`,
    });
  }

  const changedLines = input.addedLines + input.deletedLines;
  if (config.maxChangedLines > 0 && changedLines > config.maxChangedLines) {
    violations.push({
      rule: 'max-changed-lines',
      message: `${changedLines} added/deleted lines exceeds the limit of ${config.maxChangedLines}.`,
    });
  }

  for (const file of files) {
    const pattern = config.protectedPaths.find((entry) => matchPath(file.path, entry));
    if (pattern) {
      violations.push({
        rule: 'protected-path',
        file: file.path,
        message: `Protected path modified: ${file.path} (matched "${pattern}").`,
      });
    }
  }

  if (config.denyTestDeletion) {
    for (const file of files) {
      if (file.status === 'D' && isTestPath(file.path, config)) {
        violations.push({
          rule: 'test-deletion',
          file: file.path,
          message: `Test file deleted: ${file.path}.`,
        });
      }
    }
  }

  if (config.requireTestsForSrcChanges) {
    const sources = files.filter((file) => file.status !== 'D' && isSourcePath(file.path, config));
    const tests = files.filter((file) => file.status !== 'D' && isTestPath(file.path, config));
    if (sources.length > 0 && tests.length === 0) {
      const list = sources.map((file) => file.path).join(', ');
      const [first] = sources;
      violations.push({
        rule: 'tests-missing',
        // Point at the first changed source file the message names.
        ...(first ? { file: first.path } : {}),
        message: `Source changed without any test change: ${list}.`,
      });
    }
  }

  if (config.denyPatterns.length > 0) {
    for (const line of scannedLines) {
      for (const pattern of config.denyPatterns) {
        let expression: RegExp;
        try {
          expression = new RegExp(pattern.pattern);
        } catch {
          continue;
        }
        if (expression.test(line.text)) {
          violations.push({
            rule: 'deny-pattern',
            file: line.file,
            line: line.line,
            message: `${pattern.message ?? `Blocked pattern "${pattern.name}"`} at ${line.file}:${line.line}.`,
          });
          break;
        }
      }
    }
  }

  return violations;
}
