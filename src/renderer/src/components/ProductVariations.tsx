import { useCompositionApi } from '../composition-api'
import { useState } from 'react'
import { formatCompositionCost } from '../composition-cost'
import type { ItemComposicao, ParteVariacaoInput, TamanhoKitComposicao, TamanhoKitInput } from '@shared/types'

type Run = (action: () => Promise<unknown>) => Promise<boolean>
type Line = { itemId: number; quantidade: string }

export function ProductVariations({ item, itens, tamanhos, salvando, run }: {
  item: ItemComposicao
  itens: ItemComposicao[]
  tamanhos: TamanhoKitComposicao[]
  salvando: boolean
  run: Run
}): React.JSX.Element {
  const compositionApi = useCompositionApi()
  const [edicao, setEdicao] = useState<TamanhoKitComposicao | null | undefined>(undefined)
  const disponiveis = itens.filter((candidate) => candidate.tipo !== 'PRODUTO')
  const nomes = new Map(disponiveis.map((candidate) => [candidate.id, candidate.nome]))

  const salvar = async (input: TamanhoKitInput): Promise<void> => {
    const ok = await run(() => edicao
      ? compositionApi.atualizarTamanhoKit(edicao.id, input)
      : compositionApi.criarTamanhoKit({ ...input, itemId: item.id }))
    if (ok) setEdicao(undefined)
  }

  const remover = async (tamanho: TamanhoKitComposicao): Promise<void> => {
    if (!window.confirm(`Remover a variação "${tamanho.nome}"?`)) return
    if (await run(() => compositionApi.removerTamanhoKit(tamanho.id))) setEdicao(undefined)
  }

  return <section className="component-recipe" aria-label="Variações">
    <div className="section-toolbar">
      <h4>Variações</h4>
      <button className="botao primario" disabled={salvando} onClick={() => setEdicao(null)}>Nova variação</button>
    </div>
    {edicao === null && <VariationForm key="nova" itens={disponiveis} salvando={salvando}
      cancelar={() => setEdicao(undefined)} salvar={(input) => void salvar(input)} />}
    <ul className="commercial-size-list">
      {tamanhos.map((tamanho) => (
        <li key={tamanho.id}>
          {edicao?.id === tamanho.id ? (
            <VariationForm key={tamanho.id} tamanho={tamanho} itens={disponiveis} salvando={salvando}
              cancelar={() => setEdicao(undefined)} salvar={(input) => void salvar(input)}
              remover={() => void remover(tamanho)} />
          ) : (
            <div className="commercial-size">
              <div>
                <strong>{tamanho.nome}</strong>
                {tamanho.partes.length > 0 && <p className="muted small">
                  {tamanho.partes.map((part) => part.quantidade === null ? nomes.get(part.itemId)
                    : `${part.quantidade.toLocaleString('pt-BR')} × ${nomes.get(part.itemId) ?? 'Item indisponível'}`).join(' · ')}
                </p>}
              </div>
              <div className="commercial-size-actions">
                <div className="commercial-size-cost">
                  <small className="muted">{tamanho.custoIncompleto && tamanho.custoEstimado !== null ? 'Custo parcial' : 'Custo da variação'}</small>
                  <strong>{tamanho.custoEstimado === null ? 'Pendente' : formatCompositionCost(tamanho.custoEstimado)}</strong>
                </div>
                <button className="botao" disabled={salvando} aria-label={`Editar variação de ${tamanho.nome}`}
                  onClick={() => setEdicao(tamanho)}>Editar</button>
              </div>
            </div>
          )}
        </li>
      ))}
    </ul>
  </section>
}

