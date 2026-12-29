import { getAsyncDb } from '../db'
import { createCompositionService } from '@shared/composition-service'

export const {
  compositionCommercialCatalog,
  compositionPricingOptions,
  commercialCompositionDetail,
  compositionSummary,
  createCompositionItem,
  updateCompositionItem,
  deleteCompositionItem,
  setCompositionPart,
  removeCompositionPart,
  createCompositionVariant,
  updateCompositionVariant,
  deleteCompositionVariant,
  createCompositionKitSize,
  updateCompositionKitSize,
  deleteCompositionKitSize,
  recordCompositionPurchase,
  deleteCompositionPurchase,
  updateCompositionPurchase,
  adjustCompositionStock,
  previewCompositionProduction,
  createCompositionProductionLot,
} = createCompositionService(getAsyncDb)
