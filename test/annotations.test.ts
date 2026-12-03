import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MAX_ANNOTATIONS, formatAnnotationNotice, formatAnnotations } from '../src/annotations.js';
import type { CheckResult } from '../src/check.js';
import type { ChangedFile, Violation } from '../src/types.js';

function resultWith(violations: Violation[], files: ChangedFile[] = []): CheckResult {
  return {
    ok: violations.length === 0,
    base: 'main',
    mergeBase: 'abcdef1234567890',
    includeUntracked: true,
    files,
    addedLines: 1,
    deletedLines: 0,
    scannedLines: 1,
    violations,
  };
}

test('a violation with a line becomes an inline annotation', () => {
  const [annotation] = formatAnnotations(
    resultWith([{ rule: 'deny-pattern', file: 'src/app.ts', line: 4, message: 'AWS access key id added at src/app.ts:4.' }]),
  );

  assert.equal(
    annotation,
    '::error file=src/app.ts,line=4,endLine=4,title=deny-pattern::AWS access key id added at src/app.ts:4.',
  );
});

test('a file-level violation points at the first line unless the file was deleted', () => {
  const [added] = formatAnnotations(
    resultWith([{ rule: 'protected-path', file: '.env', message: 'Protected path modified: .env.' }], [
      { path: '.env', status: 'A', added: 1, deleted: 0 },
    ]),
  );
  assert.equal(added, '::error file=.env,line=1,endLine=1,title=protected-path::Protected path modified: .env.');

  const [deleted] = formatAnnotations(
    resultWith([{ rule: 'test-deletion', file: 'test/app.test.ts', message: 'Test file deleted.' }], [
      { path: 'test/app.test.ts', status: 'D', added: 0, deleted: 1 },
    ]),
  );
  assert.equal(deleted, '::error file=test/app.test.ts,title=test-deletion::Test file deleted.');
});

test('a violation without a file stays check-level', () => {
  const [annotation] = formatAnnotations(
    resultWith([{ rule: 'max-changed-files', message: '41 changed files exceeds the limit of 40.' }]),
  );

  assert.equal(annotation, '::error title=max-changed-files::41 changed files exceeds the limit of 40.');
});

test('tests-missing annotates the source file it names', () => {
  const [annotation] = formatAnnotations(
    resultWith(
      [{ rule: 'tests-missing', file: 'src/app.ts', message: 'Source changed without any test change: src/app.ts.' }],
      [{ path: 'src/app.ts', status: 'M', added: 2, deleted: 1 }],
    ),
  );

  assert.equal(
    annotation,
    '::error file=src/app.ts,line=1,endLine=1,title=tests-missing::Source changed without any test change: src/app.ts.',
  );
});

test('properties and messages are escaped for the workflow command syntax', () => {
  const [annotation] = formatAnnotations(
    resultWith([
      {
        rule: 'deny-pattern',
        file: 'src/a,b:c.ts',
        line: 2,
        message: '100% leaked\rover\ntwo lines',
      },
    ]),
  );

  assert.equal(
    annotation,
    '::error file=src/a%2Cb%3Ac.ts,line=2,endLine=2,title=deny-pattern::100%25 leaked%0Dover%0Atwo lines',
  );
});

test('annotations stop at the GitHub limit and the remainder is reported', () => {
  const violations: Violation[] = Array.from({ length: MAX_ANNOTATIONS + 3 }, (_, index) => ({
    rule: 'protected-path',
    file: `secret-${index}.txt`,
    message: 'Protected path modified.',
  }));

  const annotations = formatAnnotations(resultWith(violations));
  assert.equal(annotations.length, MAX_ANNOTATIONS);

  const notice = formatAnnotationNotice(resultWith(violations));
  assert.ok(notice);
  assert.match(notice, /3 more violations not annotated/);
  assert.match(notice, new RegExp(`limits annotations to ${MAX_ANNOTATIONS}`));

  assert.equal(formatAnnotationNotice(resultWith(violations.slice(0, 2))), undefined);
});
