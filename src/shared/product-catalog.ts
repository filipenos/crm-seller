import type { AsyncDatabase } from './turso-database'
import type { Produto } from './types'

interface ProdutoRow {
  item_id: string
  name: string
  image_url: string | null
  price: number | null
  stock: number | null
  active: number | null
  line_id: number | null
  linha: string | null
  synced_at: number | null
  variacoes: number
  pedidos: number
  caixas: number | null
  vendas: number | null
  ultimo: number | null
}

/** Lista e calcula custos em lote, sem o N+1 da implementação legada. */
export async function listProductCatalog(db: AsyncDatabase): Promise<Produto[]> {
  const [productRows, recipeRows, itemRows, costRows, lineRows] = await db.queryBatch([
    { sql: `WITH vendas AS (
      SELECT i.item_id, COUNT(DISTINCT i.order_sn) AS pedidos,
             SUM(i.pecas * i.quantity) AS caixas, SUM(o.total_amount) AS vendas,
             MAX(o.created_at_shopee) AS ultimo
        FROM order_items i JOIN orders o ON o.order_sn = i.order_sn
       WHERE i.item_id IS NOT NULL AND o.tab != 'CANCELADO' GROUP BY i.item_id
    ), variacoes AS (
      SELECT item_id, COUNT(*) AS variacoes FROM product_variations GROUP BY item_id
    )
    SELECT p.item_id, p.name, p.image_url, p.price, p.stock, p.active, p.line_id,
           l.name AS linha, p.synced_at, COALESCE(vr.variacoes, 0) AS variacoes,
           COALESCE(v.pedidos, 0) AS pedidos, v.caixas, v.vendas, v.ultimo
      FROM products p LEFT JOIN production_lines l ON l.id = p.line_id
      LEFT JOIN vendas v ON v.item_id = p.item_id
      LEFT JOIN variacoes vr ON vr.item_id = p.item_id
     ORDER BY pedidos DESC, p.name` },
    { sql: 'SELECT id, line_id, kind, yields FROM recipes' },
    { sql: 'SELECT recipe_id, supply_id, child_recipe_id, quantity FROM recipe_items' },
    { sql: `SELECT v.supply_id,
      CASE WHEN SUM(p.quantity) > 0 THEN SUM(p.total + p.shipping) / SUM(p.quantity) END AS custo
      FROM supply_variants v LEFT JOIN purchases p ON p.variant_id = v.id GROUP BY v.supply_id` },
    { sql: 'SELECT id FROM production_lines ORDER BY is_default DESC, id LIMIT 1' }
  ])
  const rows = productRows as ProdutoRow[]
  const recipes = recipeRows as { id: number; line_id: number | null; kind: string; yields: number }[]
  const items = itemRows as { recipe_id: number; supply_id: number | null; child_recipe_id: number | null; quantity: number | null }[]
  const costs = costRows as { supply_id: number; custo: number | null }[]
  const defaultLine = lineRows[0] as { id: number } | undefined

  const recipeById = new Map(recipes.map((recipe) => [recipe.id, recipe]))
  const itemsByRecipe = new Map<number, typeof items>()
  for (const item of items) {
    const list = itemsByRecipe.get(item.recipe_id) ?? []
    list.push(item)
    itemsByRecipe.set(item.recipe_id, list)
  }
  const costBySupply = new Map(costs.map((cost) => [cost.supply_id, cost.custo]))
  const recipeCost = (id: number, path: number[] = []): number => {
    if (path.includes(id)) return 0
    let total = 0
    for (const item of itemsByRecipe.get(id) ?? []) {
      if (item.quantity === null) continue
      if (item.supply_id !== null) total += (costBySupply.get(item.supply_id) ?? 0) * item.quantity
      else if (item.child_recipe_id !== null) {
        const child = recipeById.get(item.child_recipe_id)
        total += recipeCost(item.child_recipe_id, [...path, id]) / Math.max(1, child?.yields ?? 1) * item.quantity
      }
    }
    return total
  }
  const productCost = (lineId: number | null): number | null => {
    const resolved = lineId ?? defaultLine?.id ?? null
    if (resolved === null) return null
    const boxes = recipes.filter((recipe) => recipe.line_id === resolved && recipe.kind === 'CAIXA')
    if (boxes.length === 0) return null
    return Number((boxes.reduce((sum, box) => sum + recipeCost(box.id), 0) / boxes.length).toFixed(4))
  }

  return rows.map((r) => ({
    itemId: r.item_id, nome: r.name, imagemUrl: r.image_url, preco: r.price,
    estoqueShopee: r.stock, ativo: r.active === null ? null : r.active === 1,
    linhaId: r.line_id, linhaNome: r.linha, sincronizadoEm: r.synced_at,
    variacoes: r.variacoes, pedidos: r.pedidos, caixasVendidas: r.caixas ?? 0,
    vendas: Number((r.vendas ?? 0).toFixed(2)), ultimoPedidoEm: r.ultimo,
    custoPorCaixa: productCost(r.line_id)
  }))
}
