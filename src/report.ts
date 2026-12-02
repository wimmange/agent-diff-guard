import type { CheckResult } from './check.js';

export function formatReport(result: CheckResult, version: string): string {
  const lines: string[] = [];
  lines.push(`agent-diff-guard v${version}`);
  lines.push(`base: ${result.base} (merge-base ${result.mergeBase.slice(0, 8)})`);

  const fileWord = result.files.length === 1 ? 'file' : 'files';
  lines.push(`scope: ${result.files.length} changed ${fileWord} (+${result.addedLines} / -${result.deletedLines})`);
  for (const file of result.files) {
    const renamed = file.oldPath ? ` (from ${file.oldPath})` : '';
    lines.push(`  ${file.status} ${file.path}${renamed} +${file.added} / -${file.deleted}`);
  }
  lines.push('');

  if (result.violations.length === 0) {
    lines.push('PASS - no violations');
    return lines.join('\n');
  }

  for (const violation of result.violations) {
    lines.push(`FAIL [${violation.rule}] ${violation.message}`);
  }
  lines.push('');
  const count = result.violations.length;
  lines.push(`${count} violation${count === 1 ? '' : 's'} found`);
  return lines.join('\n');
}
