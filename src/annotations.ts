import type { CheckResult } from './check.js';
import type { Violation } from './types.js';

/**
 * GitHub accepts at most 10 workflow-command annotations per step, so the rest are
 * summarised instead of silently dropped.
 */
export const MAX_ANNOTATIONS = 10;

function escapeData(value: string): string {
  return value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function escapeProperty(value: string): string {
  return escapeData(value).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

function withLine(file: string, line: number | undefined, title: string, message: string): string {
  const properties = [`file=${escapeProperty(file)}`];
  if (line !== undefined) properties.push(`line=${line}`, `endLine=${line}`);
  properties.push(`title=${escapeProperty(title)}`);
  return `::error ${properties.join(',')}::${escapeData(message)}`;
}

function toAnnotation(violation: Violation, statuses: Map<string, string>): string {
  const title = escapeProperty(violation.rule);

  if (violation.file === undefined) {
    return `::error title=${title}::${escapeData(violation.message)}`;
  }

  // Deleted files have no lines on the new side, so they stay file-level.
  const status = statuses.get(violation.file);
  const line = violation.line ?? (status === 'D' ? undefined : 1);
  return withLine(violation.file, line, violation.rule, violation.message);
}

/** Workflow commands (`::error file=...`) that GitHub renders on the pull request diff. */
export function formatAnnotations(result: CheckResult): string[] {
  const statuses = new Map(result.files.map((file) => [file.path, file.status]));
  return result.violations
    .slice(0, MAX_ANNOTATIONS)
    .map((violation) => toAnnotation(violation, statuses));
}

/** Plain-text note when violations were left unannotated. */
export function formatAnnotationNotice(result: CheckResult): string | undefined {
  const hidden = result.violations.length - MAX_ANNOTATIONS;
  if (hidden <= 0) return undefined;
  const plural = hidden === 1 ? '' : 's';
  return `${hidden} more violation${plural} not annotated (GitHub limits annotations to ${MAX_ANNOTATIONS} per step). See the job summary for the full list.`;
}
