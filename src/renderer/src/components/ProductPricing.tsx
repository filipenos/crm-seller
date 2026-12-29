import { useCompositionApi } from '../composition-api'
import { useEffect, useMemo, useRef, useState } from 'react'
import { parsePricingValue } from '@shared/pricing'
import { todayInBrazil } from '@shared/shopee-pricing/domain/default-rules'
import type { PaymentMethod, SellerType } from '@shared/shopee-pricing/domain/types'
import { toCents } from '@shared/shopee-pricing/lib/money'
import { createPricingEngine, type PricingContext } from '@shared/shopee-pricing/services/pricing-engine'
import { DEFAULT_SHOPEE_MARGIN, simulateShopee, simulateShopeeMargins, type ShopeePricingStart } from '@shared/shopee-pricing/simulation'
import type { OpcaoPrecificacao } from '@shared/types'
import { BRL, formatCost, ShopeePricingTable, UNIT_COST } from './ShopeePricingTable'

const PERCENT = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 2 })

export default function ProductPricing({ onSimularShopee }: {
  onSimularShopee: (cenario: ShopeePricingStart) => void
}): React.JSX.Element {
  const compositionApi = useCompositionApi()
  const [opcoes, setOpcoes] = useState<OpcaoPrecificacao[] | null>(null)
  const [erro, setErro] = useState(false)
  const [tentativa, setTentativa] = useState(0)
  const [selecionada, setSelecionada] = useState<OpcaoPrecificacao | null>(null)
  const [verAvulsas, setVerAvulsas] = useState(false)
  const [campos, setCampos] = useState({ custoAdicional: '0', margemDesejada: DEFAULT_SHOPEE_MARGIN, precoVenda: '' })
  const [perfil, setPerfil] = useState({
    sellerType: 'cnpj' as SellerType, orders: '0', paymentMethod: 'card_or_boleto' as PaymentMethod, campaign: false
  })
  const [rulesConfig] = useState(() => ({ effectiveDate: todayInBrazil() }))
  const margem = parsePricingValue(campos.margemDesejada)
  const context = useMemo<PricingContext>(() => ({
    sellerType: perfil.sellerType,
    paymentMethod: perfil.paymentMethod,
    ordersLast90Days: perfil.sellerType === 'cpf' ? parsePricingValue(perfil.orders) : 0,
    includeCampaignExtra: perfil.campaign
  }), [perfil])
  const condicoesValidas = margem >= 0 && margem < 100 && Number.isSafeInteger(context.ordersLast90Days)
  const precos = useMemo(() => condicoesValidas
    ? simulateShopeeMargins((opcoes ?? []).filter((item) => item.totalUnidades > 1), {
      value: margem / 100, discountPercent: 0, context, rulesConfig
    })
    : new Map(), [condicoesValidas, context, margem, opcoes, rulesConfig])

  useEffect(() => {
    let ativo = true
    void compositionApi.opcoesPrecificacao().then(
      (resultado) => { if (ativo) setOpcoes(resultado) },
      () => { if (ativo) setErro(true) }
    )
    return () => { ativo = false }
  }, [tentativa])

  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (selecionada && dialog.current && !dialog.current.open) dialog.current.showModal()
  }, [selecionada])

  if (erro) {
    return <div className="aviso alerta section-toolbar">
      <span role="alert">Não foi possível carregar os custos da composição.</span>
      <button className="botao" onClick={() => { setErro(false); setTentativa(tentativa + 1) }}>Tentar novamente</button>
    </div>
  }
  if (opcoes === null) return <div className="empty loading-indicator" role="status">Carregando custos…</div>
  if (opcoes.length === 0) return <p className="empty">Marque um item como vendável na aba Composição.</p>

  const kits = opcoes.filter((item) => item.totalUnidades > 1)
  const avulsas = opcoes.filter((item) => item.totalUnidades === 1)
  const mostrarAvulsas = verAvulsas || kits.length === 0
  const custo = selecionada?.custoEstimado ?? null
  const parcial = selecionada?.custoIncompleto !== false || selecionada.envioPorPedido?.custoIncompleto === true
  const pendencias = selecionada
    ? [...new Set([...selecionada.pendencias, ...(selecionada.envioPorPedido?.pendencias ?? [])])] : []
  const producao = custo === null ? null
    : custo + (selecionada?.envioPorPedido?.custoEstimado ?? 0) + parsePricingValue(campos.custoAdicional)
  let resultado: ReturnType<typeof simulateShopee> | null = null
  let precoEquilibrio: number | null = null
  let comparacao: { lucro: number; margem: number } | null = null
  let erroSimulacao: string | null = null
  if (producao !== null && condicoesValidas) {
    try {
      const calculo = {
        mode: 'margin' as const, discountPercent: 0, couponTreatment: 'compensate' as const,
        context, rulesConfig, productionCost: producao
      }
      resultado = simulateShopee({ ...calculo, value: margem / 100 })
      precoEquilibrio = margem === 0 ? resultado.fullPrice : simulateShopee({ ...calculo, value: 0 }).fullPrice
      if (campos.precoVenda.trim()) {
        const preco = parsePricingValue(campos.precoVenda)
        if (!(preco > 0)) throw new Error('Informe um preço de venda maior que zero.')
        const liquido = createPricingEngine(context, rulesConfig).evaluate(toCents(preco), 0).netAmount
        comparacao = { lucro: liquido - producao, margem: (liquido - producao) / preco }
      }
    } catch (error) {
      erroSimulacao = error instanceof Error ? error.message : 'Revise os valores da simulação.'
    }
  }

  const campo = (nome: keyof typeof campos, rotulo: string): React.JSX.Element => (
    <label>
      {rotulo}
      <input inputMode="decimal" value={campos[nome]}
        onChange={(event) => setCampos({ ...campos, [nome]: event.target.value })} />
    </label>
  )

  return (
    <section className="cost-card" aria-label="Custos de produção">
      {kits.length > 0 && avulsas.length > 0 && (
        <div className="status-tabs" role="group" aria-label="Tipo de composição">
          <button className={mostrarAvulsas ? '' : 'active'} aria-pressed={!mostrarAvulsas}
            onClick={() => setVerAvulsas(false)}>Kits</button>
          <button className={mostrarAvulsas ? 'active' : ''} aria-pressed={mostrarAvulsas}
            onClick={() => setVerAvulsas(true)}>Peças avulsas</button>
        </div>
      )}
      {!mostrarAvulsas && (
        <>
          <div className="cost-form-grid kit-pricing-fields">
            {campo('margemDesejada', 'Margem desejada (%)')}
            <label>Tipo de vendedor
              <select value={perfil.sellerType} onChange={(event) =>
                setPerfil({ ...perfil, sellerType: event.target.value === 'cpf' ? 'cpf' : 'cnpj' })}>
                <option value="cnpj">CNPJ</option><option value="cpf">CPF</option>
              </select>
            </label>
            {perfil.sellerType === 'cpf' && <label>Pedidos em 90 dias
              <input inputMode="numeric" value={perfil.orders} onChange={(event) =>
                setPerfil({ ...perfil, orders: event.target.value })} />
            </label>}
          </div>
          <details className="kit-pricing-conditions pricing-details">
            <summary>Condições da venda</summary>
            <div className="form-linha">
              <label>Pagamento <select value={perfil.paymentMethod} onChange={(event) =>
                setPerfil({ ...perfil, paymentMethod: event.target.value === 'pix' ? 'pix' : 'card_or_boleto' })}>
                <option value="card_or_boleto">Cartão ou boleto</option><option value="pix">Pix</option>
              </select></label>
              <label><input type="checkbox" checked={perfil.campaign} onChange={(event) =>
                setPerfil({ ...perfil, campaign: event.target.checked })} /> Campanha de Destaque</label>
            </div>
          </details>
          {!condicoesValidas && <p className="aviso alerta" role="status">
            Informe uma margem entre 0% e 99,99% e, para CPF, uma quantidade inteira de pedidos.
          </p>}
        </>
      )}
      <ShopeePricingTable itens={mostrarAvulsas ? avulsas : kits} precos={precos} avulsas={mostrarAvulsas}
        renderAcao={(item) => (
          <button className="botao" aria-label={`Simular preço de ${item.nome}`}
            onClick={() => setSelecionada(item)}>Simular preço</button>
        )} />

      {selecionada && (
        <dialog className="drawer pricing-drawer" ref={dialog} onClose={() => setSelecionada(null)} aria-labelledby="pricing-title">
          <header className="drawer-header">
            <div><h2 id="pricing-title">{selecionada.nome}</h2><p className="muted">Simulador de preço</p></div>
            <button className="close-btn" aria-label="Fechar simulador" onClick={() => dialog.current?.close()}>×</button>
          </header>

          <div className="cost-summary-grid" role="status">
            <div className="cost-summary">
              <span>{parcial ? 'Custo conhecido' : 'Custo de produção'}</span>
              <strong>{formatCost(custo, selecionada.totalUnidades === 1 ? UNIT_COST : BRL)}</strong>
            </div>
            <div className="cost-summary">
              <span>{parcial ? 'Preço sugerido parcial' : 'Preço sugerido'}</span>
              <strong>{formatCost(resultado?.fullPrice ?? null)}</strong>
            </div>
          </div>

          {parcial && (
            <details className="aviso alerta pricing-details">
              <summary>{custo === null ? 'Aguardando custos' : 'Custo parcial'} · {pendencias.length} pendências</summary>
              <p className="small">{pendencias.join(', ')}.</p>
            </details>
          )}

          <div className="cost-form-grid pricing-fields">
            {campo('margemDesejada', 'Margem desejada (%)')}
          </div>
          {custo !== null && (
            <div>
              <button className="botao primario" onClick={() => onSimularShopee({
                kit: selecionada, margem: campos.margemDesejada, despesas: campos.custoAdicional, context
              })}>
                Mais opções de preço Shopee
              </button>
            </div>
          )}
          <details className="pricing-details">
            <summary>Despesas e preço atual</summary>
            <div className="cost-form-grid pricing-fields">
              {campo('custoAdicional', 'Despesas adicionais (R$)')}
              {campo('precoVenda', 'Preço de venda para comparar (R$)')}
            </div>
          </details>

          {custo !== null && (!condicoesValidas || erroSimulacao) && (
            <p className="aviso alerta" role="status">
              {erroSimulacao ?? 'Informe uma margem válida e revise as condições da venda.'}
            </p>
          )}

          {(selecionada.totalUnidades > 1 || resultado) && (
            <details className="pricing-details">
              <summary>Detalhes do cálculo</summary>
              <dl className="cost-preview">
                {selecionada.totalUnidades > 1 && (
                  <>
                    <dt>Peças do kit</dt><dd>{formatCost(selecionada.custoPecas)}</dd>
                    {selecionada.temEmbalagem && (
                      <><dt>Embalagem</dt><dd>{formatCost(selecionada.custoEmbalagem)}</dd></>
                    )}
                    {selecionada.envioPorPedido && (
                      <><dt>Envio (1 pedido)</dt><dd>{formatCost(selecionada.envioPorPedido.custoEstimado)}</dd></>
                    )}
                  </>
                )}
                {resultado && (
                  <><dt>{parcial ? 'Preço de equilíbrio parcial' : 'Preço de equilíbrio'}</dt>
                    <dd>{formatCost(precoEquilibrio)}</dd>
                    <dt>Comissão Shopee no preço sugerido</dt><dd>{formatCost(resultado.current.commissionAmount)}</dd></>
                )}
              </dl>
            </details>
          )}

          {comparacao && (
            <div className="cost-summary" role="status">
              <span>{parcial ? 'Resultado parcial no preço informado' : 'Resultado no preço informado'}</span>
              <strong>{BRL.format(comparacao.lucro)}</strong>
              <small>{PERCENT.format(comparacao.margem)} de margem estimada</small>
            </div>
          )}
        </dialog>
      )}
    </section>
  )
}
