import type { AsyncDatabase } from './turso-database'
import {
  TIPOS_ITEM_COMPOSICAO,
  UNIDADES,
  type CatalogoComercialComposicao,
  type CompraComposicao,
  type ConsumoProducao,
  type DetalheComposicaoComercial,
  type FonteCustoComposicao,
  type ItemComposicao,
  type LinhaComposicaoComercial,
  type LoteProducaoComposicao,
  type MovimentoComposicao,
  type OpcaoPrecificacao,
  type ParteVariacaoInput,
  type ResumoComposicao,
  type TamanhoKitComposicao,
  type TamanhoKitInput,
  type TipoItemComposicao,
  type Unidade,
  type VarianteComposicao
} from './types'

interface ItemRow {
  id: number
  slug: string | null
  name: string
  kind: TipoItemComposicao
  unit: Unidade
  stock_controlled: number
  reference_cost: number | null
  cost_source: FonteCustoComposicao | null
  archived: number
  waste_percent: number
  notes: string | null
}

interface PartRow {
  id: number
  parent_item_id: number
  child_item_id: number
  quantity: number | null
  position: number
}

interface VariantRow {
  id: number
  item_id: number
  name: string
  stock: number
  average_cost: number | null
}

interface CostResult {
  value: number | null
  pending: string[]
}

interface KitSizeRow {
  id: number
  kit_item_id: number
  total_units: number
  multiplier: number
  packaging_item_id: number | null
  packaging_override_part_id: number | null
  packaging_override_quantity: number | null
  variant_name: string | null
  recipe: ParteVariacaoInput[]
}

