import type { Order as DesktopOrder, OrderItem as DesktopOrderItem } from '../shared/types'
export { ORDER_TABS, MAIN_TABS, ORDER_TAB_LABELS, calcularPercentualTaxas } from '../shared/types'
export type { MetricaPainel, OrderCounts, OrderTab, SerieMensal, TabCounts } from '../shared/types'

export interface Order extends Omit<DesktopOrder, 'items'> {
  createdAtVerified: boolean
  labelGeneratedAt: number | null
  dispatchedAt: number | null
  postedAt: number | null
  collectedAt: number | null
  items: (DesktopOrderItem & { templateKey: string | null; lacos: number | null })[]
}

export interface Painel {
  vendasRecentes: DiaPainel[]
  postagensPrevistas: DiaPainel[]
  etiquetasRecentes: DiaPainel[]
  /** Pedidos a enviar sem prazo de postagem informado pela Shopee. */
  semPrazoPostagem: number
}

export interface PainelOffsets {
  /** Deslocamento em dias da janela de sete dias de cada faixa. */
  vendas: number
  previstas: number
  etiquetas: number
}

export interface DiaPainel {
  /** Data civil em America/Sao_Paulo, YYYY-MM-DD. */
  data: string
  pedidos: number
  total: number
  liquido: number
  semValorLiquido: number
}

export interface PeriodoRelatorio {
  inicio: string
  fim: string
}

export interface RelatorioDia {
  data: string
  pedidos: number
  cancelados: number
  faturado: number
  liquido: number
  despachados: number
  recebimentos: number
  recebido: number
  ads: number | null
}

export interface RelatorioGerencial {
  periodo: PeriodoRelatorio
  datasPendentes: { pedidos: number; cancelados: number }
  recorrentes: { usuario: string; pedidosPeriodo: number; pedidosTotal: number }[]
  cancelamentos: { pedidos: number; valor: number; semExtrato: number }
  vendas: {
    pedidos: number
    brutoProdutos: number
    cupons: number
    faturado: number
    liquido: number
    semLiquido: number
    semExtrato: number
    taxas: number
    caixas: number
    lacos: number
  }
  movimento: {
    etiquetas: number
    despachados: number
    entregues: number
    recebimentos: number
    recebido: number
  }
  coberturaLogistica: {
    semEtiqueta: number
    semPostagem: number
    semEntrega: number
  }
  ads: {
    diasComDados: number
    diasNoPeriodo: number
    sincronizadoEm: number | null
    investimento: number
    vendasAtribuidas: number
    pedidosAtribuidos: number
    impressoes: number
    cliques: number
    roas: number | null
    liquidoMenosAds: number | null
  }
  pendenciasAtuais: {
    aEnviar: number
    aEntregar: number
    aReceber: number
    valorAReceber: number
  }
  dias: RelatorioDia[]
}


export interface OrderDay {
  group: keyof PainelOffsets
  date: string
}
