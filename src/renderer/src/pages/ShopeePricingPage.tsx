import { useState } from 'react'
import { parsePricingValue } from '@shared/pricing'
import { getCommissionRules, todayInBrazil } from '@shared/shopee-pricing/domain/default-rules'
import type { CalculationWarning, CommissionRules, PaymentMethod, SellerType } from '@shared/shopee-pricing/domain/types'
import { formatCurrency as money, formatPercent as percent } from '@shared/shopee-pricing/lib/money'
import type { CommissionServiceConfig } from '@shared/shopee-pricing/services/commission-service'
import { DEFAULT_SHOPEE_MARGIN, simulateShopee, type ShopeeMode, type ShopeePricingStart, type ShopeeSimulation } from '@shared/shopee-pricing/simulation'

const modes: Record<ShopeeMode, { tab: string; field: string }> = {
  price: { tab: 'Tenho um preço', field: 'Preço do anúncio (R$)' },
  net: { tab: 'Quero receber líquido', field: 'Líquido desejado (R$)' },
  sale: { tab: 'Quero vender por um valor', field: 'Preço de venda desejado (R$)' },
  margin: { tab: 'Quero uma margem', field: 'Margem desejada (%)' },
  profit: { tab: 'Quero um lucro por kit', field: 'Lucro desejado (R$)' }
}

const warnings: Record<CalculationWarning, string> = {
  'rounding-not-reconciled': 'Arredondamento estimado. Confira os centavos no extrato da Shopee.',
  'cpf-low-price-unverified': 'A taxa regressiva para itens baratos no CPF é uma aproximação.',
  'pix-rate-assumed': 'Foi aplicado o subsídio Pix máximo da faixa.',
  'campaign-pix-base-unverified': 'A base da campanha com Pix é estimada.',
  'coupon-commission-base-unverified': 'A base de comissão após cupom é estimada.',
  'order-coupon-allocation-unverified': 'O rateio do cupom é estimado.',
  'custom-rules': 'Esta simulação usa parâmetros personalizados.'
}

function dateLabel(value: string): string {
  return value.split('-').reverse().join('/')
}

function range(min: number, max: number | null): string {
  return max === null ? `A partir de ${money(min)}` : `${money(min)} a ${money(max)}`
}

function numeric(value: string): number {
  return value.trim() === '' ? 0 : parsePricingValue(value)
}

export default function ShopeePricingPage({ inicio }: { inicio: ShopeePricingStart | null }): React.JSX.Element {
  return <ShopeePricingCalculator inicio={inicio} />
}

