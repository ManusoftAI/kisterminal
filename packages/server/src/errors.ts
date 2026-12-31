/** Every error the browser may see. The client translates the code, the message is the English fallback. */
const ERRORS = {
  too_many_sessions: [409, "Too many open sessions: detach or end one first"],
  bad_session: [400, "Unknown session or invalid session name"],
  bad_path: [400, "Invalid path: only files inside the exchange folder are allowed"],
  bad_name: [400, "Invalid file name"],
  symlink: [400, "Symlinks are blocked"],
  not_a_folder: [400, "A part of the path is not a folder"],
  is_a_folder: [400, "That is a folder"],
  not_a_file: [400, "Not a regular file"],
  not_found: [404, "Not found"],
  forbidden: [403, "Permission denied"],
  too_large: [413, "File is too large"],
  aborted: [499, "Upload aborted"],
  failed: [500, "The command on the host failed"],
} as const;

export type ErrorCode = keyof typeof ERRORS;

export class TermError extends Error {
  readonly status: number;
  constructor(readonly code: ErrorCode, detail?: string) {
    super(detail || ERRORS[code][1]);
    this.status = ERRORS[code][0];
  }
}

export const isErrorCode = (s: string): s is ErrorCode => Object.hasOwn(ERRORS, s);
