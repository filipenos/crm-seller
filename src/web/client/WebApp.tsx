import { useEffect, useRef, useState } from 'react'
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

const pages = {
  dashboard: 'Início',
  orders: 'Pedidos',
  products: 'Produtos',
  pricing: 'Preço Shopee',
  composition: 'Composição',
  report: 'Relatório'
} as const

type Page = keyof typeof pages

export default function WebApp(): React.JSX.Element {
  const [page, setPage] = useState<Page>('dashboard')
  const [initialPricing, setInitialPricing] = useState<ShopeePricingStart | null>(null)
  const [orderDay, setOrderDay] = useState<OrderDay | null>(null)
  const [ordersBuyer, setOrdersBuyer] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuToggle = useRef<HTMLButtonElement>(null)
  const content = useRef<HTMLElement>(null)
  const focusContent = useRef(false)

  const navigate = (next: Page): void => {
    setMenuOpen(false)
    if (next === page) {
      if (menuOpen) menuToggle.current?.focus()
      return
    }
    focusContent.current = true
    setPage(next)
  }

  const navigateFromMenu = (next: Page): void => {
    if (next === 'orders') {
      setOrdersBuyer(null)
      setOrderDay(null)
    }
    if (next === 'pricing') setInitialPricing(null)
    navigate(next)
  }

  useEffect(() => {
    content.current?.scrollTo(0, 0)
    window.scrollTo(0, 0)
    if (focusContent.current) content.current?.focus({ preventScroll: true })
    focusContent.current = false
  }, [page])

  return <CompositionApiContext.Provider value={composition}><div className="app web-app">
    <aside className="sidebar" onKeyDown={(event) => {
      if (event.key === 'Escape' && menuOpen) {
        setMenuOpen(false)
        menuToggle.current?.focus()
      }
    }}>
      <div className="web-navigation-header">
        <div className="logo"><span className="logo-icon" aria-hidden="true">📦</span><span>CRM Seller</span></div>
        <button className="web-menu-toggle" ref={menuToggle} type="button" aria-expanded={menuOpen}
          aria-controls="web-navigation" onClick={() => setMenuOpen(!menuOpen)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d={menuOpen ? 'M6 6l12 12M18 6L6 18' : 'M4 6h16M4 12h16M4 18h16'} />
          </svg>
          Menu
        </button>
      </div>
      <nav id="web-navigation" aria-label="Menu principal" data-open={menuOpen}>
        {(Object.keys(pages) as Page[]).map((item) => (
          <button key={item} type="button" className={page === item ? 'active' : ''}
            aria-current={page === item ? 'page' : undefined} onClick={() => navigateFromMenu(item)}>{pages[item]}</button>
        ))}
      </nav>
      <div className="sidebar-footer"><small>Dados sincronizados pelo aplicativo desktop</small></div>
    </aside>
    <main className="content" ref={content} tabIndex={-1}>
      {page === 'dashboard' && <DashboardPage onOpenDay={(group, date) => {
        setOrdersBuyer(null)
        setOrderDay({ group, date })
        navigate('orders')
      }} />}
      {page === 'orders' && <WebOrdersPage initialBuyerUsername={ordersBuyer} orderDay={orderDay} clearOrderDay={() => setOrderDay(null)} />}
      {page === 'composition' && <ProducaoPage dataVersion={0} />}
      {page === 'products' && <ProdutosPage dataVersion={0} carregarCatalogo={api.web.products}
        onSimularShopee={(cenario) => { setInitialPricing(cenario); navigate('pricing') }} />}
      {page === 'pricing' && <ShopeePricingPage inicio={initialPricing} />}
      {page === 'report' && <ManagementReportPage onOpenBuyer={(username) => { setOrdersBuyer(username); setOrderDay(null); navigate('orders') }} />}
    </main>
  </div></CompositionApiContext.Provider>
}
