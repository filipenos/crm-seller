import type { Produto } from '../../shared/types'
import type { MetricaPainel, Order, OrderDay, OrderCounts, OrderTab, Painel, PainelOffsets, PeriodoRelatorio, RelatorioGerencial, SerieMensal } from '../types'

async function get<T>(path: string): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin' })
  const body = await response.json() as T | { error?: string }
  if (!response.ok) throw new Error('error' in (body as object) ? (body as { error?: string }).error : 'Não foi possível carregar os dados.')
  return body as T
}

export const api = {
  painel: {
    resumo: (offsets: PainelOffsets): Promise<Painel> =>
      get(`/api/dashboard?vendas=${offsets.vendas}&previstas=${offsets.previstas}&etiquetas=${offsets.etiquetas}`),
    serie: (metric: MetricaPainel, year: number, month: number): Promise<SerieMensal> =>
      get(`/api/dashboard/series?metric=${encodeURIComponent(metric)}&year=${year}&month=${month}`)
  },
  relatorio: {
    gerencial: (period: PeriodoRelatorio): Promise<RelatorioGerencial> =>
      get(`/api/report?start=${encodeURIComponent(period.inicio)}&end=${encodeURIComponent(period.fim)}`)
  },
  web: {
    products: (): Promise<Produto[]> => get('/api/products'),
    orders: (tab: OrderTab | 'TODOS', search: string, limit: number, buyerUsername?: string | null, day?: OrderDay | null): Promise<{ orders: Order[]; counts: OrderCounts }> =>
      get(`/api/orders?tab=${encodeURIComponent(tab)}&search=${encodeURIComponent(search)}&limit=${limit}${buyerUsername ? `&buyer=${encodeURIComponent(buyerUsername)}` : ''}${day ? `&day=${encodeURIComponent(day.date)}&group=${encodeURIComponent(day.group)}` : ''}`)
  }
}
