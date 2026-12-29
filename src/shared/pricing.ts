interface PricingInput {
  custoComposicao: number
  custoAdicional: number
  taxaFixa: number
  taxaPercentual: number
  margemDesejada: number
  precoVenda: number | null
}

export function parsePricingValue(value: string): number {
  const trimmed = value.trim()
  if (!/^\d+(?:[.,]\d{0,2})?$/.test(trimmed)) return NaN
  return Number(trimmed.replace(',', '.'))
}

export function calculatePricing(input: PricingInput): {
  precoEquilibrio: number
  precoSugerido: number
  lucroEstimado: number | null
  margemEstimada: number | null
} | null {
  const { custoComposicao, custoAdicional, taxaFixa, taxaPercentual, margemDesejada, precoVenda } = input
  const values = [custoComposicao, custoAdicional, taxaFixa, taxaPercentual, margemDesejada]
  if (values.some((value) => !Number.isFinite(value) || value < 0)) return null
  if (precoVenda !== null && (!Number.isFinite(precoVenda) || precoVenda <= 0)) return null

  const taxa = Math.round(taxaPercentual * 100)
  const margem = Math.round(margemDesejada * 100)
  const proporcaoLiquida = 10_000 - taxa
  const proporcaoDisponivel = proporcaoLiquida - margem
  if (proporcaoDisponivel <= 0) return null

  // Calcule com a precisão da composição antes de arredondar o preço para centavos.
  const custo = Math.round(custoComposicao * 1_000_000)
    + Math.round(custoAdicional * 100) * 10_000 + Math.round(taxaFixa * 100) * 10_000
  if (!Number.isSafeInteger(custo)) return null
  const precoEquilibrio = Math.ceil(custo / proporcaoLiquida) / 100
  const precoSugerido = Math.max(1, Math.ceil(custo / proporcaoDisponivel)) / 100
  const lucroEstimado = precoVenda === null ? null
    : precoVenda * (proporcaoLiquida / 10_000) - custo / 1_000_000

  return {
    precoEquilibrio,
    precoSugerido,
    lucroEstimado,
    margemEstimada: precoVenda !== null && lucroEstimado !== null ? lucroEstimado / precoVenda : null
  }
}
