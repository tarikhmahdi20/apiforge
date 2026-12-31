/** A failure the caller can act on. `status` becomes the HTTP status, `code` lets clients react to it. */
export class RunError extends Error {
  constructor(message: string, public status = 400, public code?: string, public details?: Record<string, unknown>) {
    super(message);
  }
}
