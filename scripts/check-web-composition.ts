import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClient } from '@libsql/client'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { prepareTursoDatabaseAsync } from '../src/main/db'
import { TursoDatabase } from '../src/shared/turso-database'
import type { ResumoComposicao } from '../src/shared/types'
import { hasAccess } from '../src/web/access'
import { compositionApi } from '../src/web/composition-api'
import worker from '../src/web/worker'

const directory = await mkdtemp(join(tmpdir(), 'crm-web-composition-'))
try {
  const access = { CF_ACCESS_TEAM_DOMAIN: 'https://crm-test.cloudflareaccess.com', CF_ACCESS_AUD: 'test-audience' }
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const jwk = { ...await exportJWK(publicKey), kid: 'crm-test-key', alg: 'RS256', use: 'sig' }
  const sign = (audience: string) => new SignJWT({ email: 'staff@example.test' })
    .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
    .setIssuer(access.CF_ACCESS_TEAM_DOMAIN).setAudience(audience).setSubject('test-staff')
    .setIssuedAt().setExpirationTime('5m').sign(privateKey)

  const base = 'https://crm.example.test'
  const authorized = new Request(base, { headers: { 'Cf-Access-Jwt-Assertion': await sign('test-audience') } })
  const otherAudience = new Request(base, { headers: { 'Cf-Access-Jwt-Assertion': await sign('other-audience') } })
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input) => {
    assert.equal(String(input), access.CF_ACCESS_TEAM_DOMAIN + '/cdn-cgi/access/certs')
    return Response.json({ keys: [jwk] })
  }) as typeof fetch
  try {
    assert.equal(await hasAccess(authorized, access), true)
    assert.equal(await hasAccess(otherAudience, access), false)
    assert.equal(await hasAccess(authorized, { ...access, CF_ACCESS_AUD: '' }), false)
  } finally {
    globalThis.fetch = originalFetch
  }
  const blocked = await worker.fetch(new Request(base + '/api/composition'), {
    ...access, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '',
    ASSETS: { fetch: async () => { throw new Error('Não deve acessar os arquivos sem login.') } }
  })
  assert.equal(blocked.status, 403)

  const databaseUrl = `file:${join(directory, 'db.sqlite')}`
  await prepareTursoDatabaseAsync({ url: databaseUrl, authToken: '' }, () => undefined)
  const env = { TURSO_DATABASE_URL: databaseUrl, TURSO_AUTH_TOKEN: 'read', TURSO_WRITE_AUTH_TOKEN: 'write' }
  const credentials: string[] = []
  const connect = (url: string, token: string) => {
    credentials.push(token)
    return new TursoDatabase(createClient({ url, intMode: 'number' }))
  }
  const call = (operation: string, args: unknown[], origin = base, bindings = env) =>
    compositionApi(new Request(base + '/api/composition', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation, args })
    }), bindings, connect)
  const summary = async (scope = 'cadastros'): Promise<ResumoComposicao> => {
    const response = await compositionApi(new Request(base + '/api/composition?scope=' + scope), env, connect)
    assert.equal(response.status, 200)
    return response.json() as Promise<ResumoComposicao>
  }

  const creation = { nome: 'Produto web de teste', tipo: 'PRODUTO', unidade: 'un' }
  assert.equal((await call('criarItem', [creation], 'https://outside.example.test')).status, 403)
  assert.equal((await call('criarItem', [creation], base, { ...env, TURSO_WRITE_AUTH_TOKEN: '' })).status, 503)
  assert.equal(credentials.length, 0)
  const created = await call('criarItem', [creation])
  assert.equal(created.status, 200)
  assert.equal(credentials.at(-1), 'write')
  const itemId = Number(await created.json())
  const initial = await summary()
  assert.equal(credentials.at(-1), 'read')
  const box = initial.itens.find((item) => item.nome === 'Caixa Milk')!
  const label = initial.itens.find((item) => item.nome === 'Etiqueta de envio')!
  assert.equal((await call('definirParte', [{ itemId, componenteId: label.id, quantidade: 1 }])).status, 200)

  const variation = {
    itemId, nome: 'Duas peças', totalUnidades: 2, multiplicador: 1, embalagemId: null,
    partes: [{ itemId: box.id, quantidade: 2 }]
  }
  assert.equal((await call('criarTamanhoKit', [variation])).status, 200)
  const persisted = (await summary()).tamanhosKit.find((size) => size.kitItemId === itemId)!
  assert.deepEqual(persisted.partes, variation.partes)
  const preview = await call('preverProducao', [itemId, 1, persisted.id])
  assert.equal(preview.status, 200)
  assert.equal(credentials.at(-1), 'read')
  assert.ok((await preview.json() as { itemId: number; quantidade: number }[])
    .some((entry) => entry.itemId === label.id && entry.quantidade === 1))

  const catalogResponse = await compositionApi(new Request(base + '/api/composition/catalog'), env, connect)
  assert.equal(catalogResponse.status, 200)
  assert.ok((await catalogResponse.json() as { opcoes: { produtoId: number }[] }).opcoes
    .some((entry) => entry.produtoId === itemId))
  assert.equal((await call('removerItem', ['inválido'])).status, 400)
  assert.equal((await call('removerItem', [itemId])).status, 200)
  assert.equal((await summary()).itens.some((item) => item.id === itemId), false)
  console.log('Painel web validado: autenticação, proteção de origem e gravação de receitas e variações.')
} finally {
  await rm(directory, { recursive: true, force: true })
}
