import { useCompositionApi } from '../composition-api'
import { useEffect, useMemo, useState } from 'react'
import {
  TIPO_ITEM_COMPOSICAO_LABELS,
  TIPOS_ITEM_COMPOSICAO,
  UNIDADES,
  type ConsumoProducao,
  type FonteCustoComposicao,
  type ItemComposicao,
  type ResumoComposicao,
  type TipoItemComposicao
} from '@shared/types'
import CommercialComposition from '../components/CommercialComposition'
import { ProductVariations } from '../components/ProductVariations'
import { formatCompositionCost as money } from '../composition-cost'

interface Props { dataVersion: number }
type Tab = 'materiais' | 'componentes' | 'vendas' | 'producao' | 'estoque'
type Run = (action: () => Promise<unknown>) => Promise<boolean>

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const ITEM_LIST_ORDER: Record<TipoItemComposicao, number> = {
  PRODUTO: 0, KIT: 1, COMPONENTE: 2, CAIXA: 3, MATERIA_PRIMA: 4
}
const numeric = (value: string): number => Number(value.replace(',', '.'))
const validPositive = (value: string): boolean => Number.isFinite(numeric(value)) && numeric(value) > 0
const validNonNegative = (value: string): boolean => value.trim() !== '' && Number.isFinite(numeric(value)) && numeric(value) >= 0
const today = (): string => new Date().toISOString().slice(0, 10)

function errorMessage(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : String(reason)
  const clean = message.replace(/^Error invoking remote method '[^']+': Error:\s*/, '')
  if (/fetch failed|connect(?:ion)? timeout|UND_ERR_CONNECT_TIMEOUT/i.test(clean)) {
    return 'Não foi possível conectar ao Turso. Confira a internet e tente novamente.'
  }
  return clean
}

export default function ProducaoPage({ dataVersion }: Props): React.JSX.Element {
  const compositionApi = useCompositionApi()
  const [tab, setTab] = useState<Tab>('materiais')
  const [componenteSelecionado, setComponenteSelecionado] = useState<number | null>(null)
  const [materiaisTab, setMateriaisTab] = useState<'cadastro' | 'compras'>('cadastro')
  const abaComercial = tab === 'vendas'
  const scope = tab === 'materiais' && materiaisTab === 'compras' ? 'compras'
    : tab === 'producao' || tab === 'estoque' ? 'operacao' : 'cadastros'
  const [summary, setSummary] = useState<ResumoComposicao | null>(null)
  const [loading, setLoading] = useState(true)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = async (showLoading = true): Promise<void> => {
    if (showLoading) setLoading(true)
    setError(null)
    try { setSummary(await compositionApi.resumo(scope)) }
    catch (reason) { setError(errorMessage(reason)) }
    finally { if (showLoading) setLoading(false) }
  }
  const run: Run = async (action) => {
    setError(null)
    setWorking(true)
    try {
      try {
        await action()
      } catch (reason) {
        setError(errorMessage(reason))
        return false
      }
      await load(false)
      return true
    } finally {
      setWorking(false)
    }
  }
  useEffect(() => { if (!abaComercial) void load(true) }, [dataVersion, abaComercial, scope])
  useEffect(() => {
    if (!error) return
    const timeout = window.setTimeout(() => setError(null), 8000)
    return () => window.clearTimeout(timeout)
  }, [error])

  return <div className="page composicao-page">
    <header className="page-header"><div><h1>Composição</h1><span className="muted">do material comprado ao kit pronto</span></div></header>
    <div className="abas">
      {([['materiais', 'Matéria-prima'], ['componentes', 'Componentes'], ['vendas', 'À venda'], ['producao', 'Lotes de produção'], ['estoque', 'Estoque']] as [Tab, string][]).map(([value, label]) =>
        <button key={value} className={tab === value ? 'ativa' : ''} onClick={() => { setError(null); setTab(value) }}>{label}</button>)}
    </div>
    {error && <div className="aviso alerta composicao-alerta"><span>{errorMessage(error)}</span><button className="alert-close" aria-label="Fechar aviso" title="Fechar" onClick={() => setError(null)}>×</button></div>}
    {working && <div className="operation-status"><span className="spinner" /> Salvando e atualizando custos…</div>}
    {abaComercial && <CommercialComposition dataVersion={dataVersion} onVerProduto={(id) => {
      setComponenteSelecionado(id)
      setTab('componentes')
    }} />}
    {!abaComercial && loading && <div className="empty loading-indicator">Carregando composição…</div>}
    {tab === 'materiais' && <div className="status-tabs" role="group" aria-label="Matéria-prima">
      <button className={materiaisTab === 'cadastro' ? 'active' : ''} onClick={() => setMateriaisTab('cadastro')}>Insumos</button>
      <button className={materiaisTab === 'compras' ? 'active' : ''} onClick={() => setMateriaisTab('compras')}>Compras</button>
    </div>}
    {!loading && summary && tab === 'materiais' && (materiaisTab === 'cadastro'
      ? <ItemsTab key="materiais" summary={summary} run={run} materiaPrima />
      : <CostsTab summary={summary} run={run} />)}
    {!loading && summary && tab === 'componentes' && <ItemsTab key="componentes" summary={summary} run={run}
      materiaPrima={false} salvando={working} itemInicial={componenteSelecionado} aoSelecionar={setComponenteSelecionado} />}
    {!loading && summary && tab === 'producao' && <ProductionTab summary={summary} run={run} />}
    {!loading && summary && tab === 'estoque' && <StockTab summary={summary} run={run} />}
  </div>
}

