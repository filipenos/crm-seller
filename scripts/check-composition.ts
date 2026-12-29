import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClient } from '@libsql/client'
import { MIGRATION_COUNT, migrationStatements } from '../src/main/db/migrations'
import { calculatePricing, parsePricingValue } from '../src/shared/pricing'
import { simulateShopee, simulateShopeeMargins, type ShopeeSimulationInput } from '../src/shared/shopee-pricing/simulation'
import { createPricingEngine } from '../src/shared/shopee-pricing/services/pricing-engine'

const pricingInput = {
  custoComposicao: 87.5, custoAdicional: 10, taxaFixa: 2.5,
  taxaPercentual: 20, margemDesejada: 30, precoVenda: 200
}
assert.deepEqual(calculatePricing(pricingInput), {
  precoEquilibrio: 125, precoSugerido: 200, lucroEstimado: 60, margemEstimada: 0.3
})
assert.equal(calculatePricing({ ...pricingInput, precoVenda: 100 })?.lucroEstimado, -20)
assert.equal(calculatePricing({ ...pricingInput, margemDesejada: 80 }), null)
assert.equal(calculatePricing({ ...pricingInput, precoVenda: 0 }), null)
assert.equal(calculatePricing({
  ...pricingInput, custoComposicao: 10.0001, custoAdicional: 0, taxaFixa: 0,
  taxaPercentual: 0, margemDesejada: 0, precoVenda: null
})?.precoSugerido, 10.01)
assert.equal(parsePricingValue('12,30'), 12.3)
assert.equal(parsePricingValue('12.30'), 12.3)
assert.ok(Number.isNaN(parsePricingValue('1e2')))
assert.ok(Number.isNaN(parsePricingValue('12,345')))

const shopeeInput: ShopeeSimulationInput = {
  mode: 'price', value: 80, discountPercent: 0, couponTreatment: 'compensate',
  context: { sellerType: 'cnpj' }, rulesConfig: { effectiveDate: '2026-12-28' }
}
const shopeePrice = simulateShopee(shopeeInput)
assert.equal(shopeePrice.current.audit.policyVersion, '2026-10-01')
assert.equal(shopeePrice.current.commissionAmount, 27.2)
assert.equal(shopeePrice.current.netAmount, 52.8)
assert.equal(shopeePrice.suggestion?.suggestedPrice, 79.99)
assert.equal(simulateShopee({ ...shopeeInput, value: 50 }).current.commissionAmount, 14.5)
assert.equal(simulateShopee({
  ...shopeeInput, value: 50, rulesConfig: { effectiveDate: '2026-09-30' }
}).current.commissionAmount, 14)
assert.equal(simulateShopee({
  ...shopeeInput, value: 50, context: { sellerType: 'cpf', ordersLast90Days: 451 }
}).current.commissionAmount, 17.5)
assert.equal(simulateShopee({
  ...shopeeInput, value: 500, context: { sellerType: 'cnpj', paymentMethod: 'pix' }
}).current.netAmount, 404)
assert.equal(simulateShopee({ ...shopeeInput, mode: 'net', value: 59 }).fullPrice, 79.37)
assert.equal(simulateShopee({
  ...shopeeInput, mode: 'sale', value: 36, discountPercent: 0.2,
  context: { ...shopeeInput.context, storeCoupon: { minPrice: 30, rate: 0.1 } }
}).fullPrice, 50)
const marginAfterDiscount = simulateShopee({
  ...shopeeInput, mode: 'margin', value: 0.5, productionCost: 10, discountPercent: 0.2
})
assert.equal(marginAfterDiscount.fullPrice, 60.4)
assert.equal(marginAfterDiscount.current.finalBuyerPrice, 48.32)
assert.equal(marginAfterDiscount.profit?.toFixed(2), '24.16')
const profitAfterDiscount = simulateShopee({
  ...shopeeInput, mode: 'profit', value: 20, productionCost: 10, discountPercent: 0.2
})
assert.equal(profitAfterDiscount.fullPrice, 53.9)
assert.equal(profitAfterDiscount.profit, 20)
assert.equal(simulateShopee({
  ...shopeeInput, mode: 'price', value: 50, productionCost: 10, discountPercent: 0.2
}).current.finalBuyerPrice, 40)
for (const scenario of [
  { ...shopeeInput, productionCost: 4.60736, value: 0.3 },
  { ...shopeeInput, productionCost: 59.50, value: 0 },
  { ...shopeeInput, productionCost: 38.8917, value: 0.25, context: {
    sellerType: 'cpf' as const, paymentMethod: 'pix' as const, ordersLast90Days: 451,
    includeCampaignExtra: true, storeCoupon: { minPrice: 79, rate: 0.06, maxDiscount: 7 }
  } }
]) {
  const calculation = simulateShopee({ ...scenario, mode: 'margin' })
  const engine = createPricingEngine(scenario.context, scenario.rulesConfig)
  let expected = 1
  for (; expected <= Math.round(calculation.fullPrice * 100); expected++) {
    const result = engine.evaluate(expected, 0)
    if (result.netAmount - scenario.productionCost >= result.finalBuyerPrice * scenario.value - 1e-10) break
  }
  assert.equal(calculation.fullPrice, expected / 100, 'deve achar o primeiro centavo que cumpre a margem')
}

