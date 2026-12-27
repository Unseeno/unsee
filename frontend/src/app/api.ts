export class ApiError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

export type ApiClient = ReturnType<typeof createApiClient>

/** `ready` runs before every request that changes something on the server. Reading gives up after `patience`, in milliseconds. */
export function createApiClient(baseUrl: string, ready: () => Promise<void> = async () => {}, patience = 15_000) {
  async function request<T>(method: string, path: string, body?: unknown, bearer?: string): Promise<T> {
    let response: Response
    let answer: unknown
    try {
      response = await fetch(baseUrl + path, {
        method,
        // A change may have been made although its answer is late, so only reading is cut short.
        ...(method === 'GET' && { signal: AbortSignal.timeout(patience) }),
        headers: {
          ...(body !== undefined && { 'content-type': 'application/json' }),
          ...(bearer && { authorization: `Bearer ${bearer}` }),
        },
        ...(body !== undefined && { body: JSON.stringify(body, bigintsAsText) }),
      })
      answer = await response.json()
    } catch {
      throw new ApiError('OFFLINE', 'Our server doesn’t answer. Try again in a minute.')
    }
    if (response.ok) return answer as T
    const { code, message } = (answer as { error: { code: string; message: string } }).error
    throw new ApiError(code, message)
  }

  return {
    baseUrl,
    get: <T>(path: string, bearer?: string) => request<T>('GET', path, undefined, bearer),
    post: async <T>(path: string, body: unknown, bearer?: string) => {
      await ready()
      return request<T>('POST', path, body, bearer)
    },
    delete: <T>(path: string) => request<T>('DELETE', path),
  }
}

function bigintsAsText(_: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value
}
