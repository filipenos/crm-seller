import type { ReactNode } from 'react'
import type { MarginPriceResults } from '@shared/shopee-pricing/simulation'
import type { OpcaoPrecificacao } from '@shared/types'

export const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
export const UNIT_COST = new Intl.NumberFormat('pt-BR', {
  style: 'currency', currency: 'BRL', maximumFractionDigits: 4
})

export function formatCost(value: number | null, format = BRL): string {
  return value === null ? '—' : format.format(value)
}

export function ShopeePricingTable({
  itens, precos, avulsas = false, colunaItem = avulsas ? 'Peça' : 'Kit', nomeItem = (item) => item.nome,
  renderAcao, mostrarVenda = false, incluirEnvio = false
}: {
  itens: readonly OpcaoPrecificacao[]
  precos: MarginPriceResults
  avulsas?: boolean
  colunaItem?: string
  nomeItem?: (item: OpcaoPrecificacao) => string
  renderAcao: (item: OpcaoPrecificacao) => ReactNode
  mostrarVenda?: boolean
  incluirEnvio?: boolean
}): React.JSX.Element {
  return (
    <div className="table-scroll">
      <table className="tabela pricing-table web-card-table" role="table">
        <thead>
          <tr>
            <th scope="col">{colunaItem}</th>
            {avulsas ? <th scope="col" className="num">Custo por peça</th> : (
              <>
                <th scope="col" className="num">Preço de cadastro</th>
                <th scope="col" className="num">Taxa Shopee</th>
                <th scope="col" className="num" title="Repasse estimado da Shopee por kit">Líquido a receber</th>
                <th scope="col" className="num">Custo do kit</th>
                <th scope="col" className="num" title="Líquido a receber menos o custo do kit">Lucro estimado</th>
              </>
            )}
            <th scope="col" className="num">Ação</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {itens.map((item) => {
            const preco = precos.get(item.id)
            const simulacao = preco && 'fullPrice' in preco ? preco : null
            return <tr key={item.id} role="row">
              <td role="cell" className="web-card-title">
                {nomeItem(item)}
                {(item.custoIncompleto || (!avulsas && item.envioPorPedido?.custoIncompleto)) && <small className="tag suave pricing-status">
                  {item.custoEstimado === null ? 'Pendente' : 'Parcial'}
                </small>}
              </td>
              {avulsas ? (
                <td role="cell" className="num" data-label="Custo por peça"><strong>{formatCost(item.custoEstimado, UNIT_COST)}</strong></td>
              ) : (
                <>
                  <td role="cell" className="num" data-label="Preço de cadastro">
                    {preco && 'erro' in preco
                      ? <span className="muted" title={preco.erro}>Indisponível</span>
                      : <strong>{formatCost(simulacao?.fullPrice ?? null)}</strong>}
                    {mostrarVenda && simulacao && simulacao.fullPrice !== simulacao.current.finalBuyerPrice && (
                      <div className="muted small">Venda {formatCost(simulacao.current.finalBuyerPrice)}</div>
                    )}
                  </td>
                  <td role="cell" className="num" data-label="Taxa Shopee">
                    {formatCost(simulacao?.current.commissionAmount ?? null)}
                    {simulacao && simulacao.current.pixSubsidyAmount > 0 && (
                      <div className="muted small">Subsídio Pix: {formatCost(simulacao.current.pixSubsidyAmount)}</div>
                    )}
                  </td>
                  <td role="cell" className="num" data-label="Líquido a receber">{formatCost(simulacao?.current.netAmount ?? null)}</td>
                  <td role="cell" className="num" data-label="Custo do kit"><strong>{formatCost(item.custoEstimado === null ? null
                    : item.custoEstimado + (incluirEnvio ? item.envioPorPedido?.custoEstimado ?? 0 : 0))}</strong></td>
                  <td role="cell" className="num" data-label="Lucro estimado">{formatCost(simulacao?.profit ?? null)}</td>
                </>
              )}
              <td role="cell" className="num web-card-wide web-card-action">
                {renderAcao(item)}
              </td>
            </tr>
          })}
        </tbody>
      </table>
    </div>
  )
}
