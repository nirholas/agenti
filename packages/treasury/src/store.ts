import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

/**
 * Where a ledger keeps its state. `transact` runs the whole read, decide and
 * write step as one unit, so two callers can never both spend the same budget.
 */
export interface StateStore<T> {
  read(): T
  /** `update` may mutate the state it receives. If it throws, nothing is saved. */
  transact<R>(update: (state: T) => R): R
}

export class LedgerCorruptError extends Error {
  constructor(path: string, cause: string) {
    super(`Ledger ${path} cannot be read (${cause}). Refusing to continue, because starting from zero would reset the limits. Restore the file or move it away yourself.`)
    this.name = 'LedgerCorruptError'
  }
}

/** Keeps state in this process only. Limits reset when the process ends. */
export class MemoryStore<T> implements StateStore<T> {
  constructor(private state: T) {}

  read(): T {
    return structuredClone(this.state)
  }

  transact<R>(update: (state: T) => R): R {
    const next = structuredClone(this.state)
    const result = update(next)
    this.state = next
    return result
  }
}

export interface FileStoreOptions<T> {
  path: string
  initial: () => T
  /** Validate parsed JSON. Throw to reject it. */
  parse: (raw: unknown) => T
  /** How long to wait for another process that holds the lock. Default 5 seconds. */
  lockTimeoutMs?: number
}

/**
 * JSON file store, safe for several processes on one machine: an exclusive
 * lock file guards each update, and the new state replaces the old one
 * atomically. A damaged file stops the caller instead of resetting to empty.
 */
export class FileStore<T> implements StateStore<T> {
  private readonly lockPath: string

  constructor(private readonly options: FileStoreOptions<T>) {
    this.lockPath = `${options.path}.lock`
    mkdirSync(dirname(options.path), { recursive: true })
    this.read()
  }

  read(): T {
    const { path, parse, initial } = this.options
    if (!existsSync(path)) return initial()
    try {
      return parse(JSON.parse(readFileSync(path, 'utf8')))
    } catch (err) {
      throw new LedgerCorruptError(path, err instanceof Error ? err.message : String(err))
    }
  }

  transact<R>(update: (state: T) => R): R {
    this.lock()
    try {
      const state = this.read()
      const result = update(state)
      this.write(state)
      return result
    } finally {
      rmSync(this.lockPath, { force: true })
    }
  }

  private write(state: T): void {
    const temp = `${this.options.path}.${randomUUID()}.tmp`
    const fd = openSync(temp, 'wx', 0o600)
    try {
      writeSync(fd, JSON.stringify(state))
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, this.options.path)
  }

  private lock(): void {
    const deadline = Date.now() + (this.options.lockTimeoutMs ?? 5000)
    for (;;) {
      try {
        writeFileSync(this.lockPath, String(process.pid), { flag: 'wx', mode: 0o600 })
        return
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      }
      // A lock is never stolen automatically: taking it from a live process could let two spends through.
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for ${this.lockPath}. If no agenti process is running, delete that file.`)
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
    }
  }
}
