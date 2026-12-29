// Motor importado do Meu Preço Shopee (https://github.com/filipenos/meu-preco-shopee/tree/fd992b5c0cf371e538c588ca3bbf739af44aaa21/src).
// A busca por margem reutiliza os limites de faixa e cupons do motor original.
import { assertFiniteNumber, fromCents, toCents } from './lib/money'
import { validateRate } from './lib/discount'
import type { CommissionServiceConfig } from './services/commission-service'
import { calculateFullPriceFromTargetNet } from './services/full-price-from-target-net-service'
import { compareLowerPrices, type LowerPriceSuggestion } from './services/lower-price-service'
import { createPricingEngine, type PricingContext, type PricingEvaluation } from './services/pricing-engine'
import { calculateTargetSalePrice } from './services/target-sale-price-service'
import type { OpcaoPrecificacao } from '../types'

export type ShopeeMode = 'price' | 'net' | 'sale' | 'margin' | 'profit'

export const DEFAULT_SHOPEE_MARGIN = '50'

export interface ShopeePricingStart {
  kit: OpcaoPrecificacao
  margem: string
  despesas: string
  context: PricingContext
}

export interface ShopeeSimulationInput {
  mode: ShopeeMode
  value: number
  discountPercent: number
  couponTreatment: 'compensate' | 'absorb'
  context: PricingContext
  rulesConfig: CommissionServiceConfig
  productionCost?: number
}

export interface ShopeeSimulation {
  fullPrice: number
  current: PricingEvaluation
  suggestion?: LowerPriceSuggestion | null
  exact?: boolean
  profit?: number
  margin?: number
}

export type MarginPriceResults = ReadonlyMap<string, ShopeeSimulation | { erro: string }>

export function simulateShopeeMargins(
  options: readonly OpcaoPrecificacao[],
  input: Pick<ShopeeSimulationInput, 'value' | 'discountPercent' | 'context' | 'rulesConfig'>
): MarginPriceResults {
  const results = new Map<string, ShopeeSimulation | { erro: string }>()
  for (const item of options) {
    if (item.custoEstimado === null) continue
    try {
      results.set(item.id, simulateShopee({
        ...input, mode: 'margin', couponTreatment: 'compensate',
        productionCost: item.custoEstimado + (item.envioPorPedido?.custoEstimado ?? 0)
      }))
    } catch (error) {
      results.set(item.id, { erro: error instanceof Error ? error.message : 'Não foi possível calcular o preço.' })
    }
  }
  return results
}

export function simulateShopee(input: ShopeeSimulationInput): ShopeeSimulation {
  const { mode, value, discountPercent, couponTreatment, context, rulesConfig } = input
  const withProfit = (result: ShopeeSimulation): ShopeeSimulation => {
    if (input.productionCost === undefined) return result
    const profit = result.current.netAmount - input.productionCost
    const gross = result.current.finalBuyerPrice
    return { ...result, profit, margin: gross > 0 ? profit / gross : undefined }
  }
  if (mode === 'price') {
    return withProfit({ fullPrice: value, ...compareLowerPrices({ fullPrice: value, discountPercent, context, rulesConfig }) })
  }
  if (mode === 'sale') {
    return withProfit(calculateTargetSalePrice({ targetPrice: value, discountPercent, couponTreatment, context, rulesConfig }))
  }
  if (mode === 'net') {
    const [result] = calculateFullPriceFromTargetNet({
      context, rulesConfig, couponTreatment,
      items: [{ variationName: 'Item', targetNet: value, discountPercent }]
    })
    if (result.status === 'target-too-low') throw new Error('Informe um valor líquido maior que zero.')
    if (result.status === 'target-too-high') throw new Error('Não foi possível atingir o líquido informado.')
    return withProfit({ fullPrice: result.requiredFullPrice, current: result })
  }

  const cost = input.productionCost ?? NaN
  assertFiniteNumber(cost, 'Custo de produção', 0, 100_000_000)
  const margin = mode === 'margin' ? value : 0
  if (mode === 'profit') assertFiniteNumber(value, 'Lucro desejado', 0, 100_000_000)
  else assertFiniteNumber(margin, 'Margem desejada', 0, 0.9999)
  const discount = validateRate(discountPercent)
  const engine = createPricingEngine(context, rulesConfig)
  const costMicros = Math.round(cost * 1_000_000)
  const targetCents = Math.floor(costMicros / 10_000) + (mode === 'profit' ? toCents(value) : 0)
  const price = engine.findPrice(discount, targetCents, undefined, 1, {
    marginRate: margin, fractionalCostUnits: (costMicros % 10_000) * 100
  })
  if (price === undefined) throw new Error('Não foi possível atingir a meta com o desconto informado.')
  return withProfit({ fullPrice: fromCents(price), current: engine.evaluate(price, discount) })
}