function VariationForm({ tamanho, itens, salvando, cancelar, salvar, remover }: {
  tamanho?: TamanhoKitComposicao
  itens: ItemComposicao[]
  salvando: boolean
  cancelar: () => void
  salvar: (input: TamanhoKitInput) => void
  remover?: () => void
}): React.JSX.Element {
  const [nome, setNome] = useState(tamanho?.nome ?? '')
  const [total, setTotal] = useState(tamanho ? String(tamanho.totalUnidades) : '')
  const [itemId, setItemId] = useState('')
  const [tentou, setTentou] = useState(false)
  const [linhas, setLinhas] = useState<Line[]>(() => (tamanho?.partes ?? []).map((part) => ({
    itemId: part.itemId,
    quantidade: part.quantidade === null ? '' : String(part.quantidade).replace('.', ',')
  })))
  const choices = itens.filter((item) => !linhas.some((line) => line.itemId === item.id))
  const byId = new Map(itens.map((item) => [item.id, item]))
  const totalUnidades = Number(total)
  const partes: ParteVariacaoInput[] = linhas.map((line) => ({
    itemId: line.itemId, quantidade: Number(line.quantidade.replace(',', '.'))
  }))
  const valido = nome.trim() && Number.isSafeInteger(totalUnidades) && totalUnidades > 0 && partes.length > 0 &&
    partes.every((part) => part.quantidade !== null && Number.isFinite(part.quantidade) && part.quantidade > 0)

  return <form className="cost-card commercial-size-form" onSubmit={(event) => {
    event.preventDefault()
    setTentou(true)
    if (valido && !salvando) salvar({ nome: nome.trim(), totalUnidades, multiplicador: 1, embalagemId: null, partes })
  }}>
    <h4>{tamanho ? 'Editar variação' : 'Nova variação'}</h4>
    <div className="cost-form-grid">
      <label>Nome da variação<input placeholder="Ex.: 10 peças" value={nome} onChange={(event) => {
        const value = event.target.value
        setNome(value)
        const anterior = /^\s*(\d+)/.exec(nome)?.[1] ?? ''
        if (!total || anterior === total) setTotal(/^\s*(\d+)/.exec(value)?.[1] ?? '')
      }} /></label>
      <label>Peças vendidas<input inputMode="numeric" value={total} onChange={(event) => setTotal(event.target.value)} /></label>
    </div>
    {linhas.length > 0 && <div className="composicao-partes-editor">
      {linhas.map((line) => {
        const child = byId.get(line.itemId)
        const name = child?.nome ?? 'Item indisponível'
        const unitCost = child?.custoEstimado ?? null
        const quantity = Number(line.quantidade.replace(',', '.'))
        const subtotal = unitCost !== null && Number.isFinite(quantity) && quantity > 0 ? unitCost * quantity : null
        return <div key={line.itemId} className="composicao-parte-linha">
          <span>{name}</span>
          <div><input className="curto" inputMode="decimal" aria-label={`Quantidade de ${name}`}
            value={line.quantidade} onChange={(event) =>
              setLinhas(linhas.map((entry) => entry.itemId === line.itemId ? { ...entry, quantidade: event.target.value } : entry))} />
            <span className="muted"> {child?.unidade}</span></div>
          <div>
            <small className="muted">
              Custo unitário{unitCost !== null && child?.custoIncompleto ? ' parcial' : ''} {unitCost === null ? 'pendente' : formatCompositionCost(unitCost)}
            </small>
            {subtotal !== null && <div>Subtotal {formatCompositionCost(subtotal)}</div>}
          </div>
          <button type="button" className="apagar" aria-label={`Retirar ${name} da variação`}
            onClick={() => setLinhas(linhas.filter((entry) => entry.itemId !== line.itemId))}>Retirar</button>
        </div>
      })}
    </div>}
    <div className="form-linha">
      <select aria-label="Item da variação" value={itemId} onChange={(event) => setItemId(event.target.value)}>
        <option value="">Escolher item…</option>
        {choices.map((item) => <option key={item.id} value={item.id}>{item.nome} ({item.unidade})</option>)}
      </select>
      <button className="botao" type="button" disabled={!itemId || salvando} onClick={() => {
        setLinhas([...linhas, { itemId: Number(itemId), quantidade: '1' }])
        setItemId('')
      }}>Adicionar item</button>
    </div>
    {tentou && !valido && <p className="field-error" role="alert">Informe o nome, o total de peças e a quantidade de cada item.</p>}
    <div className="form-actions">
      <button className="botao primario" type="submit" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar variação'}</button>
      <button className="botao" type="button" disabled={salvando} onClick={cancelar}>Cancelar</button>
      {remover && <button className="apagar" type="button" disabled={salvando} onClick={remover}>Remover variação</button>}
    </div>
  </form>
}
