import { createClient } from '@libsql/client'
import { TursoDatabase, type AsyncDatabase } from '@shared/turso-database'
export type { AsyncRunResult, AsyncStatement, AsyncDatabase } from '@shared/turso-database'
import { MIGRATION_COUNT, migrationStatements } from './migrations'
import { readTursoConfig, type TursoCredentials } from './config'

function openDatabase(credentials: TursoCredentials): AsyncDatabase {
  return new TursoDatabase(
    createClient({
      url: credentials.url,
      authToken: credentials.authToken,
      intMode: 'number'
    })
  )
}

let asyncDb: AsyncDatabase | null = null

export async function prepareTursoDatabaseAsync(
  credentials: TursoCredentials,
  onProgress: (message: string) => void
): Promise<void> {
  const candidate = openDatabase(credentials)
  try {
    const run = async (sql: string, parameters: unknown[] = []): Promise<void> => {
      const statement = await candidate.prepare(sql)
      await statement.run(parameters)
    }
    await run('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)')
    const versionStatement = await candidate.prepare(
      'SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations'
    )
    const row = (await versionStatement.get([])) as { version: number }
    const currentVersion = Number(row.version)
    if (currentVersion < MIGRATION_COUNT) onProgress('Preparando as tabelas do banco…')
    for (let i = currentVersion; i < MIGRATION_COUNT; i++) {
      await candidate.batch([
        ...migrationStatements(i).map((sql) => ({ sql })),
        { sql: 'INSERT INTO schema_migrations (version) VALUES (?)', parameters: [i + 1] }
      ])
      onProgress(`Aplicando migrações… ${i + 1}/${MIGRATION_COUNT}`)
    }
    onProgress('Verificando se o banco está pronto…')
    const tableStatement = await candidate.prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    const tables = (await tableStatement.all([])) as { name: string }[]
    const existing = new Set(tables.map((table) => table.name))
    const required = ['settings', 'orders', 'supplies', 'production_lines', 'recipes']
    const missing = required.filter((table) => !existing.has(table))
    if (missing.length > 0) {
      throw new Error(`O banco Turso está incompleto. Tabelas ausentes: ${missing.join(', ')}.`)
    }
  } finally {
    candidate.close()
  }
}

/** Conexão não bloqueante para operações longas executadas no processo principal. */
export function getAsyncDb(): AsyncDatabase {
  if (!asyncDb) {
    const config = readTursoConfig()
    if (!config) throw new Error('Configure a conexão com o Turso antes de usar o aplicativo.')
    asyncDb = openDatabase(config)
  }
  return asyncDb
}

export function closeDb(): void {
  if (asyncDb) {
    asyncDb.close()
    asyncDb = null
  }
}