function ItemsTab({ summary, run, materiaPrima, salvando, itemInicial, aoSelecionar }: {
  summary: ResumoComposicao
  run: Run
  materiaPrima: boolean
  salvando?: boolean
  itemInicial?: number | null
  aoSelecionar?: (id: number) => void
}): React.JSX.Element {
  const compositionApi = useCompositionApi()
  type ItemForm = { id: number | null; nome: string; tipo: TipoItemComposicao; unidade: string; controlaEstoque: boolean; custoReferencia: string; fonteCusto: FonteCustoComposicao; perdaPercentual: string; observacao: string }
  const emptyForm = (): ItemForm => ({
    id: null, nome: '', tipo: materiaPrima ? 'MATERIA_PRIMA' : 'COMPONENTE', unidade: 'un',
    controlaEstoque: false, custoReferencia: '', fonteCusto: 'BASE',
    perdaPercentual: '0', observacao: ''
  })
  const itens = useMemo(() => summary.itens.filter((item) => (item.tipo === 'MATERIA_PRIMA') === materiaPrima).sort((a, b) =>
    ITEM_LIST_ORDER[a.tipo] - ITEM_LIST_ORDER[b.tipo] || a.nome.localeCompare(b.nome, 'pt-BR')
  ), [summary.itens, materiaPrima])
  const [form, setForm] = useState<ItemForm | null>(null)
  const [attempted, setAttempted] = useState(false)
  const [selectedId, setSelectedId] = useState(itemInicial ?? itens[0]?.id ?? 0)
  const [variantName, setVariantName] = useState('')
  const [editingVariant, setEditingVariant] = useState<{ id: number; nome: string } | null>(null)
  const selected = itens.find((item) => item.id === selectedId) ?? itens[0]
  const selectItem = (id: number): void => {
    setSelectedId(id)
    aoSelecionar?.(id)
    setForm(null)
    setEditingVariant(null)
    setVariantName('')
  }
  const startEdit = (item: ItemComposicao): void => {
    setAttempted(false)
    setForm({ id: item.id,
    nome: item.nome,
    tipo: item.tipo,
    unidade: item.unidade,
    controlaEstoque: item.controlaEstoque,
    custoReferencia: item.custoReferencia === null ? '' : String(item.custoReferencia).replace('.', ','),
    fonteCusto: item.fonteCusto,
    perdaPercentual: String(item.perdaPercentual).replace('.', ','),
      observacao: item.observacao ?? ''
    })
  }
  const save = async (): Promise<void> => {
    setAttempted(true)
    if (!form?.nome.trim() || (form.custoReferencia.trim() !== '' && !Number.isFinite(numeric(form.custoReferencia))) || !Number.isFinite(numeric(form.perdaPercentual))) return
    const input = {
      nome: form.nome,
      tipo: form.tipo,
      unidade: form.unidade,
      controlaEstoque: form.controlaEstoque,
      custoReferencia: form.custoReferencia.trim() ? numeric(form.custoReferencia) : null,
      ...(materiaPrima ? { fonteCusto: form.fonteCusto } : {}),
      perdaPercentual: form.perdaPercentual.trim() ? numeric(form.perdaPercentual) : 0,
      observacao: form.observacao || null
    }
    const id = form.id
    const ok = await run(async () => {
      if (id !== null) return compositionApi.atualizarItem(id, input)
      const newId = await compositionApi.criarItem(input)
      setSelectedId(newId)
      aoSelecionar?.(newId)
    })
    if (ok) { setForm(null); setAttempted(false) }
  }
  const addVariant = async (): Promise<void> => {
    if (!selected || !variantName.trim()) return
    if (await run(() => compositionApi.criarVariante(selected.id, variantName))) setVariantName('')
  }
  return <div className="cadastro-layout">
    <section>
      <div className="section-toolbar"><h3>{materiaPrima ? 'Insumos' : 'Componentes'}</h3><button className="primario" onClick={() => { setAttempted(false); setForm(emptyForm()) }}>{materiaPrima ? 'Novo insumo' : 'Novo componente'}</button></div>
      <div className="composicao-lista">{itens.map((item) => <button key={item.id} className={selected?.id === item.id ? 'selecionado' : ''} onClick={() => selectItem(item.id)}><span><b>{item.nome}</b><small>{TIPO_ITEM_COMPOSICAO_LABELS[item.tipo]} · {item.unidade}</small></span><span>{money(item.custoEstimado)}</span></button>)}</div>
    </section>
    <section className="composicao-detalhe">
      {form ? <><h3>{form.id === null ? materiaPrima ? 'Novo insumo' : 'Novo componente' : 'Editar cadastro'}</h3><div className="crud-form">
        <label><span className="required">Nome</span><input className={attempted && !form.nome.trim() ? 'invalid' : ''} value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} />{attempted && !form.nome.trim() && <span className="field-error">Informe o nome.</span>}</label>
        {!materiaPrima && <label><span className="required">Tipo</span><select value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value as TipoItemComposicao })}>{TIPOS_ITEM_COMPOSICAO.filter((kind) => kind !== 'MATERIA_PRIMA').map((kind) => <option key={kind} value={kind}>{TIPO_ITEM_COMPOSICAO_LABELS[kind]}</option>)}</select></label>}
        <label><span className="required">Unidade de consumo</span><select value={form.unidade} onChange={(e) => setForm({ ...form, unidade: e.target.value })}>{UNIDADES.map((unit) => <option key={unit}>{unit}</option>)}</select></label>
        <label>Valor base por {form.unidade}<input inputMode="decimal" value={form.custoReferencia}
          onChange={(e) => setForm({ ...form, custoReferencia: e.target.value })} /></label>
        {materiaPrima ? <label>Custo usado na receita
          <select value={form.fonteCusto} onChange={(e) => setForm({
            ...form, fonteCusto: e.target.value === 'MEDIA' ? 'MEDIA' : 'BASE'
          })}>
            <option value="BASE">Valor base</option>
            <option value="MEDIA">Média das compras</option>
          </select>
        </label> : <label>Perda estimada (%)<input inputMode="decimal" value={form.perdaPercentual}
          onChange={(e) => setForm({ ...form, perdaPercentual: e.target.value })} /></label>}
        <label className="full">Observações<textarea value={form.observacao} onChange={(e) => setForm({ ...form, observacao: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={form.controlaEstoque} onChange={(e) => setForm({ ...form, controlaEstoque: e.target.checked })} /> Controlar estoque</label>
      </div><div className="form-actions"><button className="primario" onClick={() => void save()}>Salvar item</button><button onClick={() => setForm(null)}>Cancelar</button></div></> : selected ? <>
        <div className="section-toolbar"><div><h3>{selected.nome}</h3><p className="muted">{TIPO_ITEM_COMPOSICAO_LABELS[selected.tipo]} · controlado em {selected.unidade}</p></div><div><button onClick={() => startEdit(selected)}>Editar item</button> <button className="apagar" onClick={() => { if (window.confirm(`Remover "${selected.nome}"? Ele também será retirado das estruturas em que aparece.`)) void run(() => compositionApi.removerItem(selected.id)) }}>Remover</button></div></div>
        {selected.tipo !== 'PRODUTO' && <dl className="item-details">
          <div><dt>{materiaPrima ? 'Custo atual' : 'Custo da receita'}</dt>
            <dd>{selected.custoEstimado === null ? 'Pendente' : `${selected.custoIncompleto ? 'A partir de ' : ''}${money(selected.custoEstimado)} / ${selected.unidade}`}</dd>
          </div>
        {materiaPrima ? <>
            <div><dt>Fonte do custo</dt><dd>{selected.fonteCusto === 'BASE' ? 'Valor base' : 'Média das compras'}</dd></div>
            <div><dt>Valor base</dt><dd>{money(selected.custoReferencia)}</dd></div>
            <div><dt>Média das compras</dt><dd>{money(selected.custoMedioCompras)}</dd></div>
          </> : null}
        </dl>}
        {selected.observacao && <p>{selected.observacao}</p>}
        {!materiaPrima && <RecipeEditor key={selected.id} item={selected} summary={summary} run={run} />}
        {selected.tipo === 'PRODUTO' && <ProductVariations key={`product-${selected.id}`} item={selected}
          tamanhos={summary.tamanhosKit.filter((size) => size.kitItemId === selected.id)}
          itens={summary.itens} salvando={salvando ?? false} run={run} />}
        <details className="composition-variants">
          <summary>Versões ou temas</summary>
        <div className="variant-list">{selected.variantes.map((variant) => <div key={variant.id}>{editingVariant?.id === variant.id ? <><input value={editingVariant.nome} onChange={(e) => setEditingVariant({ ...editingVariant, nome: e.target.value })} /><button onClick={() => void run(() => compositionApi.atualizarVariante(variant.id, editingVariant.nome)).then((ok) => { if (ok) setEditingVariant(null) })}>Salvar</button><button onClick={() => setEditingVariant(null)}>Cancelar</button></> : <><span>{variant.nome}</span><button onClick={() => setEditingVariant({ id: variant.id, nome: variant.nome })}>Editar</button><button className="apagar" disabled={selected.variantes.length === 1} onClick={() => void run(() => compositionApi.removerVariante(variant.id))}>Remover</button></>}</div>)}</div>
        <div className="form-linha"><input value={variantName} onChange={(e) => setVariantName(e.target.value)} placeholder="Nova versão ou tema" /><button onClick={() => void addVariant()}>Adicionar versão</button></div>
        </details>
      </> : <div className="empty">Cadastre o primeiro item.</div>}
    </section>
  </div>
}

function RecipeEditor({ item, summary, run }: {
  item: ItemComposicao
  summary: ResumoComposicao
  run: Run
}): React.JSX.Element {
  const compositionApi = useCompositionApi()
  const [childId, setChildId] = useState('')
  const [quantity, setQuantity] = useState('')
  const [partQuantities, setPartQuantities] = useState<Record<number, string>>({})
  const [addAttempted, setAddAttempted] = useState(false)
  const itemById = useMemo(() => new Map(summary.itens.map((candidate) => [candidate.id, candidate])), [summary.itens])
  useEffect(() => {
    setPartQuantities(Object.fromEntries(item.partes.map((part) => [
      part.id, part.quantidade === null ? '' : String(part.quantidade).replace('.', ',')
    ])))
  }, [item.partes])

  const add = async (): Promise<void> => {
    setAddAttempted(true)
    if (!childId || (quantity.trim() !== '' && !validPositive(quantity))) return
    if (await run(() => compositionApi.definirParte({
      itemId: item.id, componenteId: Number(childId), quantidade: quantity.trim() ? numeric(quantity) : null
    }))) {
      setChildId('')
      setQuantity('')
      setAddAttempted(false)
    }
  }
  const child = itemById.get(Number(childId))
  const produto = item.tipo === 'PRODUTO'
  const disponiveis = summary.itens.filter((candidate) =>
    candidate.id !== item.id && candidate.tipo !== 'PRODUTO' && !item.partes.some((part) => part.itemId === candidate.id))
  return (
    <section className="component-recipe">
      <h4>{produto ? 'Itens do produto' : 'Receita'}</h4>
      {produto && <p className="muted small">Estes itens entram uma vez em cada variação.</p>}
      {item.partes.length > 0 && (
        <div className="composicao-partes-editor">
          {item.partes.map((part) => (
            <div className="composicao-parte-linha" key={part.id}>
              <span>{part.nome}</span>
              <div><input className="curto" aria-label={`Quantidade de ${part.nome}`} value={partQuantities[part.id] ?? ''}
                placeholder="A medir" onChange={(e) => setPartQuantities({ ...partQuantities, [part.id]: e.target.value })} />
                <span className="muted"> {part.unidade} por {item.unidade}</span>
              </div>
              <button onClick={() => void run(() => compositionApi.definirParte({
                itemId: item.id, componenteId: part.itemId,
                quantidade: partQuantities[part.id]?.trim() ? numeric(partQuantities[part.id]) : null
              }))}>Salvar</button>
              <button className="apagar" onClick={() => void run(() => compositionApi.removerParte(part.id))}>Remover</button>
            </div>
          ))}
        </div>
      )}
      <div className="form-linha">
        <select aria-label={produto ? 'Adicionar item do produto' : 'Adicionar à receita'} className={addAttempted && !childId ? 'invalid' : ''} value={childId}
          onChange={(e) => setChildId(e.target.value)}>
          <option value="">{produto ? 'Escolher item do produto…' : 'Adicionar insumo ou componente…'}</option>
          {[...TIPOS_ITEM_COMPOSICAO].sort((a, b) => ITEM_LIST_ORDER[a] - ITEM_LIST_ORDER[b]).map((tipo) => {
            const candidatos = disponiveis.filter((candidate) => candidate.tipo === tipo)
            if (candidatos.length === 0) return null
            return <optgroup key={tipo} label={TIPO_ITEM_COMPOSICAO_LABELS[tipo]}>
              {candidatos.map((candidate) =>
                <option key={candidate.id} value={candidate.id}>{candidate.nome} ({candidate.unidade})</option>)}
            </optgroup>
          })}
        </select>
        <input className={`curto ${addAttempted && quantity.trim() !== '' && !validPositive(quantity) ? 'invalid' : ''}`}
          aria-label="Quantidade do novo item" placeholder={child ? `Qtd em ${child.unidade}` : 'Quantidade'} value={quantity}
          onChange={(e) => setQuantity(e.target.value)} />
        <button onClick={() => void add()}>Adicionar</button>
      </div>
    </section>
  )
}

function CostsTab({ summary, run }: { summary: ResumoComposicao; run: Run }): React.JSX.Element {
  const compositionApi = useCompositionApi()
  const materials = summary.itens.filter((item) => item.tipo === 'MATERIA_PRIMA')
  const [form, setForm] = useState({ purchaseId: null as number | null, itemId: '', variantId: '', volumes: '', conteudo: '1', unidadeVolume: '', valor: '', frete: '', data: today(), fornecedor: '' })
  const [attempted, setAttempted] = useState(false)
  const selected = materials.find((item) => item.id === Number(form.itemId))
  const length = selected?.unidade === 'cm' || selected?.unidade === 'm'
  const conversion = form.unidadeVolume === 'm' && selected?.unidade === 'cm' ? 100
    : form.unidadeVolume === 'cm' && selected?.unidade === 'm' ? 0.01 : 1
  const totalQuantity = numeric(form.volumes) * numeric(form.conteudo) * conversion
  const reset = (): void => {
    setAttempted(false)
    setForm({ purchaseId: null, itemId: '', variantId: '', volumes: '', conteudo: '1', unidadeVolume: '', valor: '', frete: '', data: today(), fornecedor: '' })
  }
  const submit = async (): Promise<void> => {
    setAttempted(true)
    if (!selected || !validPositive(form.volumes) || !validPositive(form.conteudo) || !validNonNegative(form.valor) || !form.data) return
    const input = { itemId: selected.id, variantId: form.variantId ? Number(form.variantId) : selected.variantes[0]?.id ?? null, quantidade: totalQuantity, valor: numeric(form.valor), frete: form.frete ? numeric(form.frete) : 0, compradoEm: new Date(`${form.data}T12:00:00`).getTime(), fornecedor: form.fornecedor || null }
    const ok = form.purchaseId === null
      ? await run(() => compositionApi.registrarCompra(input))
      : await run(() => compositionApi.atualizarCompra(form.purchaseId!, input))
    if (ok) reset()
  }
  return <div className="costs-layout">
    <section className="cost-card">
      <div className="section-toolbar"><div><h3>{form.purchaseId === null ? 'Registrar compra' : 'Editar compra'}</h3><p className="muted">A quantidade é convertida para a unidade usada na composição.</p></div>{form.purchaseId !== null && <button onClick={reset}>Cancelar edição</button>}</div>
      <div className="cost-form-grid">
        <label><span className="required">Matéria-prima</span><select className={attempted && !selected ? 'invalid' : ''} value={form.itemId} onChange={(e) => { const item = materials.find((candidate) => candidate.id === Number(e.target.value)); setForm({ ...form, itemId: e.target.value, variantId: item?.variantes[0] ? String(item.variantes[0].id) : '', conteudo: '1', unidadeVolume: item?.unidade ?? '' }) }}><option value="">Selecione…</option>{materials.map((item) => <option key={item.id} value={item.id}>{item.nome}</option>)}</select></label>
        <label>Versão<select value={form.variantId} onChange={(e) => setForm({ ...form, variantId: e.target.value })}><option value="">Padrão</option>{selected?.variantes.map((variant) => <option key={variant.id} value={variant.id}>{variant.nome}</option>)}</select></label>
        <label><span className="required">Volumes comprados</span><input className={attempted && !validPositive(form.volumes) ? 'invalid' : ''} placeholder="Ex.: 1" value={form.volumes} onChange={(e) => setForm({ ...form, volumes: e.target.value })} /></label>
        <label><span className="required">Conteúdo por volume</span><div className="input-with-unit"><input className={attempted && !validPositive(form.conteudo) ? 'invalid' : ''} placeholder="Ex.: 1000" value={form.conteudo} onChange={(e) => setForm({ ...form, conteudo: e.target.value })} />{length ? <select aria-label="Unidade do conteúdo" value={form.unidadeVolume || selected?.unidade}
          onChange={(e) => setForm({ ...form, unidadeVolume: e.target.value })}>
          <option value="m">m</option><option value="cm">cm</option>
        </select> : <span>{selected?.unidade ?? 'unidade'}</span>}</div></label>
        <label><span className="required">Valor pago</span><div className="input-prefix"><span>R$</span><input className={attempted && !validNonNegative(form.valor) ? 'invalid' : ''} placeholder="0,00" value={form.valor} onChange={(e) => setForm({ ...form, valor: e.target.value })} /></div></label>
        <label>Frete<div className="input-prefix"><span>R$</span><input placeholder="0,00" value={form.frete} onChange={(e) => setForm({ ...form, frete: e.target.value })} /></div></label>
        <label><span className="required">Data</span><input className={attempted && !form.data ? 'invalid' : ''} type="date" value={form.data} onChange={(e) => setForm({ ...form, data: e.target.value })} /></label>
        <label>Fornecedor<input placeholder="Opcional" value={form.fornecedor} onChange={(e) => setForm({ ...form, fornecedor: e.target.value })} /></label>
      </div>
      {attempted && (!selected || !validPositive(form.volumes) || !validPositive(form.conteudo) || !validNonNegative(form.valor) || !form.data) && <p className="field-error">Revise os campos destacados.</p>}
      {selected && <div className="cost-preview"><span>Quantidade em {selected.unidade}</span><strong>{validPositive(form.volumes) && validPositive(form.conteudo) ? totalQuantity.toLocaleString('pt-BR') : '—'} {selected.unidade}</strong><small>{selected.observacao ?? 'Informe o conteúdo de cada volume na unidade de controle.'}</small></div>}
      <div className="form-actions"><button className="primario" onClick={() => void submit()}>{form.purchaseId === null ? 'Registrar compra' : 'Salvar alterações'}</button></div>
    </section>


    <section className="cost-card"><h3>Histórico de compras</h3>{summary.compras.length === 0 ? <div className="empty">Nenhuma compra registrada.</div> : <div className="table-scroll" role="region" aria-label="Histórico de compras" tabIndex={0}><table className="tabela"><thead><tr><th>Data</th><th>Item</th><th>Versão</th><th className="num">Quantidade</th><th className="num">Total</th><th className="num">Custo unitário</th><th>Fornecedor</th><th></th></tr></thead><tbody>{summary.compras.map((purchase) => { const item = summary.itens.find((candidate) => candidate.id === purchase.itemId); return <tr key={purchase.id}><td>{new Date(purchase.compradoEm).toLocaleDateString('pt-BR')}</td><td><b>{purchase.itemNome}</b></td><td>{purchase.varianteNome ?? 'Padrão'}</td><td className="num">{purchase.quantidade.toLocaleString('pt-BR')} {item?.unidade}</td><td className="num">{BRL.format(purchase.valor + purchase.frete)}</td><td className="num">{money(purchase.custoUnitario)}/{item?.unidade}</td><td>{purchase.fornecedor ?? '—'}</td><td className="acoes"><button onClick={() => setForm({ purchaseId: purchase.id, itemId: String(purchase.itemId), variantId: purchase.varianteId === null ? '' : String(purchase.varianteId), volumes: String(purchase.quantidade).replace('.', ','), conteudo: '1', unidadeVolume: item?.unidade ?? '', valor: String(purchase.valor).replace('.', ','), frete: String(purchase.frete).replace('.', ','), data: new Date(purchase.compradoEm).toISOString().slice(0, 10), fornecedor: purchase.fornecedor ?? '' })}>Editar</button><button className="danger" onClick={() => { if (window.confirm('Remover esta compra e sua entrada no estoque?')) void run(() => compositionApi.removerCompra(purchase.id)) }}>Remover</button></td></tr> })}</tbody></table></div>}</section>
  </div>
}

function ProductionTab({ summary, run }: { summary: ResumoComposicao; run: Run }): React.JSX.Element {
  const compositionApi = useCompositionApi()
  const producible = summary.itens.filter((item) => item.partes.length > 0)
  const [itemId, setItemId] = useState(String(producible[0]?.id ?? ''))
  const selectedItem = producible.find((item) => item.id === Number(itemId))
  const sizes = summary.tamanhosKit.filter((size) => size.kitItemId === selectedItem?.id)
  const [variantId, setVariantId] = useState(String(selectedItem?.variantes[0]?.id ?? ''))
  const [kitSizeId, setKitSizeId] = useState(String(sizes[0]?.id ?? ''))
  const [quantity, setQuantity] = useState('1')
  const [consumptions, setConsumptions] = useState<ConsumoProducao[]>([])
  const [previewing, setPreviewing] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [attempted, setAttempted] = useState(false)
  const preview = async (): Promise<void> => {
    setAttempted(true)
    if (!itemId || !validPositive(quantity) || (sizes.length > 0 && !kitSizeId)) return
    setPreviewing(true)
    setPreviewError(null)
    setConsumptions([])
    try {
      setConsumptions(await compositionApi.preverProducao(Number(itemId), numeric(quantity), kitSizeId ? Number(kitSizeId) : null))
    } catch (reason) {
      setPreviewError(errorMessage(reason))
    } finally {
      setPreviewing(false)
    }
  }
  const register = async (): Promise<void> => {
    if (!itemId || !consumptions.length) return
    await run(() => compositionApi.registrarLote({ itemId: Number(itemId), variantId: variantId ? Number(variantId) : null, kitSizeId: kitSizeId ? Number(kitSizeId) : null, quantidade: numeric(quantity), produzidoEm: Date.now(), consumos: consumptions.map((item) => ({ itemId: item.itemId, variantId: item.varianteId, quantidade: item.quantidade })) }))
    setConsumptions([])
  }
  const total = consumptions.reduce((sum, item) => sum + (item.custoTotal ?? 0), 0)
  return <><section className="bloco"><h3>Registrar produção</h3><fieldset className="form-linha production-preview-form" disabled={previewing}><select className={attempted && !itemId ? 'invalid' : ''} value={itemId} onChange={(e) => { const item = producible.find((candidate) => candidate.id === Number(e.target.value)); const itemSizes = summary.tamanhosKit.filter((size) => size.kitItemId === item?.id); setItemId(e.target.value); setVariantId(String(item?.variantes[0]?.id ?? '')); setKitSizeId(String(itemSizes[0]?.id ?? '')); setConsumptions([]) }}><option value="">O que foi produzido *…</option>{producible.map((item) => <option key={item.id} value={item.id}>{item.nome}</option>)}</select><select value={variantId} onChange={(e) => { setVariantId(e.target.value); setConsumptions([]) }}>{selectedItem?.variantes.map((variant) => <option key={variant.id} value={variant.id}>{variant.nome}</option>)}</select>{sizes.length > 0 && <select className={attempted && !kitSizeId ? 'invalid' : ''} value={kitSizeId} onChange={(e) => { setKitSizeId(e.target.value); setConsumptions([]) }}><option value="">Tamanho *</option>{sizes.map((size) => <option key={size.id} value={size.id}>{size.nome}</option>)}</select>}<input className={`curto ${attempted && !validPositive(quantity) ? 'invalid' : ''}`} placeholder="Nº de kits/lotes *" title="Quantidade de unidades produzidas" value={quantity} onChange={(e) => { setQuantity(e.target.value); setConsumptions([]) }} /><button onClick={() => void preview()} disabled={previewing}>{previewing ? 'Calculando…' : 'Calcular materiais'}</button></fieldset>
    {previewError && <p role="alert" className="field-error">{previewError}</p>}
    {!!consumptions.length && <><div className="table-scroll" role="region" aria-label="Materiais consumidos" tabIndex={0}><table className="tabela"><thead><tr><th>Material efetivamente usado</th><th>Versão</th><th className="num">Quantidade</th><th className="num">Em estoque</th><th className="num">Custo</th></tr></thead><tbody>{consumptions.map((consumption, index) => { const item = summary.itens.find((candidate) => candidate.id === consumption.itemId); return <tr key={consumption.itemId}><td>{consumption.itemNome}</td><td><select value={consumption.varianteId ?? ''} onChange={(e) => { const variantId = e.target.value ? Number(e.target.value) : null; const unitCost = item?.fonteCusto === 'BASE' ? item.custoReferencia : item?.variantes.find((variant) => variant.id === variantId)?.custoMedio ?? item?.custoMedioCompras ?? null; setConsumptions(consumptions.map((value, current) => current === index ? { ...value, varianteId: variantId, custoUnitario: unitCost, custoTotal: unitCost === null ? null : unitCost * value.quantidade } : value)) }}>{item?.variantes.map((variant) => <option key={variant.id} value={variant.id}>{variant.nome}</option>)}</select></td><td className="num"><input className="curto" value={String(consumption.quantidade).replace('.', ',')} onChange={(e) => { const amount = numeric(e.target.value); setConsumptions(consumptions.map((value, current) => current === index ? { ...value, quantidade: amount, custoTotal: value.custoUnitario === null ? null : amount * value.custoUnitario } : value)) }} /> {consumption.unidade}</td><td className="num">{consumption.estoque.toLocaleString('pt-BR')} {consumption.unidade}</td><td className="num">{money(consumption.custoTotal)}</td></tr> })}</tbody></table></div><div className="form-linha"><b>Custo real deste lote: {money(total)}</b><button className="primario" onClick={() => void register()}>Registrar lote e baixar materiais</button></div></>}</section>
    <div className="table-scroll" role="region" aria-label="Lotes registrados" tabIndex={0}><table className="tabela"><thead><tr><th>Data</th><th>Produzido</th><th>Tema/versão</th><th className="num">Quantidade</th><th className="num">Estimado/un.</th><th className="num">Real/un.</th><th className="num">Custo real</th></tr></thead><tbody>{summary.lotes.map((lot) => <tr key={lot.id}><td>{new Date(lot.produzidoEm).toLocaleDateString('pt-BR')}</td><td>{lot.itemNome}{lot.totalUnidades && <small className="muted"> · {lot.totalUnidades} peças</small>}</td><td>{lot.varianteNome ?? '—'}</td><td className="num">{lot.quantidade.toLocaleString('pt-BR')}</td><td className="num">{money(lot.custoUnitarioEstimado)}</td><td className="num">{money(lot.custoUnitarioReal)}</td><td className="num">{money(lot.custoReal)}</td></tr>)}</tbody></table></div></>
}

function StockTab({ summary, run }: { summary: ResumoComposicao; run: Run }): React.JSX.Element {
  const compositionApi = useCompositionApi()
  const [adjustment, setAdjustment] = useState<{ itemId: number; variantId: number; quantidade: string; observacao: string } | null>(null)
  const adjust = async (): Promise<void> => {
    if (!adjustment) return
    const amount = numeric(adjustment.quantidade)
    if (!Number.isFinite(amount) || amount === 0) return
    await run(() => compositionApi.ajustarEstoque({ itemId: adjustment.itemId, variantId: adjustment.variantId, quantidade: amount, observacao: adjustment.observacao || 'Ajuste manual' }))
    setAdjustment(null)
  }
  return <>{adjustment && <div className="composicao-editor-inline"><b>Ajustar estoque</b><input value={adjustment.quantidade} onChange={(e) => setAdjustment({ ...adjustment, quantidade: e.target.value })} placeholder="Quantidade (+ entrada, − saída)" autoFocus /><input value={adjustment.observacao} onChange={(e) => setAdjustment({ ...adjustment, observacao: e.target.value })} placeholder="Motivo" /><button className="primario" onClick={() => void adjust()}>Salvar</button><button onClick={() => setAdjustment(null)}>Cancelar</button></div>}<div className="table-scroll" role="region" aria-label="Saldo em estoque" tabIndex={0}><table className="tabela"><thead><tr><th>Item</th><th>Versão</th><th className="num">Saldo</th><th className="num">Custo médio</th><th></th></tr></thead><tbody>{summary.itens.filter((item) => item.controlaEstoque).flatMap((item) => item.variantes.map((variant) => <tr key={variant.id}><td>{item.nome}</td><td>{variant.nome}</td><td className="num">{variant.estoque.toLocaleString('pt-BR')} {item.unidade}</td><td className="num">{money(variant.custoMedio)}</td><td className="acoes"><button onClick={() => setAdjustment({ itemId: item.id, variantId: variant.id, quantidade: '', observacao: '' })}>Ajustar</button></td></tr>))}</tbody></table></div>
    <h3>Movimentos recentes</h3><div className="table-scroll" role="region" aria-label="Movimentos recentes" tabIndex={0}><table className="tabela"><thead><tr><th>Data</th><th>Item</th><th>Versão</th><th>Motivo</th><th className="num">Movimento</th></tr></thead><tbody>{summary.movimentos.map((move) => <tr key={move.id}><td>{new Date(move.aconteceuEm).toLocaleString('pt-BR')}</td><td>{move.itemNome}</td><td>{move.varianteNome ?? '—'}</td><td>{move.motivo.replaceAll('_', ' ').toLowerCase()}</td><td className="num">{move.quantidade > 0 ? '+' : ''}{move.quantidade.toLocaleString('pt-BR')} {move.unidade}</td></tr>)}</tbody></table></div></>
}
