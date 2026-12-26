/** Errors the caller (a person, a browser or an LLM) can act on. Everything else is a bug and becomes a generic 500. */
export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
