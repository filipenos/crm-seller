const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const UNIT_COST = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 6 })

export function formatCompositionCost(value: number | null): string {
  if (value === null) return '—'
  if (value === 0 || Math.abs(value) >= 1) return BRL.format(value)
  return UNIT_COST.format(value)
}
