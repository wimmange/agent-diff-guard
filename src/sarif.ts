import { createHash } from 'node:crypto';
import type { CheckResult } from './check.js';
import type { RuleId, Violation } from './types.js';

const SCHEMA_URI = 'https://json.schemastore.org/sarif-2.1.0.json';
const INFORMATION_URI = 'https://github.com/wimmange/agent-diff-guard';
const HELP_URI = `${INFORMATION_URI}#rules`;
const FINGERPRINT_KEY = 'agentDiffGuard/v1';

export interface SarifRule {
  id: RuleId;
  name: string;
  shortDescription: { text: string };
  helpUri: string;
  defaultConfiguration: { level: 'error' };
}

export interface SarifResult {
  ruleId: RuleId;
  ruleIndex: number;
  level: 'error';
  message: { text: string };
  locations: Array<{
    physicalLocation: {
      artifactLocation: { uri: string; uriBaseId: string };
      region?: { startLine: number; endLine: number };
    };
  }>;
  partialFingerprints: Record<string, string>;
}

export interface SarifLog {
  $schema: string;
  version: '2.1.0';
  runs: Array<{
    tool: {
      driver: {
        name: string;
        informationUri: string;
        version: string;
        rules: SarifRule[];
      };
    };
    columnKind: 'utf16CodeUnits';
    results: SarifResult[];
  }>;
}

/** One descriptor per rule, in a fixed order so `ruleIndex` stays stable. */
const BASE_RULES: Array<Pick<SarifRule, 'id' | 'name' | 'shortDescription'>> = [
  { id: 'max-changed-files', name: 'MaxChangedFiles', shortDescription: { text: 'Too many changed files' } },
  { id: 'max-changed-lines', name: 'MaxChangedLines', shortDescription: { text: 'Too many added and deleted lines' } },
  { id: 'protected-path', name: 'ProtectedPath', shortDescription: { text: 'Protected path modified' } },
  { id: 'test-deletion', name: 'TestDeletion', shortDescription: { text: 'Test file deleted' } },
  { id: 'tests-missing', name: 'TestsMissing', shortDescription: { text: 'Source changed without a test change' } },
  { id: 'deny-pattern', name: 'DenyPattern', shortDescription: { text: 'Blocked pattern in an added line' } },
];

export const RULES: SarifRule[] = BASE_RULES.map((rule) => ({
  ...rule,
  helpUri: HELP_URI,
  defaultConfiguration: { level: 'error' as const },
}));

function fingerprint(rule: RuleId, file: string, line: number | undefined): string {
  return createHash('sha256').update(`${rule}|${file}|${line ?? ''}`).digest('hex').slice(0, 16);
}

/**
 * Code scanning rejects results without a location, so a violation that carries no
 * path (the two size limits) is anchored to the first changed file that still exists
 * after the change. `tests-missing` names its source files, so it carries its own.
 */
function anchorFile(violation: Violation, result: CheckResult): string | undefined {
  if (violation.file !== undefined) return violation.file;
  return (result.files.find((file) => file.status !== 'D') ?? result.files[0])?.path;
}

function toResult(violation: Violation, result: CheckResult, ruleIndex: number): SarifResult | undefined {
  const file = anchorFile(violation, result);
  if (file === undefined) return undefined;

  const status = result.files.find((entry) => entry.path === file)?.status;
  // Deleted files have no line on the new side, so they stay file-level.
  const line = violation.line ?? (status === 'D' ? undefined : 1);

  const physicalLocation =
    line === undefined
      ? { artifactLocation: { uri: file, uriBaseId: '%SRCROOT%' } }
      : { artifactLocation: { uri: file, uriBaseId: '%SRCROOT%' }, region: { startLine: line, endLine: line } };

  return {
    ruleId: violation.rule,
    ruleIndex,
    level: 'error',
    message: { text: violation.message },
    locations: [{ physicalLocation }],
    partialFingerprints: { [FINGERPRINT_KEY]: fingerprint(violation.rule, file, line) },
  };
}

/** A SARIF 2.1.0 log that `github/codeql-action/upload-sarif` accepts as-is. */
export function buildSarif(result: CheckResult, version: string): SarifLog {
  const results: SarifResult[] = [];

  for (const violation of result.violations) {
    const ruleIndex = RULES.findIndex((rule) => rule.id === violation.rule);
    const entry = toResult(violation, result, ruleIndex === -1 ? 0 : ruleIndex);
    if (entry !== undefined) results.push(entry);
  }

  return {
    $schema: SCHEMA_URI,
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'agent-diff-guard',
            informationUri: INFORMATION_URI,
            version,
            rules: RULES,
          },
        },
        columnKind: 'utf16CodeUnits',
        results,
      },
    ],
  };
}