export function createCompositionService(getAsyncDb: () => AsyncDatabase) {
  const itemQuery = { sql: `SELECT id, slug, name,
    CASE WHEN is_product = 1 THEN 'PRODUTO' ELSE kind END AS kind, unit, stock_controlled,
    reference_cost, cost_source, archived, waste_percent, notes FROM composition_items ORDER BY kind, name` }
  const partQuery = { sql: `SELECT id, parent_item_id, child_item_id, quantity, position
    FROM composition_parts ORDER BY parent_item_id, position, id` }
  const averageCostQuery = { sql: `SELECT item_id, SUM(total + shipping) / SUM(quantity) AS average_cost
    FROM composition_purchases GROUP BY item_id` }
  const kitSizeQuery = { sql: `SELECT id, kit_item_id, total_units, multiplier, packaging_item_id,
    packaging_override_part_id, packaging_override_quantity, variant_name,
    (SELECT json_group_array(json_object('itemId', p.child_item_id, 'quantidade', p.quantity))
      FROM (SELECT child_item_id, quantity FROM composition_size_parts
        WHERE size_id = s.id ORDER BY position) p) AS recipe_json
    FROM composition_kit_sizes s WHERE commercial = 1 ORDER BY total_units` }

  function kitSizeRows(rows: unknown[]): KitSizeRow[] {
    return (rows as (Omit<KitSizeRow, 'recipe'> & { recipe_json: string })[]).map(({ recipe_json, ...row }) =>
      ({ ...row, recipe: JSON.parse(recipe_json) as ParteVariacaoInput[] }))
  }

  function variationParts(size: KitSizeRow): { child_item_id: number; quantity: number | null }[] {
    return size.recipe.map((part) => ({ child_item_id: part.itemId, quantity: part.quantidade }))
  }

  function averageCosts(rows: unknown[]): Map<number, number> {
    return new Map((rows as { item_id: number; average_cost: number }[]).map((row) => [row.item_id, row.average_cost]))
  }

  function summarizeCost(value: number | null, pending: string[]): {
    custoEstimado: number | null
    custoIncompleto: boolean
    pendencias: string[]
  } {
    return {
      custoEstimado: value === null ? null : round(value, 6),
      custoIncompleto: pending.length > 0,
      pendencias: [...new Set(pending)].sort((a, b) => a.localeCompare(b, 'pt-BR'))
    }
  }

  function costSource(item: ItemRow, average: number | undefined): FonteCustoComposicao {
    return item.cost_source ?? (average === undefined ? 'BASE' : 'MEDIA')
  }

  function materialCost(item: ItemRow, average: number | undefined): number | null {
    return costSource(item, average) === 'BASE' ? item.reference_cost : average ?? null
  }

  function packagingParts(parts: PartRow[], size: KitSizeRow): PartRow[] {
    if (size.packaging_override_part_id === null) return parts
    return parts.map((part) => part.id === size.packaging_override_part_id
      ? { ...part, quantity: size.packaging_override_quantity } : part)
  }

  function kitSizeCost(
    size: KitSizeRow, costs: Map<number, CostResult>, items: Map<number, ItemRow>, parts: Map<number, PartRow[]>
  ) {
    if (size.variant_name !== null) {
      const product = items.get(size.kit_item_id)!
      const recipe = variationParts(size)
      const bags = recipe.filter((part) => items.get(part.child_item_id)?.slug === 'saquinho-individual')
      const components = [...(parts.get(product.id) ?? []), ...recipe.filter((part) => !bags.includes(part))]
      const getCost = (id: number): CostResult => costs.get(id) ?? { value: null, pending: ['Componente indisponível'] }
      const pieces = sumRecipe(components, product.waste_percent, items, getCost)
      const packaging = sumRecipe(bags, 0, items, getCost)
      return {
        ...summarizeCost(pieces.value === null && packaging.value === null ? null
          : (pieces.value ?? 0) + (packaging.value ?? 0), [...pieces.pending, ...packaging.pending]),
        custoPecas: pieces.value === null ? null : round(pieces.value, 6),
        custoEmbalagem: packaging.value === null ? null : round(packaging.value, 6)
      }
    }
    const base = costs.get(size.kit_item_id)!
    const packagingItem = size.packaging_item_id === null ? undefined : items.get(size.packaging_item_id)
    const packaging = !packagingItem ? null
      : size.packaging_override_part_id === null ? costs.get(packagingItem.id)
      : sumRecipe(packagingParts(parts.get(packagingItem.id) ?? [], size), packagingItem.waste_percent, items,
        (id) => costs.get(id) ?? { value: null, pending: ['Componente indisponível'] })
    const piecesCost = base.value === null ? null : base.value * size.multiplier
    const packagingCost = packaging?.value ?? null
    return {
      ...summarizeCost(
        piecesCost === null && packagingCost === null ? null : (piecesCost ?? 0) + (packagingCost ?? 0),
        [...base.pending, ...(packaging?.pending ?? [])]
      ),
      custoPecas: piecesCost === null ? null : round(piecesCost, 6),
      custoEmbalagem: packagingCost === null ? null : round(packagingCost, 6)
    }
  }

  function round(value: number, decimals = 4): number {
    return Number(value.toFixed(decimals))
  }

  function positive(value: number, label: string): number {
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${label} deve ser maior que zero.`)
    return value
  }

  function nonNegative(value: number, label: string): number {
    if (!Number.isFinite(value) || value < 0) throw new Error(`${label} não pode ser negativo.`)
    return value
  }

  function validateCostSource(source: FonteCustoComposicao): FonteCustoComposicao {
    if (source !== 'BASE' && source !== 'MEDIA') throw new Error('Escolha uma fonte de custo válida.')
    return source
  }

  function requiredName(value: string): string {
    const name = value.trim()
    if (!name) throw new Error('Informe o nome do item.')
    return name
  }

  function validKind(value: string): TipoItemComposicao {
    if (!(TIPOS_ITEM_COMPOSICAO as readonly string[]).includes(value)) {
      throw new Error(`Tipo de item inválido: ${value}`)
    }
    return value as TipoItemComposicao
  }

  function validUnit(value: string): Unidade {
    if (!(UNIDADES as readonly string[]).includes(value)) throw new Error(`Unidade inválida: ${value}`)
    return value as Unidade
  }

  async function loadCore(): Promise<{
    itemRows: ItemRow[]
    partRows: PartRow[]
    variantRows: VariantRow[]
    averageByItem: Map<number, number>
    kitSizes: KitSizeRow[]
  }> {
    const db = getAsyncDb()
    const [itemRows, partRows, variantRows, costs, sizes] = await db.queryBatch([
      itemQuery,
      partQuery,
      { sql: `SELECT v.id, v.item_id, v.name,
        COALESCE((SELECT SUM(m.quantity) FROM composition_stock_moves m
          WHERE m.item_id = v.item_id AND m.variant_id = v.id), 0) AS stock,
        (SELECT CASE WHEN SUM(p.quantity) > 0 THEN SUM(p.total + p.shipping) / SUM(p.quantity) END
          FROM composition_purchases p WHERE p.variant_id = v.id) AS average_cost
        FROM composition_variants v ORDER BY v.item_id, v.name` },
      averageCostQuery,
      kitSizeQuery
    ])
    return {
      itemRows: itemRows as ItemRow[],
      partRows: partRows as PartRow[],
      variantRows: variantRows as VariantRow[],
      averageByItem: averageCosts(costs),
      kitSizes: kitSizeRows(sizes)
    }
  }

  function groupParts(partRows: PartRow[]): Map<number, PartRow[]> {
    const partsByParent = new Map<number, PartRow[]>()
    for (const part of partRows) {
      const list = partsByParent.get(part.parent_item_id) ?? []
      list.push(part)
      partsByParent.set(part.parent_item_id, list)
    }
    return partsByParent
  }

  function sumRecipe(
    parts: Pick<PartRow, 'child_item_id' | 'quantity'>[], waste: number, items: Map<number, ItemRow>, getCost: (id: number) => CostResult
  ): CostResult {
    let total = 0
    let priced = false
    const pending = new Set<string>()
    for (const part of parts) {
      if (part.quantity === null) {
        pending.add(`Quantidade de ${items.get(part.child_item_id)?.name ?? 'um componente'}`)
        continue
      }
      const child = getCost(part.child_item_id)
      if (child.value !== null) {
        total += child.value * part.quantity
        priced = true
      }
      for (const name of child.pending) pending.add(name)
    }
    return { value: priced ? total * (1 + waste / 100) : null, pending: [...pending] }
  }

  function calculateCosts(
    itemById: Map<number, ItemRow>,
    partsByParent: Map<number, PartRow[]>,
    averageByItem: Map<number, number>
  ): Map<number, CostResult> {
    const costs = new Map<number, CostResult>()
    const calculate = (id: number, path: number[] = []): CostResult => {
      const cached = costs.get(id)
      if (cached) return cached
      if (path.includes(id)) return { value: null, pending: ['Ciclo na composição'] }
      const item = itemById.get(id)
      if (!item) return { value: null, pending: ['Componente indisponível'] }
      const parts = partsByParent.get(id) ?? []
      if (parts.length === 0) {
        const value = materialCost(item, averageByItem.get(id))
        const result = { value, pending: value === null ? [item.name] : [] }
        costs.set(id, result)
        return result
      }
      const result = sumRecipe(parts, item.waste_percent, itemById, (childId) => calculate(childId, [...path, id]))
      costs.set(id, result)
      return result
    }
    for (const id of itemById.keys()) calculate(id)
    return costs
  }

  function buildItems(core: Awaited<ReturnType<typeof loadCore>>): {
    items: ItemComposicao[]
    costs: Map<number, CostResult>
    itemById: Map<number, ItemRow>
    partsByParent: Map<number, PartRow[]>
  } {
    const itemById = new Map(core.itemRows.map((item) => [item.id, item]))
    const partsByParent = groupParts(core.partRows)
    const costs = calculateCosts(itemById, partsByParent, core.averageByItem)
    const variantsByItem = new Map<number, VarianteComposicao[]>()
    for (const variant of core.variantRows) {
      const list = variantsByItem.get(variant.item_id) ?? []
      list.push({
        id: variant.id,
        nome: variant.name,
        estoque: round(variant.stock, 3),
        custoMedio: variant.average_cost === null ? null : round(variant.average_cost, 6)
      })
      variantsByItem.set(variant.item_id, list)
    }

    const items = core.itemRows.filter((item) => item.archived === 0).map((item): ItemComposicao => {
      const itemCost = costs.get(item.id)!
      const variants = variantsByItem.get(item.id) ?? []
      return {
        id: item.id,
        nome: item.name,
        tipo: item.kind,
        unidade: item.unit,
        controlaEstoque: item.stock_controlled === 1,
        custoReferencia: item.reference_cost,
        fonteCusto: costSource(item, core.averageByItem.get(item.id)),
        custoMedioCompras: core.averageByItem.get(item.id) ?? null,
        perdaPercentual: item.waste_percent,
        observacao: item.notes,
        estoque: round(variants.reduce((sum, variant) => sum + variant.estoque, 0), 3),
        ...summarizeCost(itemCost.value, itemCost.pending),
        variantes: variants,
        partes: (partsByParent.get(item.id) ?? []).map((part) => {
          const child = itemById.get(part.child_item_id)!
          const childCost = costs.get(part.child_item_id) ?? { value: null, pending: [] }
          return {
            id: part.id,
            itemId: part.child_item_id,
            nome: child.name,
            unidade: child.unit,
            quantidade: part.quantity,
            custo: part.quantity === null || childCost.value === null
              ? null : round(part.quantity * childCost.value, 6),
            incompleto: part.quantity === null || childCost.pending.length > 0 || childCost.value === null
          }
        })
      }
    })
    return { items, costs, itemById, partsByParent }
  }

  async function compositionCommercialCatalog(): Promise<CatalogoComercialComposicao> {
    const [items, parts, averages, sizes] = await getAsyncDb().queryBatch([
      itemQuery, partQuery, averageCostQuery, kitSizeQuery
    ])
    const itemById = new Map((items as ItemRow[]).map((item) => [item.id, item]))
    const partsByParent = groupParts(parts as PartRow[])
    const costs = calculateCosts(itemById, partsByParent, averageCosts(averages))
    const shipping = [...itemById.values()].find((item) => item.slug === 'embalagem-envio-pedido')
    const shippingCost = shipping ? costs.get(shipping.id) : undefined
    const envioPorPedido = shippingCost ? summarizeCost(shippingCost.value, shippingCost.pending) : null
    const kitSizesByItem = new Map<number, KitSizeRow[]>()
    for (const size of kitSizeRows(sizes)) {
      const kitSizes = kitSizesByItem.get(size.kit_item_id) ?? []
      kitSizes.push(size)
      kitSizesByItem.set(size.kit_item_id, kitSizes)
    }
    const opcoes = [...itemById.values()]
      .filter((item) => item.archived === 0 && (item.kind === 'PRODUTO' || item.kind === 'CAIXA' || item.slug === 'laco-avulso'))
      .sort((a, b) => Number(b.kind === 'PRODUTO') - Number(a.kind === 'PRODUTO'))
      .flatMap((item): OpcaoPrecificacao[] => {
        const cost = costs.get(item.id)!
        const kitSizes = kitSizesByItem.get(item.id) ?? []
        const produto = {
          produtoId: item.id, produtoNome: item.name, produtoTipo: item.kind, vendavel: item.kind === 'PRODUTO'
        }
        if (kitSizes.length === 0) {
          return [{
            id: `item-${item.id}`, nome: item.name, unidade: item.unit,
            ...produto, descricaoMontagem: '', tamanho: null, envioPorPedido: null,
            totalUnidades: 1, temEmbalagem: false, custoPecas: null, custoEmbalagem: null,
            ...summarizeCost(cost.value, cost.pending)
          }]
        }
        return kitSizes.map((size) => ({
          id: `tamanho-${size.id}`, nome: `${item.name} · ${size.variant_name ?? `${size.total_units} peças`}`, unidade: item.unit,
          ...produto, descricaoMontagem: describeKit(item, size, itemById, partsByParent),
          envioPorPedido: size.variant_name === null ? envioPorPedido : null,
          totalUnidades: size.total_units, temEmbalagem: size.packaging_item_id !== null ||
            size.recipe.some((part) => itemById.get(part.itemId)?.slug === 'saquinho-individual'),
          tamanho: toKitInput(size),
          ...kitSizeCost(size, costs, itemById, partsByParent)
        }))
      })
    return { opcoes, envioPorPedido }
  }

  async function compositionPricingOptions(): Promise<OpcaoPrecificacao[]> {
    return (await compositionCommercialCatalog()).opcoes
  }

  function toKitInput(row: KitSizeRow): TamanhoKitInput & { id: number; nome: string; partes: ParteVariacaoInput[] } {
    return {
      id: row.id, nome: row.variant_name ?? `${row.total_units} peças`, partes: row.recipe,
      totalUnidades: row.total_units, multiplicador: row.multiplier,
      embalagemId: row.packaging_item_id, parteEmbalagemId: row.packaging_override_part_id,
      quantidadeParteEmbalagem: row.packaging_override_quantity
    }
  }

  function describeKit(
    item: ItemRow, size: KitSizeRow, items: Map<number, ItemRow>, parts: Map<number, PartRow[]>
  ): string {
    if (size.variant_name !== null) {
      return size.recipe.map(({ itemId, quantidade }) => {
        const nome = items.get(itemId)?.name ?? 'Componente indisponível'
        return quantidade === null ? nome : `${quantidade.toLocaleString('pt-BR')} × ${nome}`
      }).join(' · ')
    }
    const piecesPerSet = size.total_units / size.multiplier
    const recipe = parts.get(item.id) ?? []
    const hasBoxKit = recipe.length === 1 && items.get(recipe[0].child_item_id)?.slug === 'kit-caixas'
    const unit = hasBoxKit ? 'caixas' : 'peças'
    const descriptions: string[] = []
    if (size.multiplier > 1 && piecesPerSet > 1 && Number.isInteger(piecesPerSet) && Number.isInteger(size.multiplier)) {
      descriptions.push(`${size.multiplier} conjuntos de ${piecesPerSet} ${unit}`)
    }
    if (size.packaging_item_id !== null) {
      const bags = packagingParts(parts.get(size.packaging_item_id) ?? [], size)
        .find((part) => items.get(part.child_item_id)?.slug === 'saquinho-individual')?.quantity
      if (bags != null) descriptions.push(bags === 1 ? '1 saquinho transparente' : `${bags} saquinhos transparentes`)
      else {
        const packaging = items.get(size.packaging_item_id)
        if (packaging) descriptions.push(packaging.name)
      }
    }
    return descriptions.join(' · ')
  }

  async function commercialCompositionDetail(optionId: string): Promise<DetalheComposicaoComercial> {
    const option = typeof optionId === 'string' ? /^(item|tamanho)-([1-9]\d*)$/.exec(optionId) : null
    const id = Number(option?.[2])
    if (!option || !Number.isSafeInteger(id)) throw new Error('Opção de venda inválida.')

    const [items, parts, sizes] = await getAsyncDb().queryBatch([itemQuery, partQuery, kitSizeQuery])
    const itemById = new Map((items as ItemRow[]).map((item) => [item.id, item]))
    const partsByParent = groupParts(parts as PartRow[])
    const size = option[1] === 'tamanho' ? kitSizeRows(sizes).find((row) => row.id === id) : undefined
    const product = itemById.get(size?.kit_item_id ?? id)
    if ((option[1] === 'tamanho' && !size) || product?.kind !== 'PRODUTO' || product.archived !== 0) {
      throw new Error('Esta opção não está à venda.')
    }

    const expand = (
      itemId: number, quantity: number | null, path: number[], partMultiplier = 1, packagingSize?: KitSizeRow
    ): LinhaComposicaoComercial => {
      if (path.includes(itemId)) throw new Error('A composição contém um ciclo.')
      const item = itemById.get(itemId)
      if (!item) throw new Error('Componente não encontrado.')
      const parts = partsByParent.get(itemId) ?? []
      return {
        itemId, nome: item.name, unidade: item.unit, quantidade: quantity,
        partes: (packagingSize ? packagingParts(parts, packagingSize) : parts).map((part) => expand(
          part.child_item_id,
          part.quantity === null ? null : part.quantity * partMultiplier,
          [...path, itemId]
        ))
      }
    }

    if (size && size.variant_name !== null) {
      const details = (rows: { child_item_id: number; quantity: number | null }[]): LinhaComposicaoComercial[] =>
        rows.map((part) => expand(part.child_item_id, part.quantity, [product.id]))
      return {
        pecas: details(variationParts(size)),
        embalagem: [],
        envioPorPedido: [],
        itensComuns: details(partsByParent.get(product.id) ?? [])
      }
    }
    const multiplier = size?.multiplier ?? 1
    const pieces = expand(product.id, multiplier, [], multiplier)
    const packaging = size?.packaging_item_id == null ? null : expand(size.packaging_item_id, 1, [], 1, size)
    const shipping = [...itemById.values()].find((item) => item.slug === 'embalagem-envio-pedido')
    return {
      pecas: pieces.partes.length ? pieces.partes : [pieces],
      embalagem: packaging === null ? [] : packaging.partes.length ? packaging.partes : [packaging],
      envioPorPedido: shipping ? expand(shipping.id, 1, []).partes : []
    }
  }

  async function compositionSummary(
    scope: 'cadastros' | 'compras' | 'operacao' = 'operacao'
  ): Promise<ResumoComposicao> {
    const db = getAsyncDb()
    const core = await loadCore()
    const { items, costs, itemById, partsByParent } = buildItems(core)
    const historyQueries = [
      { sql: `SELECT p.id, p.item_id, i.name AS item_name, p.variant_id, v.name AS variant_name,
        p.quantity, p.total, p.shipping, p.bought_at, p.supplier
        FROM composition_purchases p JOIN composition_items i ON i.id = p.item_id
        LEFT JOIN composition_variants v ON v.id = p.variant_id
        ORDER BY p.bought_at DESC, p.id DESC LIMIT 300` },
      { sql: `SELECT m.id, m.item_id, i.name AS item_name, v.name AS variant_name,
        m.quantity, i.unit, m.reason, m.happened_at, m.notes
        FROM composition_stock_moves m JOIN composition_items i ON i.id = m.item_id
        LEFT JOIN composition_variants v ON v.id = m.variant_id
        ORDER BY m.happened_at DESC, m.id DESC LIMIT 300` },
      { sql: `SELECT l.id, l.item_id, i.name AS item_name, l.variant_id,
        v.name AS variant_name, l.kit_size_id, s.total_units, l.quantity,
        l.estimated_unit_cost, l.actual_total_cost, l.produced_at, l.notes
        FROM composition_production_lots l JOIN composition_items i ON i.id = l.item_id
        LEFT JOIN composition_variants v ON v.id = l.variant_id
        LEFT JOIN composition_kit_sizes s ON s.id = l.kit_size_id
        ORDER BY l.produced_at DESC, l.id DESC LIMIT 200` },
      { sql: `SELECT c.lot_id, c.item_id, i.name AS item_name, i.unit,
        c.variant_id, c.quantity, c.unit_cost, c.total_cost
        FROM composition_lot_consumptions c JOIN composition_items i ON i.id = c.item_id` }
    ]
    const history = scope === 'cadastros' ? [] : await db.queryBatch(
      scope === 'compras' ? historyQueries.slice(0, 1) : historyQueries
    )
    const [purchaseRows = [], moveRows = [], lotRows = [], consumptionRows = []] = history

    const typedPurchaseRows = purchaseRows as {
        id: number; item_id: number; item_name: string; variant_id: number | null;
        variant_name: string | null; quantity: number; total: number; shipping: number;
        bought_at: number; supplier: string | null
      }[]
    const typedMoveRows = moveRows as {
        id: number; item_id: number; item_name: string; variant_name: string | null;
        quantity: number; unit: string; reason: MovimentoComposicao['motivo'];
        happened_at: number; notes: string | null
      }[]
    const typedLotRows = lotRows as {
        id: number; item_id: number; item_name: string; variant_id: number | null;
        variant_name: string | null; kit_size_id: number | null; total_units: number | null; quantity: number;
        estimated_unit_cost: number; actual_total_cost: number; produced_at: number; notes: string | null
      }[]
    const typedConsumptionRows = consumptionRows as {
        lot_id: number; item_id: number; item_name: string; unit: string;
        variant_id: number | null; quantity: number; unit_cost: number; total_cost: number
      }[]
    const stockByItem = new Map(items.map((item) => [item.id, item.estoque]))
    const consumptionsByLot = new Map<number, ConsumoProducao[]>()
    for (const consumption of typedConsumptionRows) {
      const list = consumptionsByLot.get(consumption.lot_id) ?? []
      list.push({
        itemId: consumption.item_id,
        itemNome: consumption.item_name,
        unidade: consumption.unit,
        varianteId: consumption.variant_id,
        quantidade: consumption.quantity,
        estoque: stockByItem.get(consumption.item_id) ?? 0,
        custoUnitario: consumption.unit_cost,
        custoTotal: consumption.total_cost
      })
      consumptionsByLot.set(consumption.lot_id, list)
    }
    const tamanhosKit: TamanhoKitComposicao[] = core.kitSizes.map((row) => ({
      ...toKitInput(row),
      kitItemId: row.kit_item_id,
      parteEmbalagemId: row.packaging_override_part_id,
      quantidadeParteEmbalagem: row.packaging_override_quantity,
      ...kitSizeCost(row, costs, itemById, partsByParent)
    }))
    const compras: CompraComposicao[] = typedPurchaseRows.map((row) => ({
      id: row.id, itemId: row.item_id, itemNome: row.item_name,
      varianteId: row.variant_id, varianteNome: row.variant_name,
      quantidade: row.quantity, valor: row.total, frete: row.shipping,
      custoUnitario: round((row.total + row.shipping) / row.quantity, 6),
      compradoEm: row.bought_at, fornecedor: row.supplier
    }))
    const movimentos: MovimentoComposicao[] = typedMoveRows.map((row) => ({
      id: row.id, itemId: row.item_id, itemNome: row.item_name,
      varianteNome: row.variant_name, quantidade: row.quantity, unidade: row.unit,
      motivo: row.reason, aconteceuEm: row.happened_at, observacao: row.notes
    }))
    const lotes: LoteProducaoComposicao[] = typedLotRows.map((row) => ({
      id: row.id, itemId: row.item_id, itemNome: row.item_name,
      varianteId: row.variant_id, varianteNome: row.variant_name,
      tamanhoKitId: row.kit_size_id, totalUnidades: row.total_units, quantidade: row.quantity,
      custoUnitarioEstimado: row.estimated_unit_cost, custoReal: row.actual_total_cost,
      custoUnitarioReal: round(row.actual_total_cost / row.quantity), produzidoEm: row.produced_at,
      observacao: row.notes, consumos: consumptionsByLot.get(row.id) ?? []
    }))
    return { itens: items, tamanhosKit, compras, movimentos, lotes }
  }

  async function validateVariant(itemId: number, variantId: number | null): Promise<void> {
    if (variantId === null) return
    const statement = await getAsyncDb().prepare(
      'SELECT 1 FROM composition_variants WHERE id = ? AND item_id = ?'
    )
    if (!(await statement.get([variantId, itemId]))) {
      throw new Error('A versão selecionada não pertence ao item informado.')
    }
  }

  async function createCompositionItem(input: {
    nome: string
    tipo: string
    unidade: string
    controlaEstoque?: boolean
    custoReferencia?: number | null
    fonteCusto?: FonteCustoComposicao
    perdaPercentual?: number
    observacao?: string | null
  }): Promise<number> {
    const db = getAsyncDb()
    const now = Date.now()
    const kind = validKind(input.tipo)
    const cost = input.custoReferencia === null || input.custoReferencia === undefined
      ? null : nonNegative(input.custoReferencia, 'Custo de referência')
    const [result] = await db.batch([
      {
        sql: `INSERT INTO composition_items
          (name, kind, unit, is_product, stock_controlled, reference_cost, cost_source, waste_percent, notes, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        parameters: [
          requiredName(input.nome), kind === 'PRODUTO' ? 'COMPONENTE' : kind, validUnit(input.unidade),
          kind === 'PRODUTO' ? 1 : 0, input.controlaEstoque ? 1 : 0, cost,
          input.fonteCusto === undefined ? null : validateCostSource(input.fonteCusto),
          nonNegative(input.perdaPercentual ?? 0, 'Perda'), input.observacao?.trim() || null, now, now
        ]
      },
      { sql: "INSERT INTO composition_variants (item_id, name) VALUES (last_insert_rowid(), 'Padrão')" }
    ])
    return Number(result.lastInsertRowid)
  }

  async function updateCompositionItem(id: number, input: {
    nome?: string
    tipo?: string
    unidade?: string
    controlaEstoque?: boolean
    custoReferencia?: number | null
    fonteCusto?: FonteCustoComposicao
    perdaPercentual?: number
    observacao?: string | null
  }): Promise<void> {
    const db = getAsyncDb()
    const updates: { sql: string; value: unknown }[] = []
    if (input.nome !== undefined) updates.push({ sql: 'name', value: requiredName(input.nome) })
    const kind = input.tipo === undefined ? undefined : validKind(input.tipo)
    if (kind !== undefined) {
      updates.push({ sql: 'kind', value: kind === 'PRODUTO' ? 'COMPONENTE' : kind })
      updates.push({ sql: 'is_product', value: kind === 'PRODUTO' ? 1 : 0 })
    }
    if (input.unidade !== undefined) updates.push({ sql: 'unit', value: validUnit(input.unidade) })
    if (input.controlaEstoque !== undefined) updates.push({ sql: 'stock_controlled', value: input.controlaEstoque ? 1 : 0 })
    if (input.custoReferencia !== undefined) updates.push({
      sql: 'reference_cost',
      value: input.custoReferencia === null ? null : nonNegative(input.custoReferencia, 'Custo de referência')
    })
    if (input.fonteCusto !== undefined) updates.push({ sql: 'cost_source', value: validateCostSource(input.fonteCusto) })
    if (input.perdaPercentual !== undefined) updates.push({
      sql: 'waste_percent', value: nonNegative(input.perdaPercentual, 'Perda')
    })
    if (input.observacao !== undefined) updates.push({ sql: 'notes', value: input.observacao?.trim() || null })
    if (updates.length === 0) return
    const removingProductType = kind !== undefined && kind !== 'PRODUTO'
    const guard = removingProductType ? `AND NOT EXISTS (
      SELECT 1 FROM composition_kit_sizes WHERE kit_item_id = composition_items.id AND commercial = 1
    )` : ''
    const statement = await db.prepare(
      `UPDATE composition_items SET ${updates.map((update) => `${update.sql} = ?`).join(', ')},
        updated_at = ? WHERE id = ? ${guard}`
    )
    const result = await statement.run([...updates.map((update) => update.value), Date.now(), id])
    if (removingProductType && result.changes === 0) {
      throw new Error('Remova as variações de venda antes de mudar o tipo do produto.')
    }
  }

  async function deleteCompositionItem(id: number): Promise<void> {
    const db = getAsyncDb()
    const [purchaseRows, producedLotRows, consumedLotRows] = await db.queryBatch([
      { sql: 'SELECT COUNT(*) AS n FROM composition_purchases WHERE item_id = ?', parameters: [id] },
      { sql: 'SELECT COUNT(*) AS n FROM composition_production_lots WHERE item_id = ?', parameters: [id] },
      { sql: 'SELECT COUNT(DISTINCT lot_id) AS n FROM composition_lot_consumptions WHERE item_id = ?', parameters: [id] }
    ])
    const purchases = Number((purchaseRows[0] as { n: number } | undefined)?.n ?? 0)
    const lots = Number((producedLotRows[0] as { n: number } | undefined)?.n ?? 0)
      + Number((consumedLotRows[0] as { n: number } | undefined)?.n ?? 0)
    if (purchases > 0 || lots > 0) {
      const reasons = [
        purchases > 0 ? `${purchases} compra(s)` : null,
        lots > 0 ? `${lots} lote(s)` : null
      ].filter(Boolean).join(' e ')
      throw new Error(`Não é possível remover: este item possui ${reasons}. Remova primeiro esses registros históricos.`)
    }
    await db.batch([
      { sql: 'DELETE FROM composition_stock_moves WHERE item_id = ?', parameters: [id] },
      { sql: 'DELETE FROM composition_parts WHERE child_item_id = ?', parameters: [id] },
      { sql: 'DELETE FROM composition_kit_sizes WHERE kit_item_id = ?', parameters: [id] },
      { sql: 'DELETE FROM composition_items WHERE id = ?', parameters: [id] }
    ]).catch((error: unknown) => {
      if (error instanceof Error && /FOREIGN KEY constraint failed/i.test(error.message)) {
        throw new Error('Retire este item das variações que o usam antes de removê-lo.', { cause: error })
      }
      throw error
    })
  }

  async function setCompositionPart(input: {
    itemId: number
    componenteId: number
    quantidade: number | null
  }): Promise<void> {
    if (input.quantidade !== null) positive(input.quantidade, 'Quantidade')
    // A checagem e a escrita precisam ocorrer juntas quando dois usuários editam.
    const statement = await getAsyncDb().prepare(
      `WITH RECURSIVE descendants(id) AS (
         SELECT ?2
         UNION
         SELECT p.child_item_id FROM composition_parts p JOIN descendants d ON p.parent_item_id = d.id
       )
       INSERT INTO composition_parts (parent_item_id, child_item_id, quantity, position)
       SELECT ?1, ?2, ?3, COALESCE((SELECT MAX(position) + 1 FROM composition_parts WHERE parent_item_id = ?1), 1)
       WHERE NOT EXISTS (SELECT 1 FROM descendants WHERE id = ?1)
       ON CONFLICT(parent_item_id, child_item_id) DO UPDATE SET quantity = excluded.quantity`
    )
    const result = await statement.run([input.itemId, input.componenteId, input.quantidade])
    if (result.changes === 0) throw new Error('Esta ligação criaria um ciclo na composição.')
  }

  async function removeCompositionPart(id: number): Promise<void> {
    const statement = await getAsyncDb().prepare('DELETE FROM composition_parts WHERE id = ?')
    await statement.run([id])
  }

  async function createCompositionVariant(itemId: number, name: string): Promise<number> {
    const statement = await getAsyncDb().prepare(
      'INSERT INTO composition_variants (item_id, name) VALUES (?, ?)'
    )
    return Number((await statement.run([itemId, requiredName(name)])).lastInsertRowid)
  }

  async function updateCompositionVariant(id: number, name: string): Promise<void> {
    const statement = await getAsyncDb().prepare('UPDATE composition_variants SET name = ? WHERE id = ?')
    await statement.run([requiredName(name), id])
  }

  async function deleteCompositionVariant(id: number): Promise<void> {
    const statement = await getAsyncDb().prepare(
      `DELETE FROM composition_variants WHERE id = ?1 AND EXISTS (
        SELECT 1 FROM composition_variants AS other
        WHERE other.item_id = composition_variants.item_id AND other.id <> ?1
      )`
    )
    const result = await statement.run([id]).catch((error: unknown) => {
      throw new Error('Esta versão possui compras, estoque ou lotes e não pode ser removida.', { cause: error })
    })
    if (result.changes === 0) throw new Error('Cada item precisa ter ao menos uma versão.')
  }

  function kitSizeValues(input: TamanhoKitInput) {
    if (!Number.isSafeInteger(input.totalUnidades) || input.totalUnidades <= 0) {
      throw new Error('Informe um número inteiro positivo de peças.')
    }
    const partId = input.parteEmbalagemId ?? null
    const quantity = input.quantidadeParteEmbalagem ?? null
    if ((partId === null) !== (quantity === null) || (partId !== null && input.embalagemId === null)) {
      throw new Error('Informe o material da embalagem e a quantidade por kit.')
    }
    return {
      units: input.totalUnidades, multiplier: positive(input.multiplicador, 'Multiplicador'),
      packagingId: input.embalagemId, partId, quantity: quantity === null ? null : positive(quantity, 'Quantidade na embalagem')
    }
  }

  const validPackaging = `(? IS NULL OR EXISTS (
    SELECT 1 FROM composition_items WHERE id = ? AND kind = 'COMPONENTE' AND is_product = 0 AND archived = 0
  )) AND (? IS NULL OR EXISTS (
    SELECT 1 FROM composition_parts WHERE id = ? AND parent_item_id = ?
  ))`

  function explicitVariation(input: TamanhoKitInput): { name: string; recipe: string } | null {
    if (input.partes === undefined) return null
    if (!Array.isArray(input.partes) || !input.partes.length) throw new Error('Adicione ao menos um item à variação.')
    const ids = new Set<number>()
    for (const part of input.partes) {
      if (!Number.isSafeInteger(part.itemId) || part.itemId <= 0 || ids.has(part.itemId)) {
        throw new Error('Escolha itens válidos, um por linha.')
      }
      ids.add(part.itemId)
      if (part.quantidade !== null) positive(part.quantidade, 'Quantidade do item')
    }
    return { name: requiredName(input.nome ?? ''), recipe: JSON.stringify(input.partes) }
  }

  const writeVariationParts = `INSERT INTO composition_size_parts (size_id, child_item_id, quantity, position)
    SELECT ?, i.id, json_extract(line.value, '$.quantidade'), line.key FROM json_each(?) line
    LEFT JOIN composition_items i ON i.id = json_extract(line.value, '$.itemId')
      AND i.archived = 0 AND i.is_product = 0`

  async function createCompositionKitSize(input: TamanhoKitInput & { itemId: number }): Promise<void> {
    const { units, multiplier, packagingId, partId, quantity } = kitSizeValues(input)
    const explicit = explicitVariation(input)
    if (explicit) {
      const [result] = await getAsyncDb().batch([
        {
          sql: `INSERT INTO composition_kit_sizes (kit_item_id, total_units, multiplier, variant_name)
            SELECT id, ?, 1, ? FROM composition_items WHERE id = ? AND archived = 0 AND is_product = 1`,
          parameters: [units, explicit.name, input.itemId]
        },
        {
          sql: writeVariationParts.replace('SELECT ?', 'SELECT (SELECT id FROM composition_kit_sizes WHERE id = last_insert_rowid() AND kit_item_id = ?)'),
          parameters: [input.itemId, explicit.recipe]
        }
      ])
      if (result.changes === 0) throw new Error('Selecione um produto válido.')
      return
    }

    const statement = await getAsyncDb().prepare(`
      INSERT INTO composition_kit_sizes (kit_item_id, total_units, multiplier, packaging_item_id,
        packaging_override_part_id, packaging_override_quantity)
      SELECT id, ?, ?, ?, ?, ? FROM composition_items WHERE id = ? AND is_product = 1 AND archived = 0 AND ${validPackaging}
      ON CONFLICT(kit_item_id, total_units) DO UPDATE SET
        multiplier = excluded.multiplier, packaging_item_id = excluded.packaging_item_id, commercial = 1,
        packaging_override_part_id = excluded.packaging_override_part_id,
        packaging_override_quantity = excluded.packaging_override_quantity
      WHERE composition_kit_sizes.commercial = 0`)
    const result = await statement.run([
      units, multiplier, packagingId, partId, quantity, input.itemId, packagingId, packagingId, partId, partId, packagingId
    ])
    if (result.changes === 0) throw new Error('Verifique o kit, a embalagem e se o tamanho já existe.')
  }

  async function updateCompositionKitSize(id: number, input: TamanhoKitInput): Promise<void> {
    const { units, multiplier, packagingId, partId, quantity } = kitSizeValues(input)
    const explicit = explicitVariation(input)
    if (explicit) {
      const [result] = await getAsyncDb().batch([
        {
          sql: `UPDATE composition_kit_sizes SET variant_name = ?, total_units = ?, multiplier = 1,
            packaging_item_id = NULL, packaging_override_part_id = NULL, packaging_override_quantity = NULL
            WHERE id = ? AND commercial = 1`,
          parameters: [explicit.name, units, id]
        },
        { sql: 'DELETE FROM composition_size_parts WHERE size_id = ? AND EXISTS (SELECT 1 FROM composition_kit_sizes WHERE id = ? AND commercial = 1)', parameters: [id, id] },
        {
          sql: writeVariationParts.replace('SELECT ?', 'SELECT (SELECT id FROM composition_kit_sizes WHERE id = ? AND commercial = 1)'),
          parameters: [id, explicit.recipe]
        }
      ])
      if (result.changes === 0) throw new Error('A variação não está disponível.')
      return
    }

    const statement = await getAsyncDb().prepare(`
      UPDATE composition_kit_sizes SET total_units = ?, multiplier = ?, packaging_item_id = ?,
        packaging_override_part_id = ?, packaging_override_quantity = ?
      WHERE id = ? AND commercial = 1 AND ${validPackaging}`)
    const result = await statement.run([
      units, multiplier, packagingId, partId, quantity, id, packagingId, packagingId, partId, partId, packagingId
    ])
    if (result.changes === 0) throw new Error('Verifique o tamanho e a composição da embalagem.')
  }

  async function deleteCompositionKitSize(id: number): Promise<void> {
    const statement = await getAsyncDb().prepare('DELETE FROM composition_kit_sizes WHERE id = ?')
    try {
      await statement.run([id])
    } catch (error) {
      throw new Error('Este tamanho já foi usado em um lote e não pode ser removido.', { cause: error })
    }
  }

  async function recordCompositionPurchase(input: {
    itemId: number
    variantId: number | null
    quantidade: number
    valor: number
    frete?: number
    compradoEm?: number
    fornecedor?: string | null
  }): Promise<void> {
    await validateVariant(input.itemId, input.variantId)
    const quantity = positive(input.quantidade, 'Quantidade')
    const total = nonNegative(input.valor, 'Valor')
    const shipping = nonNegative(input.frete ?? 0, 'Frete')
    const key = crypto.randomUUID()
    const when = input.compradoEm ?? Date.now()
    await getAsyncDb().batch([
      {
        sql: `INSERT INTO composition_purchases
          (operation_key, item_id, variant_id, quantity, total, shipping, bought_at, supplier, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        parameters: [key, input.itemId, input.variantId, quantity, total, shipping, when,
          input.fornecedor?.trim() || null, Date.now()]
      },
      {
        sql: `INSERT INTO composition_stock_moves
          (item_id, variant_id, quantity, unit_cost, reason, purchase_id, happened_at)
         VALUES (?, ?, ?, ?, 'COMPRA',
          (SELECT id FROM composition_purchases WHERE operation_key = ?), ?)`,
        parameters: [input.itemId, input.variantId, quantity, (total + shipping) / quantity, key, when]
      }
    ])
  }

  async function deleteCompositionPurchase(id: number): Promise<void> {
    await getAsyncDb().batch([
      { sql: 'DELETE FROM composition_stock_moves WHERE purchase_id = ?', parameters: [id] },
      { sql: 'DELETE FROM composition_purchases WHERE id = ?', parameters: [id] }
    ])
  }

  async function updateCompositionPurchase(id: number, input: {
    itemId: number
    variantId: number | null
    quantidade: number
    valor: number
    frete?: number
    compradoEm?: number
    fornecedor?: string | null
  }): Promise<void> {
    await validateVariant(input.itemId, input.variantId)
    const quantity = positive(input.quantidade, 'Quantidade')
    const total = nonNegative(input.valor, 'Valor')
    const shipping = nonNegative(input.frete ?? 0, 'Frete')
    const when = input.compradoEm ?? Date.now()
    await getAsyncDb().batch([
      {
        sql: `UPDATE composition_purchases SET item_id = ?, variant_id = ?, quantity = ?,
          total = ?, shipping = ?, bought_at = ?, supplier = ? WHERE id = ?`,
        parameters: [input.itemId, input.variantId, quantity, total, shipping, when,
          input.fornecedor?.trim() || null, id]
      },
      {
        sql: `UPDATE composition_stock_moves SET item_id = ?, variant_id = ?, quantity = ?,
          unit_cost = ?, happened_at = ? WHERE purchase_id = ?`,
        parameters: [input.itemId, input.variantId, quantity, (total + shipping) / quantity, when, id]
      }
    ])
  }

  async function adjustCompositionStock(input: {
    itemId: number
    variantId: number | null
    quantidade: number
    observacao?: string | null
  }): Promise<void> {
    await validateVariant(input.itemId, input.variantId)
    if (!Number.isFinite(input.quantidade) || input.quantidade === 0) {
      throw new Error('O ajuste deve ser diferente de zero.')
    }
    const statement = await getAsyncDb().prepare(
      `INSERT INTO composition_stock_moves
        (item_id, variant_id, quantity, reason, happened_at, notes)
       VALUES (?, ?, ?, 'AJUSTE', ?, ?)`
    )
    await statement.run([
      input.itemId, input.variantId, input.quantidade, Date.now(), input.observacao?.trim() || null
    ])
  }

  function findKitSize(sizes: KitSizeRow[], itemId: number, sizeId: number | null | undefined): KitSizeRow | null {
    if (sizeId === null || sizeId === undefined) return null
    const size = sizes.find((candidate) => candidate.id === sizeId && candidate.kit_item_id === itemId)
    if (!size) throw new Error('O tamanho selecionado não pertence a este kit ou está inativo.')
    return size
  }

  async function previewCompositionProduction(
    itemId: number,
    quantity: number,
    kitSizeId?: number | null
  ): Promise<ConsumoProducao[]> {
    positive(quantity, 'Quantidade produzida')
    const core = await loadCore()
    const itemById = new Map(core.itemRows.map((item) => [item.id, item]))
    if (!itemById.has(itemId)) throw new Error('Item produzido não encontrado.')
    const size = findKitSize(core.kitSizes, itemId, kitSizeId)
    const partsByParent = groupParts(core.partRows)
    const required = new Map<number, number>()
    const explode = (id: number, multiplier: number, path: number[], packagingSize?: KitSizeRow): void => {
      if (path.includes(id)) throw new Error('A composição contém um ciclo.')
      const recipe = partsByParent.get(id) ?? []
      const parts = packagingSize ? packagingParts(recipe, packagingSize) : recipe
      if (parts.length === 0) {
        required.set(id, (required.get(id) ?? 0) + multiplier)
        return
      }
      for (const part of parts) {
        if (part.quantity === null) {
          const parent = itemById.get(id)
          const child = itemById.get(part.child_item_id)
          throw new Error(`Informe a quantidade de ${child?.name ?? 'um componente'} em ${parent?.name ?? 'esta composição'} antes de produzir.`)
        }
        explode(part.child_item_id, multiplier * part.quantity, [...path, id])
      }
    }
    if (size && size.variant_name !== null) {
      const recipe = [...(partsByParent.get(itemId) ?? []), ...variationParts(size)]
      for (const part of recipe) {
        if (part.quantity === null) throw new Error('Informe as quantidades da variação antes de produzir.')
        explode(part.child_item_id, quantity * part.quantity, [itemId])
      }
    } else {
      explode(itemId, quantity * (size?.multiplier ?? 1), [])
      if (size?.packaging_item_id != null) explode(size.packaging_item_id, quantity, [], size)
    }
    return [...required].map(([id, amount]) => {
      const item = itemById.get(id)!
      const variants = core.variantRows.filter((variant) => variant.item_id === id)
      const preferred = [...variants].sort((a, b) => b.stock - a.stock)[0]
      const unitCost = materialCost(item, preferred?.average_cost ?? core.averageByItem.get(id))
      return {
        itemId: id,
        itemNome: item.name,
        unidade: item.unit,
        varianteId: preferred?.id ?? null,
        quantidade: round(amount, 3),
        estoque: round(variants.reduce((sum, variant) => sum + variant.stock, 0), 3),
        custoUnitario: unitCost ?? null,
        custoTotal: unitCost === null || unitCost === undefined ? null : round(unitCost * amount)
      }
    }).sort((a, b) => a.itemNome.localeCompare(b.itemNome, 'pt-BR'))
  }

  async function createCompositionProductionLot(input: {
    itemId: number
    variantId?: number | null
    kitSizeId?: number | null
    quantidade: number
    produzidoEm?: number
    observacao?: string | null
    consumos: { itemId: number; variantId: number | null; quantidade: number }[]
  }): Promise<void> {
    const quantity = positive(input.quantidade, 'Quantidade produzida')
    if (input.consumos.length === 0) throw new Error('Informe ao menos um material consumido.')
    const core = await loadCore()
    const itemById = new Map(core.itemRows.map((item) => [item.id, item]))
    const variantById = new Map(core.variantRows.map((variant) => [variant.id, variant]))
    const target = itemById.get(input.itemId)
    if (!target) throw new Error('Item produzido não encontrado.')
    const targetVariantId = input.variantId ?? core.variantRows.find((variant) => variant.item_id === input.itemId)?.id ?? null
    if (targetVariantId !== null && variantById.get(targetVariantId)?.item_id !== input.itemId) {
      throw new Error('A versão selecionada não pertence ao item informado.')
    }
    const kitSize = findKitSize(core.kitSizes, input.itemId, input.kitSizeId)
    if (core.kitSizes.some((size) => size.kit_item_id === target.id) && !kitSize) throw new Error('Selecione o tamanho do kit produzido.')
    const normalized = input.consumos.map((consumption) => {
      const item = itemById.get(consumption.itemId)
      if (!item) throw new Error('Material consumido não encontrado.')
      const amount = positive(consumption.quantidade, `Quantidade de ${item.name}`)
      const variant = consumption.variantId === null ? undefined : variantById.get(consumption.variantId)
      if (consumption.variantId !== null && variant?.item_id !== item.id) throw new Error('A variante não pertence ao material informado.')
      const unitCost = materialCost(item, variant?.average_cost ?? core.averageByItem.get(item.id))
      if (unitCost === null || unitCost === undefined) {
        throw new Error(`Cadastre uma compra ou custo de referência para ${item.name} antes de produzir.`)
      }
      return { ...consumption, quantidade: amount, unitCost, totalCost: round(unitCost * amount) }
    })
    const actualTotal = round(normalized.reduce((sum, item) => sum + item.totalCost, 0))
    const partsByParent = groupParts(core.partRows)
    const costs = calculateCosts(itemById, partsByParent, core.averageByItem)
    const estimatedUnit = (kitSize ? kitSizeCost(kitSize, costs, itemById, partsByParent).custoEstimado : costs.get(target.id)?.value) ?? 0
    const key = crypto.randomUUID()
    const producedAt = input.produzidoEm ?? Date.now()
    const statements: { sql: string; parameters: unknown[] }[] = [{
      sql: `INSERT INTO composition_production_lots
        (operation_key, item_id, variant_id, kit_size_id, quantity, estimated_unit_cost, actual_total_cost, produced_at, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      parameters: [key, input.itemId, targetVariantId, kitSize?.id ?? null, quantity, estimatedUnit, actualTotal, producedAt,
        input.observacao?.trim() || null, Date.now()]
    }]
    for (const consumption of normalized) {
      statements.push({
        sql: `INSERT INTO composition_lot_consumptions
          (lot_id, item_id, variant_id, quantity, unit_cost, total_cost)
         VALUES ((SELECT id FROM composition_production_lots WHERE operation_key = ?), ?, ?, ?, ?, ?)`,
        parameters: [key, consumption.itemId, consumption.variantId, consumption.quantidade,
          consumption.unitCost, consumption.totalCost]
      })
      statements.push({
        sql: `INSERT INTO composition_stock_moves
          (item_id, variant_id, quantity, unit_cost, reason, lot_id, happened_at)
         VALUES (?, ?, ?, ?, 'PRODUCAO_CONSUMO',
          (SELECT id FROM composition_production_lots WHERE operation_key = ?), ?)`,
        parameters: [consumption.itemId, consumption.variantId, -consumption.quantidade,
          consumption.unitCost, key, producedAt]
      })
    }
    if (target.stock_controlled === 1) {
      statements.push({
        sql: `INSERT INTO composition_stock_moves
          (item_id, variant_id, quantity, unit_cost, reason, lot_id, happened_at)
         VALUES (?, ?, ?, ?, 'PRODUCAO_ENTRADA',
          (SELECT id FROM composition_production_lots WHERE operation_key = ?), ?)`,
        parameters: [input.itemId, targetVariantId, quantity, actualTotal / quantity, key, producedAt]
      })
    }
    await getAsyncDb().batch(statements)
  }

  return {
    compositionCommercialCatalog,
    compositionPricingOptions,
    commercialCompositionDetail,
    compositionSummary,
    createCompositionItem,
    updateCompositionItem,
    deleteCompositionItem,
    setCompositionPart,
    removeCompositionPart,
    createCompositionVariant,
    updateCompositionVariant,
    deleteCompositionVariant,
    createCompositionKitSize,
    updateCompositionKitSize,
    deleteCompositionKitSize,
    recordCompositionPurchase,
    deleteCompositionPurchase,
    updateCompositionPurchase,
    adjustCompositionStock,
    previewCompositionProduction,
    createCompositionProductionLot,
  }
}
