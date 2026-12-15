/** Error codes the CLI turns into {error, code} with exit 2. Anything else is unexpected (exit 1). */
export type ProfileErrorCode =
  | "INVALID_PROFILE_NAME"
  | "PROFILE_NOT_FOUND"
  | "PROFILE_EXISTS"
  | "TEMPLATE_MISSING"
  | "PROFILE_FILE_MISSING"
  | "PROFILE_INVALID"
  | "YAML_PARSE_ERROR"
  | "VALIDATION_FAILED"
  | "INVALID_PATH"
  | "INVALID_VALUE"
  | "PROFILE_LOCKED"
  | "LOCK_LOST";

export class ProfileError extends Error {
  constructor(
    readonly code: ProfileErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ProfileError";
  }
}