export function ShopeePricingCalculator({ inicio, compacto = false }: {
  inicio: ShopeePricingStart | null
  compacto?: boolean
}): React.JSX.Element {
  const kit = inicio?.kit
  const [mode, setMode] = useState<ShopeeMode>(kit?.custoEstimado != null ? 'margin' : 'price')
  const [form, setForm] = useState({
    price: '', net: '', sale: '', profit: '', margin: inicio?.margem ?? DEFAULT_SHOPEE_MARGIN,
    productionCost: '', extraCost: inicio?.despesas ?? '0',
    seller: inicio?.context.sellerType ?? 'cnpj' as SellerType,
    payment: inicio?.context.paymentMethod ?? 'card_or_boleto' as PaymentMethod,
    orders: String(inicio?.context.ordersLast90Days ?? 0),
    campaign: inicio?.context.includeCampaignExtra ?? false, coupon: false, couponMin: '30', couponRate: '3', couponMax: '3',
    discount: '0', couponTreatment: 'compensate' as 'compensate' | 'absorb',
    date: todayInBrazil(), campaignRate: '', cpfExtra: '', cpfThreshold: '',
    cnpjLowPrice: '', cpfLowPrice: ''
  })

  const field = (name: Exclude<keyof typeof form, 'campaign' | 'coupon'>, label: string): React.JSX.Element => (
    <label>{label}
      <input inputMode="decimal" value={form[name]} onChange={(event) =>
        setForm((previous) => ({ ...previous, [name]: event.target.value }))} />
    </label>
  )
  const renderConditions = (): React.JSX.Element => (
    <>
      <label>Tipo de vendedor
        <select value={form.seller} onChange={(event) =>
          setForm({ ...form, seller: event.target.value as SellerType })}>
          <option value="cnpj">CNPJ</option><option value="cpf">CPF</option>
        </select>
      </label>
      <label>Forma de pagamento
        <select value={form.payment} onChange={(event) =>
          setForm({ ...form, payment: event.target.value as PaymentMethod })}>
          <option value="card_or_boleto">Cartão ou boleto</option><option value="pix">Pix</option>
        </select>
      </label>
      {form.seller === 'cpf' && field('orders', 'Pedidos nos últimos 90 dias')}
    </>
  )

  let result: ShopeeSimulation | null = null
  let rules: CommissionRules | null = null
  let error: string | null = null
  const kitCost = kit?.custoEstimado
  const shippingCost = kit?.envioPorPedido?.custoEstimado ?? 0
  const productionCost = kitCost ?? parsePricingValue(form.productionCost)
  const cost = productionCost + shippingCost + numeric(form.extraCost)
  const needsCost = mode === 'margin' || mode === 'profit'
  const ready = form[mode].trim() !== '' && (!needsCost || kitCost != null || (!compacto && form.productionCost.trim() !== ''))
  try {
    rules = getCommissionRules(form.date)
    const config: CommissionServiceConfig = {
      effectiveDate: form.date,
      ...(form.campaignRate.trim() && { campaignExtraRate: numeric(form.campaignRate) / 100 }),
      ...(form.cpfExtra.trim() && { cpfExtraFee: numeric(form.cpfExtra) }),
      ...(form.cpfThreshold.trim() && { cpfExtraOrdersThreshold90d: numeric(form.cpfThreshold) }),
      ...(form.cnpjLowPrice.trim() && { cnpjLowPriceThreshold: numeric(form.cnpjLowPrice) }),
      ...(form.cpfLowPrice.trim() && { cpfLowPriceThreshold: numeric(form.cpfLowPrice) })
    }
    rules = { ...rules, ...config }
    if (ready) {
      const value = parsePricingValue(form[mode])
      result = simulateShopee({
        mode, value: mode === 'margin' ? value / 100 : value,
        discountPercent: mode === 'price' && !compacto ? 0 : numeric(form.discount) / 100,
        couponTreatment: form.couponTreatment, rulesConfig: config,
        productionCost: Number.isFinite(cost) ? cost : undefined,
        context: {
          sellerType: form.seller, paymentMethod: form.payment,
          ordersLast90Days: form.seller === 'cpf' ? numeric(form.orders) : 0,
          includeCampaignExtra: form.campaign,
          storeCoupon: form.coupon ? {
            minPrice: numeric(form.couponMin), rate: numeric(form.couponRate) / 100,
            maxDiscount: form.couponMax.trim() ? numeric(form.couponMax) : undefined
          } : undefined
        }
      })
    }
  } catch (reason) {
    error = reason instanceof Error ? reason.message : 'Revise os dados da simulação.'
  }

  const outcome = result?.current
  const policy = outcome?.audit.policyVersion ?? (
    form.date >= '2026-10-01' ? '2026-10-01' : form.date >= '2026-04-23' ? '2026-04-23' : '2026-03-01'
  )
  const pendencias = kit ? [...new Set([...kit.pendencias, ...(kit.envioPorPedido?.pendencias ?? [])])] : []
  const partial = kit?.custoIncompleto === true || kit?.envioPorPedido?.custoIncompleto === true
  const displayedModes = (Object.keys(modes) as ShopeeMode[]).filter((key) => compacto || key !== 'profit')

  return (
    <div className={compacto ? 'shopee-calculator compacto' : 'page shopee-calculator'}>
      {!compacto && <header className="page-header"><h1>Preço Shopee</h1></header>}
      <div className="costs-layout">
        <section className="cost-card">
          <div className="section-toolbar">
            {!compacto && <h3>{kit?.nome ?? 'Simulador Shopee'}</h3>}
            {rules && <span className="muted">Política de {dateLabel(policy)}</span>}
          </div>
          {!compacto && (
            <div className="abas" role="group" aria-label="Modo de cálculo">
              {displayedModes.map((key) => (
                <button key={key} className={mode === key ? 'ativa' : ''} aria-pressed={mode === key}
                  onClick={() => setMode(key)}>{modes[key].tab}</button>
              ))}
            </div>
          )}
          <div className="cost-form-grid">
            {compacto && <label>Como calcular
              <select value={mode} onChange={(event) => setMode(event.target.value as ShopeeMode)}>
                {displayedModes.map((key) => <option key={key} value={key} disabled={kitCost == null && (key === 'margin' || key === 'profit')}>
                  {modes[key].tab}
                </option>)}
              </select>
            </label>}
            {field(mode, modes[mode].field)}
            {!compacto && renderConditions()}
            {(compacto || mode !== 'price') && field('discount', 'Desconto da promoção (%)')}
            {(compacto || needsCost) && kitCost != null && <label>Custo do kit<output>{money(kitCost)}</output></label>}
            {kit?.envioPorPedido && <label>Envio (1 pedido)<output>
              {kit.envioPorPedido.custoEstimado === null ? 'Pendente' : money(shippingCost)}
            </output></label>}
            {!compacto && needsCost && kitCost == null && field('productionCost', 'Custo de produção (R$)')}
            {!compacto && needsCost && field('extraCost', 'Despesas adicionais (R$)')}
          </div>
          {compacto && <details className="pricing-details shopee-calculator-conditions">
              <summary>Condições da venda</summary>
              <div className="cost-form-grid">
                {field('extraCost', 'Despesas adicionais (R$)')}
                {renderConditions()}
              </div>
            </details>}
          <div className="form-linha shopee-pricing-checks">
            <label><input type="checkbox" checked={form.campaign}
              onChange={(event) => setForm({ ...form, campaign: event.target.checked })} /> Campanha de Destaque</label>
            <label><input type="checkbox" checked={form.coupon}
              onChange={(event) => setForm({ ...form, coupon: event.target.checked })} /> Cupom da loja</label>
          </div>
          {form.coupon && (
            <div className="cost-form-grid">
              {field('couponRate', 'Cupom (%)')}
              {field('couponMin', 'Mínimo para o cupom (R$)')}
              {field('couponMax', 'Teto do cupom (R$)')}
              {(mode === 'net' || mode === 'sale') && <label>Como tratar o cupom?
                <select value={form.couponTreatment} onChange={(event) =>
                  setForm({ ...form, couponTreatment: event.target.value === 'absorb' ? 'absorb' : 'compensate' })}>
                  <option value="compensate">Compensar no preço</option>
                  <option value="absorb">Absorver o cupom</option>
                </select>
              </label>}
            </div>
          )}
          {partial && (
            <details className="aviso alerta pricing-details">
              <summary>Custo parcial · {pendencias.length} pendências</summary>
              <p className="small">{pendencias.join(', ')}.</p>
            </details>
          )}
          {error && <p className="aviso alerta" role="alert">{error}</p>}
          {outcome && result && (
            <div className="shopee-pricing-result">
              <div className="cost-summary-grid" role="status">
                <div className="cost-summary"><span>{partial && needsCost ? 'Preço sugerido parcial' : 'Preço de cadastro'}</span>
                  <strong>{money(result.fullPrice)}</strong></div>
                {compacto && <div className="cost-summary"><span>Preço após desconto</span>
                  <strong>{money(outcome.finalBuyerPrice)}</strong></div>}
                <div className="cost-summary"><span>Comissão Shopee</span><strong>{money(outcome.commissionAmount)}</strong></div>
                <div className="cost-summary"><span>Líquido estimado</span><strong>{money(outcome.netAmount)}</strong></div>
                {result.profit !== undefined &&
                  <div className="cost-summary"><span>{partial ? 'Lucro parcial' : 'Lucro estimado'}</span>
                    <strong>{money(result.profit)}</strong>
                    {result.margin !== undefined && <small>{percent(result.margin)} sobre a venda</small>}
                  </div>}
              </div>
              {result.suggestion && (
                <div className="cost-preview">
                  <span>Preço menor com líquido maior</span><strong>{money(result.suggestion.suggestedPrice)}</strong>
                  <small>Líquido de {money(result.suggestion.outcome.netAmount)}.</small>
                </div>
              )}
              {mode === 'sale' && result.exact === false && (
                <p className="muted small">O preço de cadastro indicado é o menor que atinge ou supera sua meta.</p>
              )}
              <details className="pricing-details">
                <summary>Detalhes do cálculo</summary>
                <dl className="cost-preview shopee-pricing-breakdown">
                  <dt>Preço após promoção</dt><dd>{money(outcome.discountedPrice)}</dd>
                  <dt>Desconto do cupom</dt><dd>{money(outcome.couponDiscountAmount)}</dd>
                  <dt>Venda após cupom</dt><dd>{money(outcome.finalBuyerPrice)}</dd>
                  <dt>Comissão base</dt><dd>{money(outcome.baseCommissionAmount)}</dd>
                  <dt>Taxa de campanha</dt><dd>{money(outcome.campaignExtraAmount)}</dd>
                  <dt>Subsídio Pix</dt><dd>{money(outcome.pixSubsidyAmount)}</dd>
                </dl>
                <ul className="shopee-pricing-warnings muted small">
                  {outcome.audit.warnings.map((warning) => <li key={warning}>{warnings[warning]}</li>)}
                </ul>
              </details>
            </div>
          )}
        </section>
        <section className="cost-card shopee-pricing-rules">
          <details className="pricing-details">
            <summary>Faixas da Shopee e parâmetros da política</summary>
            {rules && <div className="table-scroll">
              <table className="tabela">
                <thead><tr><th>Faixa de venda</th><th className="num">Comissão (%)</th>
                  <th className="num">Taxa fixa</th><th className="num">Subsídio Pix</th></tr></thead>
                <tbody>{rules.brackets.map((item) => (
                  <tr key={item.min} className={outcome && outcome.finalBuyerPrice >= item.min &&
                    (item.max === null || outcome.finalBuyerPrice <= item.max) ? 'linha-alerta' : undefined}>
                    <td>{range(item.min, item.max)}</td>
                    <td className="num">{percent(item.percentageRate)}</td>
                    <td className="num">{money(item.fixedFee)}</td>
                    <td className="num">{item.pixSubsidyRate === 0.08 ? 'Até ' : ''}{percent(item.pixSubsidyRate)}</td>
                  </tr>
                ))}</tbody>
              </table>
              <p className="small muted">
                Itens baratos têm regra própria. Limite no CNPJ: {money(rules.cnpjLowPriceThreshold)}. No CPF: {money(rules.cpfLowPriceThreshold)}.
                Adicional CPF de {money(rules.cpfExtraFee)} acima de {rules.cpfExtraOrdersThreshold90d} pedidos em 90 dias.
              </p>
            </div>}
            <div className="cost-form-grid">
              <label>Data da política<input type="date" value={form.date}
                onChange={(event) => setForm({ ...form, date: event.target.value })} /></label>
              {field('campaignRate', 'Taxa de campanha personalizada (%)')}
              {field('cpfExtra', 'Adicional CPF personalizado (R$)')}
              {field('cpfThreshold', 'Limite de pedidos CPF')}
              {field('cnpjLowPrice', 'Limite de item barato CNPJ (R$)')}
              {field('cpfLowPrice', 'Limite de item barato CPF (R$)')}
            </div>
          </details>
        </section>
      </div>
    </div>
  )
}
