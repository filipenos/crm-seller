import { createClient } from '@libsql/client/web'
import { z } from 'zod'
import { createCompositionService } from '../shared/composition-service'
import { TursoDatabase, type AsyncDatabase } from '../shared/turso-database'
import { TIPOS_ITEM_COMPOSICAO, UNIDADES } from '../shared/types'
import { json } from './http'

interface CompositionBindings {
  TURSO_DATABASE_URL: string
  TURSO_AUTH_TOKEN: string
  TURSO_WRITE_AUTH_TOKEN?: string
}

const scope = z.enum(['cadastros', 'compras', 'operacao'])
const id = z.number().int().positive()
const positive = z.number().positive()
const text = z.string().trim().min(1).max(250)
const notes = z.string().max(2000).nullable().optional()
const item = z.strictObject({
  nome: text,
  tipo: z.enum(TIPOS_ITEM_COMPOSICAO),
  unidade: z.enum(UNIDADES),
  controlaEstoque: z.boolean().optional(),
  custoReferencia: z.number().nonnegative().nullable().optional(),
  fonteCusto: z.enum(['BASE', 'MEDIA']).optional(),
  perdaPercentual: z.number().nonnegative().optional(),
  observacao: notes
})
const variation = z.strictObject({
  nome: text,
  totalUnidades: id,
  multiplicador: z.literal(1),
  embalagemId: z.null(),
  partes: z.array(z.strictObject({ itemId: id, quantidade: positive.nullable() })).min(1).max(200)
})
const purchase = z.strictObject({
  itemId: id,
  variantId: id.nullable(),
  quantidade: positive,
  valor: z.number().nonnegative(),
  frete: z.number().nonnegative().optional(),
  compradoEm: id.optional(),
  fornecedor: notes
})
const stock = z.strictObject({
  itemId: id, variantId: id.nullable(), quantidade: z.number(), observacao: notes
})
const lot = z.strictObject({
  itemId: id, variantId: id.nullable().optional(), kitSizeId: id.nullable().optional(),
  quantidade: positive, produzidoEm: id.optional(), observacao: notes,
  consumos: z.array(z.strictObject({ itemId: id, variantId: id.nullable(), quantidade: positive })).min(1).max(200)
})

const bodyLimit = 64 * 1024

async function readCommand(request: Request): Promise<unknown> {
  if (!request.body) return null
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let length = 0
  let body = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > bodyLimit) {
        await reader.cancel()
        return null
      }
      body += decoder.decode(value, { stream: true })
    }
    return JSON.parse(body + decoder.decode())
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

const envelope = z.strictObject({ operation: z.string().max(40), args: z.array(z.unknown()).max(3) })

function compositionOperations(service: ReturnType<typeof createCompositionService>) {
  const define = <T extends unknown[]>(schema: z.ZodType<T>, execute: (...args: T) => Promise<unknown>) =>
    (args: unknown[]) => execute(...schema.parse(args))

  return {
    criarItem: define(z.tuple([item]), service.createCompositionItem),
    atualizarItem: define(z.tuple([id, item.partial()]), service.updateCompositionItem),
    removerItem: define(z.tuple([id]), service.deleteCompositionItem),
    criarVariante: define(z.tuple([id, text]), service.createCompositionVariant),
    atualizarVariante: define(z.tuple([id, text]), service.updateCompositionVariant),
    removerVariante: define(z.tuple([id]), service.deleteCompositionVariant),
    criarTamanhoKit: define(z.tuple([variation.extend({ itemId: id })]), service.createCompositionKitSize),
    atualizarTamanhoKit: define(z.tuple([id, variation]), service.updateCompositionKitSize),
    removerTamanhoKit: define(z.tuple([id]), service.deleteCompositionKitSize),
    definirParte: define(z.tuple([z.strictObject({ itemId: id, componenteId: id, quantidade: positive.nullable() })]),
      service.setCompositionPart),
    removerParte: define(z.tuple([id]), service.removeCompositionPart),
    registrarCompra: define(z.tuple([purchase]), service.recordCompositionPurchase),
    atualizarCompra: define(z.tuple([id, purchase]), service.updateCompositionPurchase),
    removerCompra: define(z.tuple([id]), service.deleteCompositionPurchase),
    ajustarEstoque: define(z.tuple([stock]), service.adjustCompositionStock),
    preverProducao: define(z.tuple([id, positive, id.nullable().optional()]), service.previewCompositionProduction),
    registrarLote: define(z.tuple([lot]), service.createCompositionProductionLot)
  }
}

function openDatabase(url: string, authToken: string): AsyncDatabase {
  return new TursoDatabase(createClient({ url, authToken, intMode: 'number' }))
}

export async function compositionApi(request: Request, env: CompositionBindings, connect = openDatabase): Promise<Response> {
  const url = new URL(request.url)
  const post = request.method === 'POST'
  if (!post && request.method !== 'GET') return json({ error: 'Método não permitido.' }, 405)

  if (post && (url.pathname !== '/api/composition' || request.headers.get('Origin') !== url.origin ||
    request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json')) {
    return json({ error: 'Solicitação recusada.' }, 403)
  }

  const command = post ? envelope.safeParse(await readCommand(request)) : null
  if (post && !command?.success) return json({ error: 'Dados da operação inválidos.' }, 400)
  const writes = post && command?.data?.operation !== 'preverProducao'
  const token = writes ? env.TURSO_WRITE_AUTH_TOKEN : env.TURSO_AUTH_TOKEN
  if (!env.TURSO_DATABASE_URL || !token) {
    return json({ error: writes ? 'Gravação da composição ainda não configurada.' : 'Conexão com o Turso não configurada.' }, 503)
  }

  let db: AsyncDatabase | undefined
  try {
    const connection = connect(env.TURSO_DATABASE_URL, token)
    db = connection
    const service = createCompositionService(() => connection)
    if (command?.success) {
      const operations = compositionOperations(service)
      const { operation, args } = command.data
      if (!Object.hasOwn(operations, operation)) return json({ error: 'Operação desconhecida.' }, 404)
      return json(await operations[operation as keyof typeof operations](args) ?? null)
    }

    switch (url.pathname) {
      case '/api/composition':
        return json(await service.compositionSummary(scope.parse(url.searchParams.get('scope') ?? 'operacao')))
      case '/api/composition/catalog':
        return json(await service.compositionCommercialCatalog())
      case '/api/composition/detail':
        return json(await service.commercialCompositionDetail(z.string().regex(/^(item|tamanho)-[1-9]\d{0,15}$/)
          .parse(url.searchParams.get('opcao'))))
      default:
        return json({ error: 'Rota não encontrada.' }, 404)
    }
  } catch (error) {
    if (error instanceof z.ZodError) return json({ error: 'Revise os campos informados.' }, 400)
    if (error instanceof Error && error.constructor === Error) return json({ error: error.message }, 422)
    return json({ error: 'Falha ao acessar a composição. Tente novamente.' }, 503)
  } finally {
    db?.close()
  }
}
