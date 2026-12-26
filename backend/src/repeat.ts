/** Runs a task again and again, waiting `intervalMs` between runs. Failures are logged and retried. */
export function repeat(name: string, intervalMs: number, task: () => Promise<void>): void {
  const run = async () => {
    try {
      await task()
    } catch (error) {
      // Error messages from RPC calls can contain order details, so only the type is logged.
      console.error(`${name} failed: ${error instanceof Error ? error.name : 'unknown error'}`)
    }
    setTimeout(run, intervalMs)
  }
  void run()
}
