export class ActiveScans {
  private readonly running = new Map<string, Promise<unknown>>()

  run<T>(key: string, scan: () => Promise<T>): Promise<T> {
    const existing = this.running.get(key)
    if (existing) return existing as Promise<T>
    const result = scan().finally(() => this.running.delete(key))
    this.running.set(key, result)
    return result
  }
}
