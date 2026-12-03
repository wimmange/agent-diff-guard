import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildSarif, RULES } from '../src/sarif.js';
import type { CheckResult } from '../src/check.js';
import type { ChangedFile, Violation } from '../src/types.js';

function resultWith(violations: Violation[], files: ChangedFile[] = []): CheckResult {
  return {
    ok: violations.length === 0,
    base: 'main',
    mergeBase: 'abcdef1234567890',
    includeUntracked: true,
    files,
    addedLines: 3,
    deletedLines: 1,
    scannedLines: 3,
    violations,
  };
}

test('the log is a SARIF 2.1.0 report with a descriptor for every rule', () => {
  const log = buildSarif(resultWith([]), '0.1.0');

  assert.equal(log.version, '2.1.0');
  assert.ok(log.$schema.includes('sarif'));
  const [run] = log.runs;
  assert.ok(run);
  assert.equal(run.tool.driver.name, 'agent-diff-guard');
  assert.equal(run.tool.driver.version, '0.1.0');
  assert.ok(run.tool.driver.informationUri.startsWith('https://'));
  assert.deepEqual(
    run.tool.driver.rules.map((rule) => rule.id),
    ['max-changed-files', 'max-changed-lines', 'protected-path', 'test-deletion', 'tests-missing', 'deny-pattern'],
  );
  assert.equal(new Set(run.tool.driver.rules.map((rule) => rule.id)).size, RULES.length);
  assert.equal(run.results.length, 0);
});

test('a line violation becomes a located result with a stable fingerprint', () => {
  const log = buildSarif(
    resultWith([{ rule: 'deny-pattern', file: 'src/app.ts', line: 4, message: 'AWS access key id added at src/app.ts:4.' }], [
      { path: 'src/app.ts', status: 'M', added: 2, deleted: 1 },
    ]),
    '0.1.0',
  );

  const [result] = log.runs[0]?.results ?? [];
  assert.ok(result);
  assert.equal(result.ruleId, 'deny-pattern');
  assert.equal(result.ruleIndex, 5);
  assert.equal(result.level, 'error');
  assert.equal(result.message.text, 'AWS access key id added at src/app.ts:4.');
  assert.equal(result.locations[0]?.physicalLocation.artifactLocation.uri, 'src/app.ts');
  assert.equal(result.locations[0]?.physicalLocation.artifactLocation.uriBaseId, '%SRCROOT%');
  assert.deepEqual(result.locations[0]?.physicalLocation.region, { startLine: 4, endLine: 4 });

  const again = buildSarif(
    resultWith([{ rule: 'deny-pattern', file: 'src/app.ts', line: 4, message: 'different wording' }], [
      { path: 'src/app.ts', status: 'M', added: 2, deleted: 1 },
    ]),
    '0.2.0',
  );
  assert.deepEqual(result.partialFingerprints, again.runs[0]?.results[0]?.partialFingerprints);
});

test('file-level violations point at line 1, except deleted files', () => {
  const log = buildSarif(
    resultWith(
      [
        { rule: 'protected-path', file: '.env', message: 'Protected path modified: .env (matched ".env").' },
        { rule: 'test-deletion', file: 'test/app.test.ts', message: 'Test file deleted: test/app.test.ts.' },
      ],
      [
        { path: '.env', status: 'A', added: 1, deleted: 0 },
        { path: 'test/app.test.ts', status: 'D', added: 0, deleted: 1 },
      ],
    ),
    '0.1.0',
  );

  const [added, deleted] = log.runs[0]?.results ?? [];
  assert.deepEqual(added?.locations[0]?.physicalLocation.region, { startLine: 1, endLine: 1 });
  assert.equal(deleted?.locations[0]?.physicalLocation.artifactLocation.uri, 'test/app.test.ts');
  assert.equal(deleted?.locations[0]?.physicalLocation.region, undefined);
});

test('tests-missing points at the source file it names, not the first changed file', () => {
  const log = buildSarif(
    resultWith(
      [
        {
          rule: 'tests-missing',
          file: 'src/app.ts',
          message: 'Source changed without any test change: src/app.ts.',
        },
      ],
      [
        { path: 'README.md', status: 'M', added: 1, deleted: 0 },
        { path: 'src/app.ts', status: 'M', added: 2, deleted: 1 },
      ],
    ),
    '0.1.0',
  );

  const [result] = log.runs[0]?.results ?? [];
  assert.equal(result?.locations[0]?.physicalLocation.artifactLocation.uri, 'src/app.ts');
  assert.deepEqual(result?.locations[0]?.physicalLocation.region, { startLine: 1, endLine: 1 });
});

test('violations without a path are anchored so code scanning keeps them', () => {
  const log = buildSarif(
    resultWith([{ rule: 'max-changed-files', message: '41 changed files exceeds the limit of 40.' }], [
      { path: 'deleted.ts', status: 'D', added: 0, deleted: 4 },
      { path: 'src/app.ts', status: 'M', added: 2, deleted: 1 },
    ]),
    '0.1.0',
  );

  const [result] = log.runs[0]?.results ?? [];
  assert.equal(result?.locations[0]?.physicalLocation.artifactLocation.uri, 'src/app.ts');
  assert.deepEqual(result?.locations[0]?.physicalLocation.region, { startLine: 1, endLine: 1 });
});

test('every result carries a location with a uri, as the uploader requires', () => {
  const log = buildSarif(
    resultWith(
      [
        { rule: 'max-changed-files', message: '41 changed files exceeds the limit of 40.' },
        { rule: 'max-changed-lines', message: '1400 added/deleted lines exceeds the limit of 1200.' },
        { rule: 'tests-missing', message: 'Source changed without any test change: src/a.ts, src/b.ts.' },
        { rule: 'protected-path', file: 'package-lock.json', message: 'Protected path modified: package-lock.json.' },
      ],
      [{ path: 'src/a.ts', status: 'M', added: 900, deleted: 500 }],
    ),
    '0.1.0',
  );

  const results = log.runs[0]?.results ?? [];
  assert.equal(results.length, 4);
  for (const result of results) {
    assert.ok(result.locations.length >= 1, `no location for ${result.ruleId}`);
    assert.ok(result.locations[0]?.physicalLocation.artifactLocation.uri, `no uri for ${result.ruleId}`);
    assert.ok(result.partialFingerprints['agentDiffGuard/v1']);
  }

  const fingerprints = results.map((result) => result.partialFingerprints['agentDiffGuard/v1']);
  assert.equal(new Set(fingerprints).size, 4);
});
