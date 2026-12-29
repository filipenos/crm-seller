import { createContext, useContext } from 'react'

export type CompositionApi = Window['api']['composicao']

export const CompositionApiContext = createContext<CompositionApi | null>(null)

export function useCompositionApi(): CompositionApi {
  return useContext(CompositionApiContext) ?? window.api.composicao
}