const directory = await mkdtemp(join(tmpdir(), 'crm-seller-composition-'))
const databasePath = join(directory, 'test.db')
process.env.CRM_SELLER_TEST_DATABASE_URL = `file:${databasePath}`

const { closeDb, prepareTursoDatabaseAsync } = await import('../src/main/db')

try {
  await prepareTursoDatabaseAsync({ url: `file:${databasePath}`, authToken: '' }, () => {})

  const {
    adjustCompositionStock,
    commercialCompositionDetail,
    compositionCommercialCatalog,
    compositionPricingOptions,
    compositionSummary,
    createCompositionItem,
    createCompositionKitSize,
    createCompositionProductionLot,
    createCompositionVariant,
    deleteCompositionKitSize,
    deleteCompositionPurchase,
    deleteCompositionItem,
    deleteCompositionVariant,
    previewCompositionProduction,
    recordCompositionPurchase,
    setCompositionPart,
    updateCompositionItem,
    updateCompositionKitSize,
    updateCompositionPurchase,
    updateCompositionVariant
  } = await import('../src/main/services/composition')

  let summary = await compositionSummary()
  assert.equal(summary.itens.length, 25)
  assert.deepEqual(summary.itens.filter((item) => item.nome.startsWith('Embalagem')).map((item) => item.nome), [
    'Embalagem de caixas', 'Embalagem de envio', 'Embalagem de laços'
  ])
  assert.equal(summary.tamanhosKit.length, 13)
  const initialOptions = await compositionPricingOptions()
  assert.equal(initialOptions.length, 19)
  const initialKit = initialOptions.find((option) => option.nome === 'Caixinhas · 10 peças')!
  const commercialCatalog = await compositionCommercialCatalog()
  assert.deepEqual([...new Set(commercialCatalog.opcoes.filter((item) => item.vendavel)
    .map((item) => item.produtoNome))].sort(), ['Caixinhas', 'Laços'])
  assert.equal(initialKit.descricaoMontagem, '2 × Kit de caixas · 1 × Saquinho transparente')
  const boxComposition = await commercialCompositionDetail(initialKit.id)
  assert.equal(boxComposition.pecas.length, 2)
  assert.equal(boxComposition.pecas[0].nome, 'Kit de caixas')
  assert.equal(boxComposition.pecas[0].quantidade, 2)
  assert.equal(boxComposition.pecas[0].partes.length, 5)
  assert.ok(boxComposition.pecas[0].partes.every((box) => box.quantidade === 1))
  const milkBox = boxComposition.pecas[0].partes.find((box) => box.nome === 'Caixa Milk')!
  assert.equal(milkBox.partes.find((part) => part.nome === 'Papel')?.quantidade, 1)
  const milkBow = milkBox.partes.find((part) => part.nome === 'Laço com pérola')!
  assert.equal(milkBow.quantidade, 1)
  const simpleBow = milkBow.partes.find((part) => part.nome === 'Laço')!
  assert.deepEqual(simpleBow.partes.map((part) => [part.nome, part.quantidade]), [['Fita cetim nº9', 32]])
  assert.equal(milkBow.partes.find((part) => part.nome === 'Cola quente')?.quantidade, 1)
  assert.equal(milkBox.partes.some((part) => part.nome === 'Cola quente'), false)
  assert.deepEqual(boxComposition.pecas.slice(1).map((part) => [part.nome, part.quantidade]), [['Saquinho transparente', 1]])
  assert.deepEqual(boxComposition.itensComuns?.map((part) => [part.nome, part.quantidade]), [
    ['Etiqueta de envio', 1], ['Saco envelope', 1]
  ])
  const bowOption = initialOptions.find((option) => option.nome === 'Laços · 40 peças')!
  const bowComposition = await commercialCompositionDetail(bowOption.id)
  assert.equal(bowComposition.pecas[0].quantidade, 4)
  assert.equal(bowComposition.pecas[0].nome, 'Kit de laços')
  const bowPiece = bowComposition.pecas[0].partes[0]
  assert.equal(bowPiece.quantidade, 10)
  assert.equal(bowPiece.nome, 'Laço com fitilho')
  assert.deepEqual(bowPiece.partes.map((part) => [part.nome, part.quantidade]), [['Laço', 1], ['Fita cetim nº1', 32]])
  assert.equal(bowComposition.pecas.find((part) => part.nome === 'Saquinho transparente')?.quantidade, 2)
  assert.equal(bowComposition.pecas.some((part) => part.nome === 'Etiqueta de envio'), false)
  assert.deepEqual(bowComposition.itensComuns, boxComposition.itensComuns)
  assert.equal(summary.itens.some((item) => item.nome === 'Adesivo do kit de laços'), false)
  await assert.rejects(() => commercialCompositionDetail('tamanho--1'), /inválida/)
  assert.equal(initialKit.custoEstimado, null)
  assert.equal(initialKit.custoIncompleto, true)
  for (const name of ['Impressão', 'Cola de silicone', 'Cola quente']) {
    assert.ok(initialKit.pendencias.includes(name))
  }
  const boxKit = summary.itens.find((item) => item.nome === 'Kit de caixas')!
  const bowKit = summary.itens.find((item) => item.nome === 'Kit de laços')!
  assert.deepEqual(boxKit.partes.map((part) => part.nome).sort(), [
    'Caixa Milk', 'Caixa coração', 'Caixa pirâmide', 'Maleta quadrada', 'Maleta redonda'
  ].sort())
  const boxProduct = summary.itens.find((item) => item.nome === 'Caixinhas')!
  const bowProduct = summary.itens.find((item) => item.nome === 'Laços')!
  assert.equal(boxProduct.tipo, 'PRODUTO')
  assert.deepEqual(boxProduct.partes.map((part) => part.nome), ['Etiqueta de envio', 'Saco envelope'])
  assert.deepEqual(bowProduct.partes.map((part) => part.nome), ['Etiqueta de envio', 'Saco envelope'])
  assert.equal(boxKit.tipo, 'KIT')
  assert.equal(summary.tamanhosKit.some((size) => size.kitItemId === boxKit.id), false)
  const initialBoxSizes = summary.tamanhosKit.filter((size) => size.kitItemId === boxProduct.id)
  const initialBowSizes = summary.tamanhosKit.filter((size) => size.kitItemId === bowProduct.id)
  assert.deepEqual(initialBoxSizes.map((size) => size.totalUnidades), [10, 15, 20, 25, 30, 35, 40, 45, 50])
  assert.deepEqual(initialBowSizes.map((size) => size.totalUnidades), [10, 20, 30, 40])
  assert.deepEqual(initialBoxSizes.map((size) => size.partes[0].quantidade), [2, 3, 4, 5, 6, 7, 8, 9, 10])
  assert.deepEqual(initialBowSizes.map((size) => size.partes[0].quantidade), [1, 2, 3, 4])
  assert.equal(bowKit.partes[0].quantidade, 10)

  const temporaryItemId = await createCompositionItem({
    nome: 'Item temporário', tipo: 'MATERIA_PRIMA', unidade: 'un'
  })
  await updateCompositionItem(temporaryItemId, {
    nome: 'Item alterado', tipo: 'PRODUTO', unidade: 'cm',
    controlaEstoque: true, custoReferencia: 2.5, perdaPercentual: 3, observacao: 'Teste CRUD'
  })
  summary = await compositionSummary()
  const temporaryItem = summary.itens.find((item) => item.id === temporaryItemId)!
  assert.equal(temporaryItem.nome, 'Item alterado')
  assert.equal(temporaryItem.tipo, 'PRODUTO')
  assert.equal(temporaryItem.unidade, 'cm')
  assert.equal(temporaryItem.custoReferencia, 2.5)
  const temporaryOption = (await compositionPricingOptions()).find((item) => item.nome === 'Item alterado')
  assert.equal(temporaryOption?.produtoTipo, 'PRODUTO')
  assert.equal(temporaryOption?.custoEstimado, 2.5)
  assert.equal(temporaryOption?.custoIncompleto, false)
  const initialBow = summary.itens.find((item) => item.nome === 'Laço com pérola')!
  await setCompositionPart({ itemId: initialBow.id, componenteId: temporaryItemId, quantidade: 1 })
  await deleteCompositionItem(temporaryItemId)
  summary = await compositionSummary()
  assert.equal(summary.itens.find((item) => item.id === temporaryItemId), undefined)
  assert.equal(summary.itens.find((item) => item.id === initialBow.id)?.partes.some((part) => part.itemId === temporaryItemId), false)

  const kit = summary.itens.find((item) => item.id === boxProduct.id)!
  const bagId = summary.itens.find((item) => item.nome === 'Saquinho transparente')!.id
  const milkId = summary.itens.find((item) => item.nome === 'Caixa Milk')!.id
  const input = {
    nome: 'Caixas personalizadas', totalUnidades: 12, multiplicador: 1, embalagemId: null,
    partes: [{ itemId: boxKit.id, quantidade: 2 }, { itemId: milkId, quantidade: 2 }, { itemId: bagId, quantidade: 2 }]
  }
  await assert.rejects(() => createCompositionKitSize({ ...input, itemId: boxKit.id }))
  await assert.rejects(() => updateCompositionItem(kit.id, { tipo: 'KIT' }), /variações/)
  await createCompositionKitSize({ ...input, itemId: kit.id })
  summary = await compositionSummary()
  const extraSize = summary.tamanhosKit.find((size) => size.totalUnidades === 12)!
  assert.deepEqual(extraSize.partes, input.partes)
  await updateCompositionKitSize(extraSize.id, {
    ...input, nome: 'Caixas personalizadas com três saquinhos',
    partes: input.partes.map((part) => part.itemId === bagId ? { ...part, quantidade: 3 } : part)
  })
  await assert.rejects(() => updateCompositionKitSize(extraSize.id, {
    ...input, partes: [{ itemId: kit.id, quantidade: 5 }]
  }))
  summary = await compositionSummary()
  assert.equal(summary.tamanhosKit.find((size) => size.id === extraSize.id)?.partes[2].quantidade, 3)
  await deleteCompositionKitSize(extraSize.id)
  await assert.rejects(() => deleteCompositionItem(bagId), /variações/)

  const themeId = await createCompositionVariant(kit.id, 'Tema teste')
  await updateCompositionVariant(themeId, 'Tema alterado')
  await deleteCompositionVariant(themeId)

  const material = (name: string) => summary.itens.find((item) => item.nome === name)!
  const buy = async (name: string, quantity: number, value: number, shipping = 0) => {
    const item = material(name)
    await recordCompositionPurchase({
      itemId: item.id, variantId: item.variantes[0].id, quantidade: quantity, valor: value, frete: shipping
    })
  }
  await buy('Papel', 100, 40)
  await buy('Fita cetim nº9', 5000, 17.23)
  await buy('Fita cetim nº9', 10000, 60, 2.77)
  await buy('Fita cetim nº1', 10000, 20)
  await buy('Meia pérola', 100, 10)
  await buy('Saco envelope', 100, 55)
  await buy('Etiqueta de envio', 100, 15)
  await buy('Saquinho transparente', 100, 20)
  const paperBeforePricing = material('Papel')
  await updateCompositionItem(paperBeforePricing.id, { custoReferencia: 0.7, fonteCusto: 'BASE' })
  assert.equal((await compositionSummary('cadastros')).itens.find((item) => item.id === paperBeforePricing.id)?.custoEstimado, 0.7)
  const previewUsingBase = await previewCompositionProduction(kit.id, 1, initialBoxSizes[0].id)
  assert.equal(previewUsingBase.find((item) => item.itemNome === 'Papel')?.custoUnitario, 0.7)
  await updateCompositionItem(paperBeforePricing.id, { fonteCusto: 'MEDIA' })
  assert.equal((await compositionSummary('cadastros')).itens.find((item) => item.id === paperBeforePricing.id)?.custoEstimado, 0.4)
  assert.equal((await compositionSummary('cadastros')).compras.length, 0)
  assert.ok((await compositionSummary('compras')).compras.length > 0)
  await assert.rejects(() => deleteCompositionItem(material('Papel').id), /possui 1 compra/)

  const partial = (await compositionPricingOptions()).find((option) => option.id === initialKit.id)!
  assert.deepEqual(partial.pendencias, ['Cola de silicone', 'Cola quente', 'Impressão'])
  assert.equal(partial.custoEstimado, 5.982667)
  assert.equal(partial.custoIncompleto, true)
  await updateCompositionItem(material('Cola de silicone').id, { custoReferencia: 0.05 })
  await updateCompositionItem(material('Cola quente').id, { custoReferencia: 0.1 })
  await updateCompositionItem(material('Impressão').id, { custoReferencia: 0.15 })

  const options = await compositionPricingOptions()
  const pricedKit = options.find((option) => option.id === initialKit.id)!
  assert.equal(pricedKit.custoPecas, 8.182667)
  assert.equal(pricedKit.custoEmbalagem, 0.2)
  assert.equal(pricedKit.custoEstimado, 8.382667)
  assert.equal(pricedKit.custoIncompleto, false)
  assert.equal(pricedKit.envioPorPedido, null)
  assert.equal(options.find((option) => option.nome === 'Laços · 40 peças')?.custoEstimado, 10.486667)
  assert.equal(options.find((option) => option.nome === 'Laço')?.custoEstimado, 0.170667)
  assert.equal(options.find((option) => option.nome === 'Caixa coração')?.custoEstimado, 0.6)
  const varyingCosts = options.filter((option) => option.produtoNome === 'Caixinhas')
  const marginOptions = { ...shopeeInput, value: 0.35, discountPercent: 0.2 }
  const batchPrices = simulateShopeeMargins(varyingCosts, marginOptions)
  assert.equal(batchPrices.size, varyingCosts.length)
  for (const option of varyingCosts) {
    const result = batchPrices.get(option.id)
    assert.ok(result && 'fullPrice' in result)
    assert.deepEqual(result, simulateShopee({
      ...marginOptions, mode: 'margin', productionCost: option.custoEstimado!
    }))
    assert.ok(result.fullPrice > result.current.finalBuyerPrice)
    assert.ok(result.margin! >= 0.35)
  }
  assert.equal(simulateShopeeMargins([{ ...varyingCosts[0], custoEstimado: null }], marginOptions).size, 0)

  assert.deepEqual(initialBoxSizes.map((size) =>
    options.find((option) => option.id === `tamanho-${size.id}`)?.custoEmbalagem
  ), [0.2, 0.2, 0.4, 0.4, 0.4, 0.6, 0.6, 0.6, 0.6])
  assert.deepEqual(initialBowSizes.map((size) =>
    options.find((option) => option.id === `tamanho-${size.id}`)?.custoEmbalagem
  ), [0.2, 0.2, 0.2, 0.4])

  const bowConsumption = await previewCompositionProduction(bowProduct.id, 2, initialBowSizes[3].id)
  assert.equal(bowConsumption.find((item) => item.itemNome === 'Saquinho transparente')?.quantidade, 4)
  assert.equal(bowConsumption.find((item) => item.itemNome === 'Etiqueta de envio')?.quantidade, 2)
  assert.equal(bowConsumption.find((item) => item.itemNome === 'Saco envelope')?.quantidade, 2)
  assert.equal(bowConsumption.find((item) => item.itemNome === 'Fita cetim nº9')?.quantidade, 2560)
  assert.equal(bowConsumption.find((item) => item.itemNome === 'Fita cetim nº1')?.quantidade, 2560)
  assert.equal(bowConsumption.some((item) => /pérola|cola/i.test(item.itemNome)), false)
  await assert.rejects(() => previewCompositionProduction(kit.id, 1, initialBowSizes[0].id), /não pertence/)

  const kitSizeId = initialBoxSizes[0].id
  const consumptions = await previewCompositionProduction(kit.id, 1, kitSizeId)
  const expected = new Map([
    ['Papel', 10], ['Cola de silicone', 10], ['Impressão', 10], ['Cola quente', 4],
    ['Fita cetim nº9', 128], ['Meia pérola', 4], ['Saquinho transparente', 1], ['Etiqueta de envio', 1], ['Saco envelope', 1]
  ])
  assert.equal(consumptions.length, expected.size)
  for (const consumption of consumptions) assert.equal(consumption.quantidade, expected.get(consumption.itemNome))

  await createCompositionProductionLot({
    itemId: kit.id, variantId: kit.variantes[0].id, kitSizeId, quantidade: 1,
    consumos: consumptions.map((item) => ({
      itemId: item.itemId, variantId: item.varianteId, quantidade: item.quantidade
    }))
  })
  await buy('Papel', 100, 80)
  summary = await compositionSummary()
  assert.equal(summary.lotes.length, 1)
  assert.equal(summary.lotes[0].custoUnitarioEstimado, pricedKit.custoEstimado)
  assert.equal(summary.lotes[0].custoReal, 8.3827)
  assert.equal(summary.tamanhosKit.find((size) => size.id === kitSizeId)?.custoEstimado, 10.382667)
  assert.equal(summary.itens.find((item) => item.id === kit.id)?.estoque, 1)
  assert.equal(material('Papel').estoque, 190)

  const paper = material('Papel')
  await adjustCompositionStock({ itemId: paper.id, variantId: paper.variantes[0].id, quantidade: 10 })
  summary = await compositionSummary()
  assert.equal(material('Papel').estoque, 200)

  const envelopePurchase = summary.compras.find((purchase) => purchase.itemNome === 'Saco envelope')!
  const envelope = material('Saco envelope')
  await updateCompositionPurchase(envelopePurchase.id, {
    itemId: envelope.id, variantId: envelope.variantes[0].id, quantidade: 200, valor: 100
  })
  summary = await compositionSummary()
  assert.equal(material('Saco envelope').estoque, 199)
  await deleteCompositionPurchase(envelopePurchase.id)
  summary = await compositionSummary()
  assert.equal(summary.compras.some((purchase) => purchase.id === envelopePurchase.id), false)
  assert.equal(material('Saco envelope').estoque, -1)

  const legacyUrl = `file:${join(directory, 'legacy.db')}`
  const legacy = createClient({ url: legacyUrl, intMode: 'number' })
  try {
    await legacy.execute('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY)')
    const legacyVersion = 20
    for (let index = 0; index < legacyVersion; index++) {
      await legacy.batch([
        ...migrationStatements(index),
        { sql: 'INSERT INTO schema_migrations (version) VALUES (?)', args: [index + 1] }
      ], 'write')
    }
    await legacy.batch([
      `INSERT INTO composition_items (id, slug, name, kind, unit, reference_cost, created_at, updated_at)
        VALUES (1, 'kit-caixas', 'Kit de caixas', 'KIT', 'un', NULL, 1, 1),
        (2, 'cola', 'Cola', 'MATERIA_PRIMA', 'aplicação', 0.05, 1, 1)`,
      'INSERT INTO composition_kit_sizes (id, kit_item_id, total_units, multiplier) VALUES (1, 1, 5, 1), (2, 1, 10, 2)',
      `INSERT INTO composition_production_lots (operation_key, item_id, kit_size_id, quantity,
        estimated_unit_cost, actual_total_cost, produced_at, created_at) VALUES ('teste', 1, 1, 1, 6, 7, 1, 1), ('teste-10', 1, 2, 1, 8, 9, 1, 1)`
    ], 'write')
    await prepareTursoDatabaseAsync({ url: legacyUrl, authToken: '' }, () => {})
    await prepareTursoDatabaseAsync({ url: legacyUrl, authToken: '' }, () => {})
    assert.equal((await legacy.execute('SELECT MAX(version) AS version FROM schema_migrations')).rows[0].version, MIGRATION_COUNT)
    assert.equal((await legacy.execute('SELECT commercial FROM composition_kit_sizes WHERE id = 1')).rows[0].commercial, 0)
    assert.equal((await legacy.execute('SELECT actual_total_cost FROM composition_production_lots WHERE kit_size_id = 1')).rows[0].actual_total_cost, 7)
    assert.equal((await legacy.execute('SELECT reference_cost FROM composition_items WHERE id = 2')).rows[0].reference_cost, null)
    assert.equal((await legacy.execute('SELECT commercial FROM composition_kit_sizes WHERE id = 2')).rows[0].commercial, 0)
    assert.equal((await legacy.execute("SELECT actual_total_cost FROM composition_production_lots WHERE operation_key = 'teste-10'")).rows[0].actual_total_cost, 9)
    assert.equal((await legacy.execute(`SELECT s.total_units FROM composition_kit_sizes s
      JOIN composition_items i ON i.id = s.kit_item_id
      WHERE i.name = 'Caixinhas' AND i.is_product = 1 AND s.total_units = 10 AND s.commercial = 1`)).rows[0].total_units, 10)
    assert.notEqual((await legacy.execute('SELECT packaging_item_id FROM composition_kit_sizes WHERE id = 2')).rows[0].packaging_item_id, null)
  } finally {
    legacy.close()
  }
  console.log('Composição validada: migração, custos parciais, embalagens, média das compras, lotes e estoque.')
} finally {
  closeDb()
  await rm(directory, { recursive: true, force: true })
}
