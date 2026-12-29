import { useEffect, useRef, useState } from 'react'
import { calcularPercentualTaxas, MAIN_TABS, ORDER_TAB_LABELS, type Order, type OrderDay, type OrderCounts, type OrderTab } from '../types'
import { api } from './api'

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

export default function WebOrdersPage({ initialBuyerUsername, orderDay, clearOrderDay }: {
  initialBuyerUsername?: string | null
  orderDay: OrderDay | null
  clearOrderDay: () => void
}): React.JSX.Element {
  const [tab, setTab] = useState<OrderTab | 'TODOS'>(initialBuyerUsername || orderDay ? 'TODOS' : 'A_ENVIAR')
  const [buyerUsername, setBuyerUsername] = useState(initialBuyerUsername ?? null)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [orders, setOrders] = useState<Order[]>([])
  const [counts, setCounts] = useState<OrderCounts | null>(null)
  const [selected, setSelected] = useState<Order | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(true)
  const [limit, setLimit] = useState(50)

  useEffect(() => { const timer = setTimeout(() => setQuery(search), 250); return () => clearTimeout(timer) }, [search])
  useEffect(() => {
    let active = true; setLoading(true); setOrders([]); setError(false)
    void api.web.orders(tab, query, limit, buyerUsername, orderDay).then((result) => { if (active) { setOrders(result.orders); setCounts(result.counts) } }).catch(() => { if (active) setError(true) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [tab, query, limit, buyerUsername, orderDay])
  useEffect(() => {
    if (selected && !dialog.current?.open) dialog.current?.showModal()
  }, [selected])
  const total = counts ? MAIN_TABS.reduce((sum, current) => sum + counts.tabs[current], 0) : 0

  return <div className="page orders-page">
    <header className="page-header">
      <h1>Pedidos</h1>
      <input className="search" type="search" aria-label="Buscar pedidos" placeholder="Pedido, cliente, nome ou produto"
        value={search} onChange={(event) => { setSearch(event.target.value); setLimit(50) }} />
    </header>
    {buyerUsername && <div className="orders-buyer-filter">
      <span>Pedidos de <b>{buyerUsername}</b></span>
      <button className="botao" type="button" onClick={() => { setBuyerUsername(null); setTab('A_ENVIAR'); setLimit(50) }}>Limpar filtro</button>
    </div>}
    <div className="status-tabs" aria-label="Situação dos pedidos" role="group">
      <button className={tab === 'TODOS' ? 'active' : ''} aria-pressed={tab === 'TODOS'} onClick={() => setTab('TODOS')}>
        Todos{buyerUsername ? '' : ` (${total})`}
      </button>
      {[...MAIN_TABS, 'CANCELADO' as const].map((value) => (
        <button key={value} className={tab === value ? 'active' : ''} aria-pressed={tab === value} onClick={() => setTab(value)}>
          {value === 'CANCELADO' ? 'Cancelados' : ORDER_TAB_LABELS[value]}{buyerUsername ? '' : ` (${counts?.tabs[value] ?? 0})`}
        </button>
      ))}
    </div>
    {orderDay && <div className="orders-buyer-filter">
      <span>Pedidos de {new Date(orderDay.date + 'T12:00:00-03:00').toLocaleDateString('pt-BR')}</span>
      <button className="botao" onClick={clearOrderDay}>Remover filtro</button>
    </div>}
    {error && <p className="aviso alerta" role="alert">Não foi possível carregar os pedidos.</p>}
    {loading && <div className="empty loading-indicator" role="status">Carregando pedidos…</div>}
    {!loading && !error && orders.length === 0 && <p className="empty">Nenhum pedido encontrado.</p>}
    {orders.length > 0 && <table className="orders-table web-card-table" role="table">
      <thead><tr><th scope="col">Pedido</th><th scope="col">Produto</th><th scope="col">Qtd.</th>
        <th scope="col">Valor pago</th><th scope="col">Recebido</th><th scope="col">Postar até</th><th scope="col">Situação</th></tr></thead>
      <tbody role="rowgroup">{orders.map((order) => {
        const fee = order.recebimento ? calcularPercentualTaxas(order.recebimento) : null
        return <tr key={order.orderSn} role="row" onClick={() => setSelected(order)}>
          <td role="cell" className="web-card-title">
            <button className="web-order-link mono" type="button" aria-label={`Ver pedido ${order.orderSn}`}
              onClick={(event) => { event.stopPropagation(); setSelected(order) }}>{order.orderSn}</button>
            <small className="muted">
              {order.createdAtShopee ? new Date(order.createdAtShopee).toLocaleDateString('pt-BR') : '—'}
              {order.createdAtShopee && !order.createdAtVerified ? ' · data estimada' : ''}
              {order.buyerUsername ? ` · ${order.buyerUsername}` : ''}
            </small>
          </td>
          <td role="cell" className="col-produto web-card-wide">{order.items.map((item) => <div key={item.id}>
            <div className="produto-nome">{item.itemName}</div>
            {item.modelName && <small className="muted">{item.modelName}</small>}
          </div>)}</td>
          <td role="cell" className="num" data-label="Qtd.">{order.items.reduce((sum, item) => sum + item.quantity, 0)}</td>
          <td role="cell" className="num" data-label="Valor pago">{order.totalAmount === null ? '—' : BRL.format(order.totalAmount)}</td>
          <td role="cell" className="num" data-label="Recebido">{order.recebimento?.valorRecebido == null
            ? <span className="muted">Aguardando</span>
            : <>{BRL.format(order.recebimento.valorRecebido)}{fee !== null && <small className="muted block">Taxas {fee}%</small>}</>}</td>
          <td role="cell" data-label="Postar até">{order.shipByDate ? new Date(order.shipByDate).toLocaleDateString('pt-BR') : '—'}</td>
          <td role="cell" className="web-card-wide">
            <span className={`phase-badge ph-${order.tab}`}>{order.shopeeStatus ?? ORDER_TAB_LABELS[order.tab]}</span>
            {order.stageName && <small className="muted block">{order.stageName}</small>}
          </td>
        </tr>
      })}</tbody>
    </table>}
    {!loading && orders.length === limit && <div className="load-more">
      <button onClick={() => setLimit((current) => current + 50)}>Carregar mais pedidos</button>
    </div>}
    {selected && <dialog className="drawer pricing-drawer web-order-drawer" ref={dialog}
      aria-labelledby="web-order-title" onClose={() => setSelected(null)}>
      <header className="drawer-header">
        <div><h2 id="web-order-title" className="mono">{selected.orderSn}</h2>
          <div className="muted">{selected.buyerUsername ?? '—'}</div></div>
        <button className="close-btn" type="button" aria-label="Fechar pedido" onClick={() => dialog.current?.close()}>✕</button>
      </header>
      <section><h3>Situação</h3>
        <span className={`phase-badge big ph-${selected.tab}`}>{selected.shopeeStatus ?? ORDER_TAB_LABELS[selected.tab]}</span>
        {selected.stageName && <p>Etapa de produção: <b>{selected.stageName}</b></p>}
      </section>
      <section><h3>Personalização</h3><p>Nome: <b>{selected.childName || '—'}</b></p>
        <p>{selected.note || 'Sem observações.'}</p>
      </section>
      <section><h3>Itens</h3><ul className="item-list">
        {selected.items.map((item) => <li key={item.id}>
          <b>{item.quantity}x</b> {item.itemName}{item.modelName && <span className="muted"> — {item.modelName}</span>}
        </li>)}
      </ul></section>
      {selected.recebimento && <section><h3>Recebimento</h3>
        <p>Produtos: {selected.recebimento.valorProdutos === null ? '—' : BRL.format(selected.recebimento.valorProdutos)}</p>
        <p>Taxas: {selected.recebimento.totalTaxas === null ? '—' : BRL.format(selected.recebimento.totalTaxas)}</p>
        <p><b>Recebido: {selected.recebimento.valorRecebido === null ? '—' : BRL.format(selected.recebimento.valorRecebido)}</b></p>
      </section>}
    </dialog>}
  </div>
}
