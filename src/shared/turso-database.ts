import type { Client, InValue } from '@libsql/client'

function args(parameters: unknown[] = []): InValue[] {
  return parameters.map((value) => {
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'bigint' ||
      value instanceof Uint8Array
    ) return value
    if (typeof value === 'boolean') return value ? 1 : 0
    throw new TypeError(`Parâmetro SQL inválido: ${typeof value}`)
  })
}

export interface AsyncRunResult {
  changes: number
  lastInsertRowid: bigint | undefined
}

export interface AsyncStatement {
  run(parameters?: unknown[]): Promise<AsyncRunResult>
  get(parameters?: unknown[]): Promise<unknown>
  all(parameters?: unknown[]): Promise<unknown[]>
}

export interface AsyncDatabase {
  prepare(sql: string): Promise<AsyncStatement>
  batch(statements: { sql: string; parameters?: unknown[] }[]): Promise<AsyncRunResult[]>
  queryBatch(statements: { sql: string; parameters?: unknown[] }[]): Promise<unknown[][]>
  close(): void
}

class TursoStatement implements AsyncStatement {
  constructor(
    private readonly client: Client,
    private readonly sql: string
  ) {}

  async run(parameters: unknown[] = []): Promise<AsyncRunResult> {
    const result = await this.client.execute({ sql: this.sql, args: args(parameters) })
    return { changes: result.rowsAffected, lastInsertRowid: result.lastInsertRowid }
  }

  async get(parameters: unknown[] = []): Promise<unknown> {
    const result = await this.client.execute({ sql: this.sql, args: args(parameters) })
    return result.rows[0]
  }

  async all(parameters: unknown[] = []): Promise<unknown[]> {
    const result = await this.client.execute({ sql: this.sql, args: args(parameters) })
    return [...result.rows]
  }
}

export class TursoDatabase implements AsyncDatabase {
  constructor(private readonly client: Client) {}

  async prepare(sql: string): Promise<AsyncStatement> {
    return new TursoStatement(this.client, sql)
  }

  async batch(statements: { sql: string; parameters?: unknown[] }[]): Promise<AsyncRunResult[]> {
    const results = await this.client.batch(
      statements.map(({ sql, parameters }) => ({ sql, args: args(parameters) })),
      'write'
    )
    return results.map((result) => ({
      changes: result.rowsAffected,
      lastInsertRowid: result.lastInsertRowid
    }))
  }

  async queryBatch(statements: { sql: string; parameters?: unknown[] }[]): Promise<unknown[][]> {
    const results = await this.client.batch(
      statements.map(({ sql, parameters }) => ({ sql, args: args(parameters) })),
      'read'
    )
    return results.map((result) => [...result.rows])
  }

  close(): void {
    this.client.close()
  }
}
