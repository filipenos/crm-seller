import { useCompositionApi } from '../composition-api'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { parsePricingValue } from '@shared/pricing'
import { todayInBrazil } from '@shared/shopee-pricing/domain/default-rules'
import { DEFAULT_SHOPEE_MARGIN, simulateShopeeMargins } from '@shared/shopee-pricing/simulation'
import type {
  CatalogoComercialComposicao, DetalheComposicaoComercial, LinhaComposicaoComercial,
  OpcaoPrecificacao
} from '@shared/types'
import { ShopeePricingTable } from './ShopeePricingTable'

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const PERCENT = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 2 })
const QUANTITY = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 6 })

export default function CommercialComposition({ dataVersion, onVerProduto }: {
  dataVersion: number
  onVerProduto: (id: number) => void
}): React.JSX.Element {
  const compositionApi = useCompositionApi()
  const [catalogo, setCatalogo] = useState<CatalogoComercialComposicao | null>(null)
  const [produto, setProduto] = useState<number | null>(null)
  const [painel, setPainel] = useState<OpcaoPrecificacao | null>(null)
  const [erro, setErro] = useState(false)
  const [tentativa, setTentativa] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const titulo = useRef<HTMLHeadingElement>(null)
  const retornarFoco = useRef(false)

  useEffect(() => {
    let ativo = true
    void compositionApi.catalogoComercial().then(
      (data) => { if (ativo) setCatalogo(data) },
      () => { if (ativo) setErro(true) }
    )
    return () => { ativo = false }
  }, [dataVersion, tentativa])

  useEffect(() => {
    if (painel && dialog.current && !dialog.current.open) dialog.current.showModal()
  }, [painel])

  useEffect(() => {
    if (!retornarFoco.current) return
    titulo.current?.focus()
    retornarFoco.current = false
  }, [produto])

  if (erro) return <div className="aviso alerta section-toolbar">
    <span role="alert">Não foi possível carregar os produtos à venda.</span>
    <button className="botao" onClick={() => { setErro(false); setTentativa(tentativa + 1) }}>Tentar novamente</button>
  </div>
  if (catalogo === null) return <div className="empty loading-indicator" role="status">Carregando produtos à venda…</div>
  const opcoes = catalogo.opcoes.filter((item) => item.produtoTipo === 'PRODUTO')

  const produtos = new Map<number, OpcaoPrecificacao[]>()
  for (const item of opcoes) {
    const tamanhos = produtos.get(item.produtoId) ?? []
    tamanhos.push(item)
    produtos.set(item.produtoId, tamanhos)
  }
  const tamanhos = produto === null ? undefined : produtos.get(produto)
  const navegar = (id: number | null): void => {
    retornarFoco.current = true
    setProduto(id)
  }

  if (!tamanhos) {
    return (
      <section className="cost-card commercial-catalog" aria-labelledby="commercial-catalog-title">
        <header className="section-toolbar">
          <h2 id="commercial-catalog-title" ref={titulo} tabIndex={-1}>Produtos à venda</h2>
        </header>
        {opcoes.length === 0 && <p className="empty">Cadastre um item do tipo Produto em Componentes.</p>}
        <ul className="commercial-product-list">
          {[...produtos].map(([id, itens]) => {
            const quantidade = itens.filter((item) => item.tamanho).length
            return <li key={id}>
              <button className="botao commercial-product" onClick={() => navegar(id)}>
                <strong>{itens[0].produtoNome}</strong>
                <span className="muted">{quantidade} {quantidade === 1 ? 'variação' : 'variações'}</span>
                <span className="commercial-chevron" aria-hidden="true">›</span>
              </button>
            </li>
          })}
        </ul>
      </section>
    )
  }

  return (
    <section className="cost-card commercial-catalog" aria-labelledby="commercial-catalog-title">
      <header className="section-toolbar">
        <h2 id="commercial-catalog-title" ref={titulo} tabIndex={-1}>{tamanhos[0].produtoNome}</h2>
        <div className="commercial-size-actions">
          <button className="botao" onClick={() => onVerProduto(tamanhos[0].produtoId)}>Abrir montagem</button>
          <button className="botao" onClick={() => navegar(null)}>Voltar aos produtos</button>
        </div>
      </header>
      {!tamanhos[0].tamanho && (
        <p className="empty">Cadastre a primeira variação na montagem do produto.</p>
      )}
      {tamanhos.some((item) => item.envioPorPedido) && catalogo.envioPorPedido && (
        <div className="cost-preview">
          <span>Envio por pedido</span>
          <strong>{catalogo.envioPorPedido.custoEstimado === null ? 'Pendente'
            : `${catalogo.envioPorPedido.custoIncompleto ? 'A partir de ' : ''}${BRL.format(catalogo.envioPorPedido.custoEstimado)}`}</strong>
          <small>1 saco envelope e 1 etiqueta de envio para o pedido inteiro.</small>
        </div>
      )}
      {tamanhos[0].tamanho && (
        <CommercialPriceTable key={tamanhos[0].produtoId} itens={tamanhos} onVerComposicao={setPainel} />
      )}
      {painel && (
        <dialog className="drawer drawer-largo pricing-drawer commercial-pricing-drawer" ref={dialog}
          aria-labelledby="commercial-kit-title" onClose={() => setPainel(null)}>
          <header className="drawer-header">
            <div><h2 id="commercial-kit-title">{painel.nome}</h2>
              <p className="muted">Composição</p></div>
            <button className="close-btn alert-close" aria-label="Fechar" onClick={() => dialog.current?.close()}>×</button>
          </header>
          <KitComposition kit={painel} />
        </dialog>
      )}
    </section>
  )
}

