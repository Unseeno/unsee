/** An expected failure that is safe to show to the caller. */
export class AppError extends Error {
  readonly code: string
  readonly status: 400 | 401 | 402 | 403 | 404 | 409 | 410 | 413 | 429 | 502 | 503

  constructor(status: AppError['status'], code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}
