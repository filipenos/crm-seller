import { useState } from 'react'
import type { OrderDay } from '../types'
import DashboardPage from './WebDashboardPage'
import ProducaoPage from '../../renderer/src/pages/ProducaoPage'
import ShopeePricingPage from '../../renderer/src/pages/ShopeePricingPage'
import ProdutosPage from '../../renderer/src/pages/ProdutosPage'
import { api } from './api'
import { CompositionApiContext } from '../../renderer/src/composition-api'
import { composition } from './composition-api'
import type { ShopeePricingStart } from '@shared/shopee-pricing/simulation'
import WebOrdersPage from './WebOrdersPage'
import ManagementReportPage from './WebManagementReportPage'

type Page = 'dashboard' | 'orders' | 'composition' | 'products' | 'pricing' | 'report'

export default function WebApp(): React.JSX.Element {
  const [page, setPage] = useState<Page>('dashboard')
  const [initialPricing, setInitialPricing] = useState<ShopeePricingStart | null>(null)
  const [orderDay, setOrderDay] = useState<OrderDay | null>(null)
  const [ordersBuyer, setOrdersBuyer] = useState<string | null>(null)
  return <CompositionApiContext.Provider value={composition}><div className="app web-app">
    <aside className="sidebar">
      <div className="logo"><span className="logo-icon">📦</span><span>CRM Seller</span></div>
      <nav>
        <button className={page === 'dashboard' ? 'active' : ''} onClick={() => setPage('dashboard')}>Início</button>
        <button className={page === 'orders' ? 'active' : ''} onClick={() => { setOrdersBuyer(null); setOrderDay(null); setPage('orders') }}>Pedidos</button>
        <button className={page === 'products' ? 'active' : ''} onClick={() => setPage('products')}>Produtos</button>
        <button className={page === 'pricing' ? 'active' : ''} onClick={() => {
          setInitialPricing(null)
          setPage('pricing')
        }}>Preço Shopee</button>
        <button className={page === 'composition' ? 'active' : ''} onClick={() => setPage('composition')}>Composição</button>
        <button className={page === 'report' ? 'active' : ''} onClick={() => setPage('report')}>Relatório</button>
      </nav>
      <div className="sidebar-footer"><small>Dados sincronizados pelo aplicativo desktop</small></div>
    </aside>
    <main className="content">
      {page === 'dashboard' && <DashboardPage onOpenDay={(group, date) => {
        setOrdersBuyer(null)
        setOrderDay({ group, date })
        setPage('orders')
      }} />}
      {page === 'orders' && <WebOrdersPage initialBuyerUsername={ordersBuyer} orderDay={orderDay} clearOrderDay={() => setOrderDay(null)} />}
      {page === 'composition' && <ProducaoPage dataVersion={0} />}
      {page === 'products' && <ProdutosPage dataVersion={0} carregarCatalogo={api.web.products}
        onSimularShopee={(cenario) => { setInitialPricing(cenario); setPage('pricing') }} />}
      {page === 'pricing' && <ShopeePricingPage inicio={initialPricing} />}
      {page === 'report' && <ManagementReportPage onOpenBuyer={(username) => { setOrdersBuyer(username); setOrderDay(null); setPage('orders') }} />}
    </main>
  </div></CompositionApiContext.Provider>
}
