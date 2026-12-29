import type { CompositionApi } from '../../renderer/src/composition-api'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, { ...init, credentials: 'same-origin' })
  } catch {
    throw new Error('Não foi possível acessar o CRM. Confira a conexão ou recarregue para entrar novamente.')
  }
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Recarregue o painel para renovar o acesso.')
  }
  const body = await response.json()
  if (!response.ok) throw new Error(body?.error ?? 'Não foi possível concluir a operação.')
  return body as T
}

function command<K extends Command>(operation: K) {
  return (...args: Parameters<CompositionApi[K]>): ReturnType<CompositionApi[K]> =>
    request('/api/composition', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation, args })
    }) as ReturnType<CompositionApi[K]>
}

type Command = Exclude<keyof CompositionApi, 'resumo' | 'catalogoComercial' | 'opcoesPrecificacao' | 'detalheComercial'>

export const composition: CompositionApi = {
  resumo: (scope = 'operacao') => request(`/api/composition?scope=${scope}`),
  catalogoComercial: () => request('/api/composition/catalog'),
  opcoesPrecificacao: async () => (await composition.catalogoComercial()).opcoes,
  detalheComercial: (option) => request(`/api/composition/detail?opcao=${encodeURIComponent(option)}`),
  criarItem: command('criarItem'),
  atualizarItem: command('atualizarItem'),
  removerItem: command('removerItem'),
  criarVariante: command('criarVariante'),
  atualizarVariante: command('atualizarVariante'),
  removerVariante: command('removerVariante'),
  criarTamanhoKit: command('criarTamanhoKit'),
  atualizarTamanhoKit: command('atualizarTamanhoKit'),
  removerTamanhoKit: command('removerTamanhoKit'),
  definirParte: command('definirParte'),
  removerParte: command('removerParte'),
  registrarCompra: command('registrarCompra'),
  atualizarCompra: command('atualizarCompra'),
  removerCompra: command('removerCompra'),
  ajustarEstoque: command('ajustarEstoque'),
  preverProducao: command('preverProducao'),
  registrarLote: command('registrarLote')
}