function CommercialPriceTable({ itens, onVerComposicao }: {
  itens: OpcaoPrecificacao[]
  onVerComposicao: (item: OpcaoPrecificacao) => void
}): React.JSX.Element {
  const [margem, setMargem] = useState(DEFAULT_SHOPEE_MARGIN)
  const [desconto, setDesconto] = useState('0')
  const [erro, setErro] = useState<string | null>(null)
  const [aplicado, setAplicado] = useState<{ margem: number; desconto: number; data: string } | null>(null)
  const precos = useMemo(() => aplicado
    ? simulateShopeeMargins(itens, {
      value: aplicado.margem,
      discountPercent: aplicado.desconto,
      context: { sellerType: 'cnpj' },
      rulesConfig: { effectiveDate: aplicado.data }
    })
    : new Map(), [aplicado, itens])

  const simular = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const margemPercentual = parsePricingValue(margem)
    const descontoPercentual = desconto.trim() === '' ? 0 : parsePricingValue(desconto)
    if (!(margemPercentual >= 0 && margemPercentual < 100)) {
      setErro('Informe uma margem entre 0% e 99,99%.')
      return
    }
    if (!(descontoPercentual >= 0 && descontoPercentual < 100)) {
      setErro('Informe um desconto entre 0% e 99,99%.')
      return
    }
    setErro(null)
    setAplicado({ margem: margemPercentual / 100, desconto: descontoPercentual / 100, data: todayInBrazil() })
  }

  return (
    <>
      <form className="cost-form-grid commercial-price-form" aria-label="Simulação das variações" onSubmit={simular}>
        <label>Margem desejada (%)
          <input inputMode="decimal" value={margem} onChange={(event) => setMargem(event.target.value)} />
        </label>
        <label>Desconto do anúncio (%)
          <input inputMode="decimal" value={desconto} onChange={(event) => setDesconto(event.target.value)} />
        </label>
        <button className="botao primario" type="submit">Simular</button>
      </form>
      {erro && <p className="aviso alerta" role="alert">{erro}</p>}
      {aplicado && <p className="muted small" role="status">
        Margem de {PERCENT.format(aplicado.margem)} · Desconto de {PERCENT.format(aplicado.desconto)}
      </p>}
      <ShopeePricingTable itens={itens} precos={precos} colunaItem="Variação"
        nomeItem={(item) => item.tamanho?.nome ?? item.nome} mostrarVenda incluirEnvio
        renderAcao={(item) => (
          <button className="botao" aria-label={`Ver composição de ${item.nome}`}
            onClick={() => onVerComposicao(item)}>Ver composição</button>
        )} />
    </>
  )
}

function KitComposition({ kit }: { kit: OpcaoPrecificacao }): React.JSX.Element {
  const compositionApi = useCompositionApi()
  const [detalhe, setDetalhe] = useState<DetalheComposicaoComercial | null>(null)
  const [erro, setErro] = useState(false)
  const [tentativa, setTentativa] = useState(0)

  useEffect(() => {
    let ativo = true
    void compositionApi.detalheComercial(kit.id).then(
      (data) => { if (ativo) setDetalhe(data) },
      () => { if (ativo) setErro(true) }
    )
    return () => { ativo = false }
  }, [kit.id, tentativa])

  if (erro) return <div className="aviso alerta section-toolbar">
    <span role="alert">Não foi possível carregar a composição.</span>
    <button className="botao" onClick={() => { setErro(false); setTentativa(tentativa + 1) }}>Tentar novamente</button>
  </div>
  if (!detalhe) return <p role="status" className="loading-indicator">Carregando composição…</p>

  return (
    <>
      <section>
        <h3>{detalhe.itensComuns ? 'Itens da variação' : kit.totalUnidades > 1 ? 'Peças do kit' : 'Composição da peça'}</h3>
        <KitCompositionList linhas={detalhe.pecas} />
      </section>
      {!!detalhe.itensComuns?.length && (
        <section><h3>Itens do produto</h3><KitCompositionList linhas={detalhe.itensComuns} /></section>
      )}
      {detalhe.embalagem.length > 0 && (
        <section><h3>Embalagem do kit</h3><KitCompositionList linhas={detalhe.embalagem} /></section>
      )}
      {detalhe.envioPorPedido.length > 0 && (
        <section><h3>Envio por pedido</h3><KitCompositionList linhas={detalhe.envioPorPedido} /></section>
      )}
    </>
  )
}

function KitCompositionList({ linhas }: { linhas: LinhaComposicaoComercial[] }): React.JSX.Element {
  return (
    <ul className="composition-tree">
      {linhas.map((linha) => {
        const unidade = linha.quantidade === 1 ? linha.unidade
          : linha.unidade === 'folha' ? 'folhas' : linha.unidade === 'aplicação' ? 'aplicações' : linha.unidade
        const rotulo = <>{linha.nome} <span className="muted">
          · {linha.quantidade === null ? 'quantidade pendente' : `${QUANTITY.format(linha.quantidade)} ${unidade}`}
        </span></>
        return (
          <li key={linha.itemId}>
            {linha.partes.length ? (
              <details className="pricing-details">
                <summary>{rotulo}</summary>
                <p className="muted small">Para montar 1 unidade</p>
                <KitCompositionList linhas={linha.partes} />
              </details>
            ) : rotulo}
          </li>
        )
      })}
    </ul>
  )
}
