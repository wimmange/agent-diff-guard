export interface ChangedFile {
  /** Path relative to the repository root. */
  path: string;
  /** Single letter Git status: A, M, D, R, C, T. */
  status: string;
  /** Previous path for renames and copies. */
  oldPath?: string;
  added: number;
  deleted: number;
}

export interface ScannedLine {
  file: string;
  line: number;
  text: string;
}

export type RuleId =
  | 'max-changed-files'
  | 'max-changed-lines'
  | 'protected-path'
  | 'test-deletion'
  | 'tests-missing'
  | 'deny-pattern';

export interface Violation {
  rule: RuleId;
  message: string;
  file?: string;
  line?: number;
}
