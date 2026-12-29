const migrations: string[] = [
  // 1 — schema inicial
  `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE orders (
    order_sn TEXT PRIMARY KEY,
    shopee_order_id TEXT,
    shopee_status TEXT,
    internal_status TEXT NOT NULL DEFAULT 'NOVO',
    buyer_username TEXT,
    buyer_name TEXT,
    total_amount REAL,
    currency TEXT,
    child_name TEXT,
    note TEXT,
    tracking_number TEXT,
    ship_by_date INTEGER,
    folder_path TEXT,
    label_path TEXT,
    created_at_shopee INTEGER,
    updated_at_shopee INTEGER,
    synced_at INTEGER,
    raw_json TEXT
  );
  CREATE INDEX idx_orders_internal_status ON orders(internal_status);
  CREATE INDEX idx_orders_buyer ON orders(buyer_username);

  CREATE TABLE order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_sn TEXT NOT NULL REFERENCES orders(order_sn) ON DELETE CASCADE,
    item_name TEXT NOT NULL,
    model_name TEXT,
    quantity INTEGER NOT NULL DEFAULT 1,
    image_url TEXT,
    item_sku TEXT
  );
  CREATE INDEX idx_order_items_order ON order_items(order_sn);

  CREATE TABLE conversations (
    conversation_id TEXT PRIMARY KEY,
    buyer_username TEXT NOT NULL,
    buyer_avatar TEXT,
    last_message_at INTEGER,
    last_message_preview TEXT,
    unread_count INTEGER NOT NULL DEFAULT 0,
    raw_json TEXT
  );
  CREATE INDEX idx_conversations_buyer ON conversations(buyer_username);

  CREATE TABLE messages (
    message_id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    order_sn TEXT,
    direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
    content_type TEXT NOT NULL DEFAULT 'text',
    content TEXT NOT NULL DEFAULT '',
    image_url TEXT,
    created_at INTEGER NOT NULL,
    raw_json TEXT
  );
  CREATE INDEX idx_messages_conversation ON messages(conversation_id, created_at);
  CREATE INDEX idx_messages_order ON messages(order_sn);

  CREATE TABLE status_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_sn TEXT NOT NULL REFERENCES orders(order_sn) ON DELETE CASCADE,
    from_status TEXT,
    to_status TEXT NOT NULL,
    changed_at INTEGER NOT NULL
  );
  CREATE INDEX idx_status_history_order ON status_history(order_sn);
  `,
  // 2 — eventos da Shopee (rastreio, avaliação, pagamento) + campos no pedido
  `
  ALTER TABLE orders ADD COLUMN logistics_status TEXT;
  ALTER TABLE orders ADD COLUMN delivered_at INTEGER;
  ALTER TABLE orders ADD COLUMN rating_star INTEGER;
  ALTER TABLE orders ADD COLUMN rating_comment TEXT;
  ALTER TABLE orders ADD COLUMN rated_at INTEGER;
  ALTER TABLE orders ADD COLUMN escrow_amount REAL;
  ALTER TABLE orders ADD COLUMN escrow_released_at INTEGER;

  CREATE TABLE order_events (
    event_key TEXT PRIMARY KEY,
    order_sn TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('logistics', 'rating', 'finance', 'status')),
    description TEXT NOT NULL,
    happened_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    seen INTEGER NOT NULL DEFAULT 0,
    raw_json TEXT
  );
  CREATE INDEX idx_order_events_order ON order_events(order_sn, happened_at);
  CREATE INDEX idx_order_events_seen ON order_events(seen, happened_at);
  `,
  // 3 — fase logística derivada dos checkpoints (guarda a mais avançada já vista)
  `
  ALTER TABLE orders ADD COLUMN logistics_phase TEXT;
  CREATE INDEX idx_orders_logistics_phase ON orders(logistics_phase);
  `,
  // 4 — etapas de produção cadastráveis, no lugar da lista fixa no código.
  //     As etapas antigas viram linhas aqui para nada se perder; as que
  //     descreviam transporte (Enviado/Concluído) saem, porque isso agora é
  //     fase logística, não etapa nossa.
  `
  CREATE TABLE workflow_stages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    color TEXT
  );
  CREATE TABLE stage_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stage_id INTEGER NOT NULL REFERENCES workflow_stages(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    kind TEXT NOT NULL,
    position INTEGER NOT NULL
  );
  CREATE INDEX idx_stage_actions_stage ON stage_actions(stage_id, position);

  ALTER TABLE orders ADD COLUMN stage_id INTEGER REFERENCES workflow_stages(id);
  CREATE INDEX idx_orders_stage ON orders(stage_id);

  INSERT INTO workflow_stages (id, name, position, color) VALUES
    (1, 'Novo',              1, '#64748b'),
    (2, 'Aguardando info',   2, '#f59e0b'),
    (3, 'Criar arquivos',    3, '#3b82f6'),
    (4, 'Pronto p/ imprimir',4, '#8b5cf6'),
    (5, 'Impresso',          5, '#06b6d4'),
    (6, 'Embalado',          6, '#22c55e');

  INSERT INTO stage_actions (stage_id, label, kind, position) VALUES
    (2, 'Abrir conversa',     'ABRIR_MENSAGENS', 1),
    (2, 'Avançar etapa',      'AVANCAR',         2),
    (3, 'Criar pasta',        'CRIAR_PASTA',     1),
    (3, 'Abrir pasta',        'ABRIR_PASTA',     2),
    (3, 'Avançar etapa',      'AVANCAR',         3),
    (4, 'Abrir pasta',        'ABRIR_PASTA',     1),
    (4, 'Gerar etiqueta',     'GERAR_ETIQUETA',  2),
    (4, 'Avançar etapa',      'AVANCAR',         3),
    (1, 'Avançar etapa',      'AVANCAR',         1),
    (5, 'Avançar etapa',      'AVANCAR',         1),
    (6, 'Avançar etapa',      'AVANCAR',         1);

  UPDATE orders SET stage_id = CASE internal_status
    WHEN 'NOVO'                 THEN 1
    WHEN 'AGUARDANDO_INFO'      THEN 2
    WHEN 'CRIAR_ARQUIVOS'       THEN 3
    WHEN 'PRONTO_PARA_IMPRIMIR' THEN 4
    WHEN 'IMPRESSO'             THEN 5
    ELSE 6
  END;
  `,
  // 5 — chat e etiqueta saíram do app: o webchat exige login próprio e os
  //     endpoints de etiqueta respondem 404. As ações que dependiam deles
  //     viravam botões que só sabiam falhar. As tabelas de conversa ficam:
  //     são histórico, e migração não se reescreve.
  `
  DELETE FROM stage_actions WHERE kind IN ('GERAR_ETIQUETA', 'ABRIR_MENSAGENS');
  `,
  // 6 — código numérico de progresso de envio. Já vinha no card e era
  //     descartado; é ele que separa "etiqueta gerada" (1) de "aguardando" (9).
  `
  ALTER TABLE orders ADD COLUMN logistics_code INTEGER;
  CREATE INDEX idx_orders_logistics_code ON orders(logistics_code);
  `,
  // 7 — campos que o card já trazia e a listagem precisa para ser útil:
  //     o texto que a Shopee usa para explicar o estado, forma de pagamento,
  //     transportadora, destino e o link do pedido no Seller Center.
  `
  ALTER TABLE orders ADD COLUMN status_description TEXT;
  ALTER TABLE orders ADD COLUMN payment_method TEXT;
  ALTER TABLE orders ADD COLUMN carrier TEXT;
  ALTER TABLE orders ADD COLUMN shipping_city TEXT;
  ALTER TABLE orders ADD COLUMN shopee_url_path TEXT;
  `,
  // 8 — o pacote tem mais de um código: o da transportadora (BR…/AP…BR dos
  //     Correios) e o interno da Shopee (OFG…). O QR da etiqueta traz um
  //     deles, então os dois precisam ser pesquisáveis.
  `
  ALTER TABLE orders ADD COLUMN package_number TEXT;
  CREATE INDEX idx_orders_package_number ON orders(package_number);
  `,
  // 9 — campos **nossos**, calculados quando o pedido entra.
  //     Antes a aba era recalculada em toda leitura e o filtro de recebimentos
  //     repetia a mesma regra em SQL com LIKE nos textos da Shopee: duas cópias
  //     da mesma decisão, que podiam divergir sem ninguém notar. Agora a
  //     tradução acontece uma vez, na fronteira, e o resto do app só lê daqui.
  `
  ALTER TABLE orders ADD COLUMN tab TEXT;
  ALTER TABLE orders ADD COLUMN ready_to_post INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX idx_orders_tab ON orders(tab);
  `,
  // 10 — extrato financeiro por pedido, com as taxas separadas.
  //      Colunas com nomes nossos: os campos da Shopee (MERCHANDISE_SUBTOTAL,
  //      FEES_AND_CHARGES…) são traduzidos no client e não chegam até aqui. O
  //      raw_json fica junto para que uma taxa nova que a Shopee invente possa
  //      ser identificada depois, sem rebaixar centenas de extratos de novo.
  `
  CREATE TABLE order_income (
    order_sn TEXT PRIMARY KEY REFERENCES orders(order_sn) ON DELETE CASCADE,
    valor_produtos REAL,
    valor_frete REAL,
    desconto_cupons REAL,
    taxa_comissao REAL,
    taxa_servico REAL,
    outras_taxas REAL,
    valor_recebido REAL,
    recebido_em INTEGER,
    atualizado_em INTEGER NOT NULL,
    raw_json TEXT
  );
  `,
  // 11 — data prevista de liberação. O `released_time` da Shopee guarda a
  //      **previsão** enquanto o dinheiro não sai, então tratá-lo como
  //      "recebido" mandava pedido não pago para a aba Concluído.
  `
  ALTER TABLE order_income ADD COLUMN previsto_para INTEGER;
  `,
  // 12 — quantas caixas o item representa. A variação diz "20 peças / 4 de
  //      cada modelo", então o número está no texto; guardar o valor lido
  //      permite somar caixas vendidas sem reinterpretar string em consulta.
  `
  ALTER TABLE order_items ADD COLUMN pecas INTEGER;
  `,
  // 13 — catálogo de produtos, e o vínculo pedido → produto.
  //      Os ids já vinham no card: o `item_sku` guardava, com nome errado, o
  //      `item_id` da Shopee nos 706 itens vendidos. Renomear para o que é
  //      permite ligar pedido a produto sem uma requisição; o `model_id`
  //      (variação) sai do reprocessamento dos JSONs salvos.
  `
  CREATE TABLE products (
    item_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    image_url TEXT,
    price REAL,
    stock INTEGER,
    active INTEGER,
    -- Linha de fabricação. NULL = a padrão, que é o caso de quase todo tema.
    line_id INTEGER,
    synced_at INTEGER,
    raw_json TEXT
  );

  CREATE TABLE product_variations (
    model_id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL,
    name TEXT,
    pecas INTEGER,
    price REAL,
    stock INTEGER
  );
  CREATE INDEX idx_variations_item ON product_variations(item_id);

  ALTER TABLE order_items ADD COLUMN item_id TEXT;
  ALTER TABLE order_items ADD COLUMN model_id TEXT;
  UPDATE order_items SET item_id = item_sku WHERE item_sku GLOB '[0-9]*';
  CREATE INDEX idx_order_items_item ON order_items(item_id);
  `,
  // 14 — insumos, suas cores e o que se compra deles.
  //      A cor é variante do mesmo insumo, não insumo separado: a receita pede
  //      "26cm de fita nº9" sem dizer a cor (quem decide é o tema), mas o
  //      estoque e o preço pago são de cada cor.
  `
  CREATE TABLE supplies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    -- Unidade em que se compra e se consome: folha, ml, cm, m, un.
    unit TEXT NOT NULL,
    -- Abaixo disso o insumo aparece como acabando. NULL = sem alerta.
    min_stock REAL,
    notes TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE supply_variants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supply_id INTEGER NOT NULL REFERENCES supplies(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    UNIQUE(supply_id, name)
  );

  CREATE TABLE purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    variant_id INTEGER NOT NULL REFERENCES supply_variants(id) ON DELETE CASCADE,
    quantity REAL NOT NULL,
    total REAL NOT NULL,
    -- Frete entra no custo: 1000 folhas por 300 + 20 de frete custam 0,32 cada.
    shipping REAL NOT NULL DEFAULT 0,
    bought_at INTEGER NOT NULL,
    supplier TEXT,
    notes TEXT,
    created_at INTEGER NOT NULL
  );

  -- Estoque é o saldo dos movimentos, não um número guardado: assim dá para
  -- responder "por que tenho isso" e refazer a conta quando algo muda.
  CREATE TABLE stock_moves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    variant_id INTEGER NOT NULL REFERENCES supply_variants(id) ON DELETE CASCADE,
    -- Positivo entra, negativo sai.
    quantity REAL NOT NULL,
    reason TEXT NOT NULL,
    -- Chave de idempotência ('pedido:<order_sn>:<variant_id>'): a baixa
    -- automática roda a cada sincronização e não pode descontar duas vezes.
    ref TEXT UNIQUE,
    order_sn TEXT,
    purchase_id INTEGER,
    happened_at INTEGER NOT NULL,
    notes TEXT
  );
  CREATE INDEX idx_moves_variant ON stock_moves(variant_id);
  `,
  // 15 — o que se fabrica, e com o quê.
  //      Uma receita pode pedir outra receita (laço dentro da caixa milk), e o
  //      conjunto de receitas de caixa forma uma linha de fabricação. O produto
  //      aponta para a linha, que é como "estas caixas se fazem assim".
  `
  CREATE TABLE production_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE recipes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- NULL = componente reutilizável (o laço), que serve a qualquer linha.
    line_id INTEGER REFERENCES production_lines(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    -- CAIXA (um dos modelos do kit) · COMPONENTE · EMBALAGEM (uma por pedido).
    kind TEXT NOT NULL,
    -- Quanto uma execução rende. Um laço rende 1; uma fôrma poderia render 4.
    yields REAL NOT NULL DEFAULT 1,
    position INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE recipe_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    supply_id INTEGER REFERENCES supplies(id) ON DELETE CASCADE,
    child_recipe_id INTEGER REFERENCES recipes(id) ON DELETE CASCADE,
    -- NULL é "um pouco": cola e tinta entram na lista do que é preciso ter,
    -- mas não têm quantidade certa, então não custam nem baixam estoque.
    quantity REAL,
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_recipe_items_recipe ON recipe_items(recipe_id);
  `,

  // 16 — listagem principal filtra por aba e ordena pelos pedidos recentes.
  `
  CREATE INDEX idx_orders_tab_created
    ON orders(tab, created_at_shopee DESC, order_sn DESC);
  `,

  // 17 — domínio independente de composição e produção.
  // Não referencia pedidos nem catálogo da Shopee: primeiro validamos o que é
  // fabricado, seus custos e estoque; a integração comercial vem depois.
  `
  CREATE TABLE composition_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT UNIQUE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('MATERIA_PRIMA', 'COMPONENTE', 'CAIXA', 'KIT')),
    unit TEXT NOT NULL,
    sellable INTEGER NOT NULL DEFAULT 0,
    stock_controlled INTEGER NOT NULL DEFAULT 0,
    reference_cost REAL,
    waste_percent REAL NOT NULL DEFAULT 0,
    notes TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE composition_variants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL REFERENCES composition_items(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    UNIQUE(item_id, name)
  );

  CREATE TABLE composition_parts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parent_item_id INTEGER NOT NULL REFERENCES composition_items(id) ON DELETE CASCADE,
    child_item_id INTEGER NOT NULL REFERENCES composition_items(id) ON DELETE RESTRICT,
    -- NULL significa quantidade ainda não medida; aparece como pendência e
    -- não participa do custo até ser preenchida.
    quantity REAL CHECK(quantity IS NULL OR quantity > 0),
    position INTEGER NOT NULL DEFAULT 0,
    CHECK(parent_item_id != child_item_id),
    UNIQUE(parent_item_id, child_item_id)
  );
  CREATE INDEX idx_composition_parts_parent ON composition_parts(parent_item_id);
  CREATE INDEX idx_composition_parts_child ON composition_parts(child_item_id);

  CREATE TABLE composition_kit_sizes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kit_item_id INTEGER NOT NULL REFERENCES composition_items(id) ON DELETE CASCADE,
    total_units INTEGER NOT NULL CHECK(total_units > 0),
    multiplier REAL NOT NULL CHECK(multiplier > 0),
    UNIQUE(kit_item_id, total_units)
  );

  CREATE TABLE composition_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    operation_key TEXT NOT NULL UNIQUE,
    item_id INTEGER NOT NULL REFERENCES composition_items(id) ON DELETE RESTRICT,
    variant_id INTEGER REFERENCES composition_variants(id) ON DELETE RESTRICT,
    quantity REAL NOT NULL CHECK(quantity > 0),
    total REAL NOT NULL CHECK(total >= 0),
    shipping REAL NOT NULL DEFAULT 0 CHECK(shipping >= 0),
    bought_at INTEGER NOT NULL,
    supplier TEXT,
    notes TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_composition_purchases_item ON composition_purchases(item_id);

  CREATE TABLE composition_production_lots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    operation_key TEXT NOT NULL UNIQUE,
    item_id INTEGER NOT NULL REFERENCES composition_items(id) ON DELETE RESTRICT,
    quantity REAL NOT NULL CHECK(quantity > 0),
    estimated_unit_cost REAL NOT NULL,
    actual_total_cost REAL NOT NULL,
    produced_at INTEGER NOT NULL,
    notes TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE composition_lot_consumptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lot_id INTEGER NOT NULL REFERENCES composition_production_lots(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES composition_items(id) ON DELETE RESTRICT,
    variant_id INTEGER REFERENCES composition_variants(id) ON DELETE RESTRICT,
    quantity REAL NOT NULL CHECK(quantity > 0),
    unit_cost REAL NOT NULL,
    total_cost REAL NOT NULL
  );

  CREATE TABLE composition_stock_moves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL REFERENCES composition_items(id) ON DELETE RESTRICT,
    variant_id INTEGER REFERENCES composition_variants(id) ON DELETE RESTRICT,
    quantity REAL NOT NULL,
    unit_cost REAL,
    reason TEXT NOT NULL CHECK(reason IN ('COMPRA', 'PRODUCAO_ENTRADA', 'PRODUCAO_CONSUMO', 'AJUSTE')),
    purchase_id INTEGER REFERENCES composition_purchases(id) ON DELETE SET NULL,
    lot_id INTEGER REFERENCES composition_production_lots(id) ON DELETE SET NULL,
    happened_at INTEGER NOT NULL,
    notes TEXT
  );
  CREATE INDEX idx_composition_stock_item ON composition_stock_moves(item_id, variant_id);
  `,

  // 18 — identifica no lote o tema/versão e o tamanho comercial do kit.
  `
  ALTER TABLE composition_production_lots
    ADD COLUMN variant_id INTEGER REFERENCES composition_variants(id) ON DELETE RESTRICT;
  ALTER TABLE composition_production_lots
    ADD COLUMN kit_size_id INTEGER REFERENCES composition_kit_sizes(id) ON DELETE RESTRICT;
  UPDATE composition_items SET stock_controlled = 1 WHERE slug = 'kit-caixas';
  `,

  // 19 — cola e tinta são estimadas por aplicação enquanto não há medição física.
  `
  UPDATE composition_items
    SET unit = 'aplicação', reference_cost = 0.05, stock_controlled = 1, updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
    WHERE slug = 'cola';
  UPDATE composition_items
    SET unit = 'aplicação', reference_cost = 0.05, stock_controlled = 0, updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
    WHERE slug = 'tinta';
  UPDATE composition_parts
    SET quantity = 1
    WHERE child_item_id IN (SELECT id FROM composition_items WHERE slug IN ('cola', 'tinta'));
  `,
  // 20 — parcelas do frete. O total pago pelo comprador pode incluir frete,
  //      mas a Shopee também registra o custo logístico e o subsídio dela.
  `
  ALTER TABLE order_income ADD COLUMN frete_pago_comprador REAL;
  ALTER TABLE order_income ADD COLUMN custo_frete REAL;
  ALTER TABLE order_income ADD COLUMN subsidio_frete_shopee REAL;
  `,

  // 21 — receitas e embalagens comerciais dos kits de caixas e de laços.
  `
  ALTER TABLE composition_kit_sizes ADD COLUMN packaging_item_id INTEGER
    REFERENCES composition_items(id) ON DELETE RESTRICT;
  ALTER TABLE composition_kit_sizes ADD COLUMN commercial INTEGER NOT NULL DEFAULT 1
    CHECK(commercial IN (0, 1));

  UPDATE composition_items SET
    reference_cost = CASE WHEN reference_cost = 0.05 THEN NULL ELSE reference_cost END,
    name = CASE slug WHEN 'cola' THEN 'Cola de silicone' ELSE 'Impressão' END
  WHERE (slug = 'cola' AND name = 'Cola') OR (slug = 'tinta' AND name = 'Tinta');

  WITH catalog(slug, name, kind, unit, sellable, stock_controlled, notes) AS (VALUES
    ('papel', 'Papel', 'MATERIA_PRIMA', 'folha', 0, 1, NULL),
    ('cola', 'Cola de silicone', 'MATERIA_PRIMA', 'aplicação', 0, 1, NULL),
    ('tinta', 'Impressão', 'MATERIA_PRIMA', 'aplicação', 0, 0, NULL),
    ('cola-quente', 'Cola quente', 'MATERIA_PRIMA', 'aplicação', 0, 1, NULL),
    ('fita-cetim-9', 'Fita cetim nº9', 'MATERIA_PRIMA', 'cm', 0, 1, 'Rolo padrão de 50 m (5.000 cm).'),
    ('fita-cetim-1', 'Fita cetim nº1', 'MATERIA_PRIMA', 'cm', 0, 1, 'Rolo padrão de 100 m (10.000 cm).'),
    ('meia-perola', 'Meia pérola', 'MATERIA_PRIMA', 'un', 0, 1, NULL),
    ('saco', 'Saco envelope', 'MATERIA_PRIMA', 'un', 0, 1, NULL),
    ('saquinho-individual', 'Saquinho transparente', 'MATERIA_PRIMA', 'un', 0, 1, NULL),
    ('etiqueta', 'Etiqueta de envio', 'MATERIA_PRIMA', 'un', 0, 1, NULL),
    ('adesivo-kit-lacos', 'Adesivo do kit de laços', 'MATERIA_PRIMA', 'un', 0, 1, NULL),
    ('laco-avulso', 'Laço avulso', 'COMPONENTE', 'un', 1, 0, NULL),
    ('laco', 'Laço com pérola', 'COMPONENTE', 'un', 0, 0, NULL),
    ('caixa-piramide', 'Caixa pirâmide', 'CAIXA', 'un', 0, 0, NULL),
    ('caixa-milk', 'Caixa Milk', 'CAIXA', 'un', 0, 0, NULL),
    ('caixa-coracao', 'Caixa coração', 'CAIXA', 'un', 0, 0, NULL),
    ('maleta-quadrada', 'Maleta quadrada', 'CAIXA', 'un', 0, 0, NULL),
    ('maleta-redonda', 'Maleta redonda', 'CAIXA', 'un', 0, 0, NULL),
    ('embalagem-caixas-1', 'Embalagem de caixas · 1 saquinho', 'COMPONENTE', 'un', 0, 0, NULL),
    ('embalagem-caixas-2', 'Embalagem de caixas · 2 saquinhos', 'COMPONENTE', 'un', 0, 0, NULL),
    ('embalagem-caixas-3', 'Embalagem de caixas · 3 saquinhos', 'COMPONENTE', 'un', 0, 0, NULL),
    ('embalagem-lacos-1', 'Embalagem de laços · 1 saquinho', 'COMPONENTE', 'un', 0, 0, NULL),
    ('embalagem-lacos-2', 'Embalagem de laços · 2 saquinhos', 'COMPONENTE', 'un', 0, 0, NULL),
    ('kit-caixas', 'Kit de caixas', 'KIT', 'un', 1, 1, NULL),
    ('kit-lacos', 'Kit de laços', 'KIT', 'un', 1, 1, NULL)
  )
  INSERT INTO composition_items (slug, name, kind, unit, sellable, stock_controlled, notes, created_at, updated_at)
    SELECT slug, name, kind, unit, sellable, stock_controlled, notes, unixepoch() * 1000, unixepoch() * 1000
    FROM catalog WHERE EXISTS (SELECT 1 FROM composition_items WHERE slug = 'kit-caixas')
      OR NOT EXISTS (SELECT 1 FROM composition_items)
    ON CONFLICT(slug) DO NOTHING;

  UPDATE composition_items SET name = CASE slug
    WHEN 'laco' THEN 'Laço com pérola'
    WHEN 'saco' THEN 'Saco envelope'
    WHEN 'saquinho-individual' THEN 'Saquinho transparente'
    WHEN 'etiqueta' THEN 'Etiqueta de envio' END
  WHERE (slug, name) IN (('laco', 'Laço'), ('saco', 'Saco'),
    ('saquinho-individual', 'Saquinho individual'), ('etiqueta', 'Etiqueta'));

  UPDATE composition_items SET notes = CASE slug
    WHEN 'fita-cetim-9' THEN 'Rolo padrão de 50 m (5.000 cm).'
    WHEN 'fita-cetim-1' THEN 'Rolo padrão de 100 m (10.000 cm).' END
  WHERE slug IN ('fita-cetim-9', 'fita-cetim-1') AND notes IS NULL;

  INSERT INTO composition_variants (item_id, name)
    SELECT i.id, 'Padrão' FROM composition_items i
    WHERE i.slug IS NOT NULL AND NOT EXISTS (SELECT 1 FROM composition_variants WHERE item_id = i.id)
    ON CONFLICT(item_id, name) DO NOTHING;

  DELETE FROM composition_parts
    WHERE parent_item_id = (SELECT id FROM composition_items WHERE slug = 'laco')
      AND child_item_id IN (SELECT id FROM composition_items WHERE slug IN ('fita-cetim-9', 'fita-cetim-1'))
      AND EXISTS (SELECT 1 FROM composition_items WHERE slug = 'laco-avulso');

  WITH boxes(slug, position) AS (VALUES
    ('caixa-piramide', 1), ('caixa-milk', 2), ('caixa-coracao', 3),
    ('maleta-quadrada', 4), ('maleta-redonda', 5)
  ), box_packaging(slug, bags) AS (VALUES
    ('embalagem-caixas-1', 1), ('embalagem-caixas-2', 2), ('embalagem-caixas-3', 3)
  ), bow_packaging(slug, bags) AS (VALUES
    ('embalagem-lacos-1', 1), ('embalagem-lacos-2', 2)
  ), parts(parent, child, quantity, position) AS (
    VALUES ('laco-avulso', 'fita-cetim-9', 32, 1), ('laco-avulso', 'fita-cetim-1', 32, 2),
      ('laco', 'laco-avulso', 1, 1), ('laco', 'meia-perola', 1, 2), ('kit-lacos', 'laco-avulso', 1, 1)
    UNION ALL SELECT slug, 'papel', 1, 1 FROM boxes
    UNION ALL SELECT slug, 'cola', 1, 2 FROM boxes
    UNION ALL SELECT slug, 'tinta', 1, 3 FROM boxes
    UNION ALL SELECT slug, 'laco', 1, 4 FROM boxes WHERE position <= 2
    UNION ALL SELECT slug, 'cola-quente', 1, 5 FROM boxes WHERE position <= 2
    UNION ALL SELECT 'kit-caixas', slug, 1, position FROM boxes
    UNION ALL SELECT slug, 'saco', 1, 1 FROM box_packaging
    UNION ALL SELECT slug, 'etiqueta', 1, 2 FROM box_packaging
    UNION ALL SELECT slug, 'saquinho-individual', bags, 3 FROM box_packaging
    UNION ALL SELECT slug, 'adesivo-kit-lacos', 1, 1 FROM bow_packaging
    UNION ALL SELECT slug, 'saquinho-individual', bags, 2 FROM bow_packaging
  )
  INSERT INTO composition_parts (parent_item_id, child_item_id, quantity, position)
    SELECT p.id, c.id, parts.quantity, parts.position FROM parts
    JOIN composition_items p ON p.slug = parts.parent JOIN composition_items c ON c.slug = parts.child
    WHERE EXISTS (SELECT 1 FROM composition_items WHERE slug = 'kit-caixas')
    ON CONFLICT(parent_item_id, child_item_id) DO NOTHING;

  UPDATE composition_kit_sizes SET commercial = 0 WHERE total_units = 5
    AND kit_item_id = (SELECT id FROM composition_items WHERE slug = 'kit-caixas');

  WITH sizes(kit, units, multiplier, packaging) AS (VALUES
    ('kit-caixas', 10, 2, 'embalagem-caixas-1'), ('kit-caixas', 15, 3, 'embalagem-caixas-1'),
    ('kit-caixas', 20, 4, 'embalagem-caixas-2'), ('kit-caixas', 25, 5, 'embalagem-caixas-2'),
    ('kit-caixas', 30, 6, 'embalagem-caixas-2'), ('kit-caixas', 35, 7, 'embalagem-caixas-3'),
    ('kit-caixas', 40, 8, 'embalagem-caixas-3'), ('kit-caixas', 45, 9, 'embalagem-caixas-3'),
    ('kit-caixas', 50, 10, 'embalagem-caixas-3'),
    ('kit-lacos', 10, 10, 'embalagem-lacos-1'), ('kit-lacos', 20, 20, 'embalagem-lacos-1'),
    ('kit-lacos', 30, 30, 'embalagem-lacos-1'), ('kit-lacos', 40, 40, 'embalagem-lacos-2')
  )
  INSERT INTO composition_kit_sizes (kit_item_id, total_units, multiplier, packaging_item_id)
    SELECT k.id, sizes.units, sizes.multiplier, p.id FROM sizes
    JOIN composition_items k ON k.slug = sizes.kit JOIN composition_items p ON p.slug = sizes.packaging
    WHERE true ON CONFLICT(kit_item_id, total_units) DO UPDATE
      SET packaging_item_id = excluded.packaging_item_id;

  `,

  // 22 — fonte do custo por insumo e embalagem compartilhada entre tamanhos.
  `
  ALTER TABLE composition_items ADD COLUMN cost_source TEXT CHECK(cost_source IN ('BASE', 'MEDIA'));
  ALTER TABLE composition_items ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE composition_kit_sizes ADD COLUMN packaging_override_part_id INTEGER
    REFERENCES composition_parts(id) ON DELETE RESTRICT;
  ALTER TABLE composition_kit_sizes ADD COLUMN packaging_override_quantity REAL
    CHECK(packaging_override_quantity IS NULL OR packaging_override_quantity > 0);

  WITH originals(duplicate, base) AS (VALUES
    ('embalagem-caixas-2', 'embalagem-caixas-1'), ('embalagem-caixas-3', 'embalagem-caixas-1'),
    ('embalagem-lacos-2', 'embalagem-lacos-1')
  ), matches AS (
    SELECT old.id AS old_id, base.id AS base_id, bag_base.id AS part_id, bag_old.quantity AS bag_quantity
    FROM originals
    JOIN composition_items old ON old.slug = originals.duplicate
    JOIN composition_items base ON base.slug = originals.base
    JOIN composition_items bag ON bag.slug = 'saquinho-individual'
    JOIN composition_parts bag_old ON bag_old.parent_item_id = old.id AND bag_old.child_item_id = bag.id
    JOIN composition_parts bag_base ON bag_base.parent_item_id = base.id AND bag_base.child_item_id = bag.id
    WHERE bag_old.quantity IS NOT NULL AND old.waste_percent = base.waste_percent
      AND NOT EXISTS (
        SELECT child_item_id, quantity FROM composition_parts WHERE parent_item_id = old.id AND child_item_id != bag.id
        EXCEPT
        SELECT child_item_id, quantity FROM composition_parts WHERE parent_item_id = base.id AND child_item_id != bag.id
      )
      AND NOT EXISTS (
        SELECT child_item_id, quantity FROM composition_parts WHERE parent_item_id = base.id AND child_item_id != bag.id
        EXCEPT
        SELECT child_item_id, quantity FROM composition_parts WHERE parent_item_id = old.id AND child_item_id != bag.id
      )
  )
  UPDATE composition_kit_sizes SET (packaging_item_id, packaging_override_part_id, packaging_override_quantity) =
    (SELECT base_id, part_id, bag_quantity FROM matches WHERE old_id = packaging_item_id)
  WHERE packaging_item_id IN (SELECT old_id FROM matches);

  UPDATE composition_items SET name = CASE slug WHEN 'embalagem-caixas-1' THEN 'Embalagem de caixas'
    ELSE 'Embalagem de laços' END
  WHERE (slug, name) IN (
    ('embalagem-caixas-1', 'Embalagem de caixas · 1 saquinho'),
    ('embalagem-lacos-1', 'Embalagem de laços · 1 saquinho')
  );

  UPDATE composition_items SET archived = 1
  WHERE (slug, name) IN (
    ('embalagem-caixas-2', 'Embalagem de caixas · 2 saquinhos'),
    ('embalagem-caixas-3', 'Embalagem de caixas · 3 saquinhos'),
    ('embalagem-lacos-2', 'Embalagem de laços · 2 saquinhos'),
    ('embalagem-envio', 'Embalagem para envio')
  )
    AND NOT EXISTS (SELECT 1 FROM composition_kit_sizes s WHERE s.packaging_item_id = composition_items.id)
    AND NOT EXISTS (SELECT 1 FROM composition_parts p WHERE p.child_item_id = composition_items.id)
    AND NOT EXISTS (SELECT 1 FROM composition_purchases p WHERE p.item_id = composition_items.id)
    AND NOT EXISTS (SELECT 1 FROM composition_stock_moves m WHERE m.item_id = composition_items.id)
    AND NOT EXISTS (SELECT 1 FROM composition_production_lots l WHERE l.item_id = composition_items.id)
    AND NOT EXISTS (SELECT 1 FROM composition_lot_consumptions c WHERE c.item_id = composition_items.id);

  UPDATE composition_kit_sizes SET multiplier = multiplier / 10.0
    WHERE kit_item_id = (SELECT id FROM composition_items WHERE slug = 'kit-lacos')
      AND EXISTS (SELECT 1 FROM composition_parts p
        JOIN composition_items i ON i.id = p.child_item_id
        WHERE p.parent_item_id = composition_kit_sizes.kit_item_id AND i.slug = 'laco-avulso' AND p.quantity = 1);

  WITH normalized(id) AS MATERIALIZED (
    SELECT p.parent_item_id FROM composition_parts p
      JOIN composition_items k ON k.id = p.parent_item_id AND k.slug = 'kit-lacos'
      JOIN composition_items i ON i.id = p.child_item_id AND i.slug = 'laco-avulso'
      WHERE p.quantity = 1
  )
  UPDATE composition_parts SET quantity = quantity * 10
    WHERE parent_item_id IN (SELECT id FROM normalized);

  `,

  // 23 — caixas e laços usam a mesma etiqueta de envio.
  `
  UPDATE composition_parts AS part SET child_item_id = (SELECT id FROM composition_items WHERE slug = 'etiqueta')
    WHERE child_item_id = (SELECT id FROM composition_items WHERE slug = 'adesivo-kit-lacos')
      AND EXISTS (SELECT 1 FROM composition_items WHERE slug = 'etiqueta')
      AND NOT EXISTS (
        SELECT 1 FROM composition_parts existing JOIN composition_items item ON item.id = existing.child_item_id
        WHERE existing.parent_item_id = part.parent_item_id AND item.slug = 'etiqueta'
      );

  UPDATE composition_kit_sizes SET packaging_override_part_id = NULL, packaging_override_quantity = NULL
    WHERE packaging_override_part_id IN (
      SELECT part.id FROM composition_parts part JOIN composition_items item ON item.id = part.child_item_id
      WHERE item.slug = 'adesivo-kit-lacos'
        AND EXISTS (
          SELECT 1 FROM composition_parts existing JOIN composition_items label ON label.id = existing.child_item_id
          WHERE existing.parent_item_id = part.parent_item_id AND label.slug = 'etiqueta'
        )
    );

  DELETE FROM composition_parts AS part
    WHERE child_item_id = (SELECT id FROM composition_items WHERE slug = 'adesivo-kit-lacos')
      AND EXISTS (
        SELECT 1 FROM composition_parts existing JOIN composition_items item ON item.id = existing.child_item_id
        WHERE existing.parent_item_id = part.parent_item_id AND item.slug = 'etiqueta'
      );

  UPDATE composition_items SET archived = 1 WHERE slug = 'adesivo-kit-lacos'
    AND NOT EXISTS (SELECT 1 FROM composition_parts part WHERE part.child_item_id = composition_items.id);

  `,

  // 24 — envelope e etiqueta são consumidos por pedido.
  `
  INSERT INTO composition_items (slug, name, kind, unit, sellable, stock_controlled, created_at, updated_at)
    SELECT 'embalagem-envio-pedido', 'Embalagem de envio', 'COMPONENTE', 'un', 0, 0,
      unixepoch() * 1000, unixepoch() * 1000
    WHERE EXISTS (SELECT 1 FROM composition_items WHERE slug IN ('saco', 'etiqueta'))
    ON CONFLICT(slug) DO NOTHING;

  INSERT INTO composition_variants (item_id, name)
    SELECT id, 'Padrão' FROM composition_items WHERE slug = 'embalagem-envio-pedido'
    ON CONFLICT(item_id, name) DO NOTHING;

  INSERT INTO composition_parts (parent_item_id, child_item_id, quantity, position)
    SELECT shipping.id, material.id, 1, CASE material.slug WHEN 'saco' THEN 1 ELSE 2 END
    FROM composition_items shipping JOIN composition_items material ON material.slug IN ('saco', 'etiqueta')
    WHERE shipping.slug = 'embalagem-envio-pedido'
    ON CONFLICT(parent_item_id, child_item_id) DO NOTHING;

  UPDATE composition_kit_sizes SET packaging_override_part_id = NULL, packaging_override_quantity = NULL
    WHERE packaging_override_part_id IN (
      SELECT part.id FROM composition_parts part
      JOIN composition_items packaging ON packaging.id = part.parent_item_id
      JOIN composition_items material ON material.id = part.child_item_id
      WHERE packaging.slug IN ('embalagem-caixas-1', 'embalagem-caixas-2', 'embalagem-caixas-3',
        'embalagem-lacos-1', 'embalagem-lacos-2') AND material.slug IN ('saco', 'etiqueta')
    );
  DELETE FROM composition_parts
    WHERE parent_item_id IN (SELECT id FROM composition_items WHERE slug IN (
      'embalagem-caixas-1', 'embalagem-caixas-2', 'embalagem-caixas-3', 'embalagem-lacos-1', 'embalagem-lacos-2'
    )) AND child_item_id IN (SELECT id FROM composition_items WHERE slug IN ('saco', 'etiqueta'));

  `,

  // 25 — laço simples, laço com pérola e laço com fitilho têm receitas próprias.
  `
  INSERT INTO composition_items (slug, name, kind, unit, sellable, stock_controlled, created_at, updated_at)
    SELECT 'laco-com-fitilho', 'Laço com fitilho', 'COMPONENTE', 'un', 0, 0,
      unixepoch() * 1000, unixepoch() * 1000
    WHERE EXISTS (SELECT 1 FROM composition_items WHERE slug = 'laco-avulso')
    ON CONFLICT(slug) DO NOTHING;

  INSERT INTO composition_variants (item_id, name)
    SELECT id, 'Padrão' FROM composition_items WHERE slug = 'laco-com-fitilho'
    ON CONFLICT(item_id, name) DO NOTHING;

  WITH parts(slug, quantity, position) AS (VALUES ('laco-avulso', 1, 1), ('fita-cetim-1', 32, 2))
  INSERT INTO composition_parts (parent_item_id, child_item_id, quantity, position)
    SELECT parent.id, child.id, parts.quantity, parts.position FROM parts
    JOIN composition_items parent ON parent.slug = 'laco-com-fitilho'
    JOIN composition_items child ON child.slug = parts.slug
    WHERE true ON CONFLICT(parent_item_id, child_item_id) DO NOTHING;

  UPDATE composition_parts SET child_item_id = (SELECT id FROM composition_items WHERE slug = 'laco-com-fitilho')
    WHERE parent_item_id = (SELECT id FROM composition_items WHERE slug = 'kit-lacos')
      AND child_item_id = (SELECT id FROM composition_items WHERE slug = 'laco-avulso')
      AND NOT EXISTS (
        SELECT 1 FROM composition_parts p JOIN composition_items i ON i.id = p.child_item_id
        WHERE p.parent_item_id = composition_parts.parent_item_id AND i.slug = 'laco-com-fitilho'
      );

  DELETE FROM composition_parts
    WHERE parent_item_id = (SELECT id FROM composition_items WHERE slug = 'laco-avulso')
      AND child_item_id = (SELECT id FROM composition_items WHERE slug = 'fita-cetim-1');

  UPDATE composition_items SET name = 'Laço', sellable = 0
    WHERE slug = 'laco-avulso' AND name = 'Laço avulso';


  INSERT INTO composition_parts (parent_item_id, child_item_id, quantity, position)
    SELECT bow.id, glue.id, 1, 4 FROM composition_items bow JOIN composition_items glue ON glue.slug = 'cola-quente'
    WHERE bow.slug = 'laco'
    ON CONFLICT(parent_item_id, child_item_id) DO NOTHING;

  DELETE FROM composition_parts AS part
    WHERE part.quantity = 1 AND part.position = 5
      AND part.parent_item_id IN (SELECT id FROM composition_items WHERE slug IN ('caixa-milk', 'caixa-piramide'))
      AND part.child_item_id = (SELECT id FROM composition_items WHERE slug = 'cola-quente')
      AND EXISTS (
        SELECT 1 FROM composition_parts bow JOIN composition_items i ON i.id = bow.child_item_id
        WHERE bow.parent_item_id = part.parent_item_id AND i.slug = 'laco'
      );

  `,

  // 26 — a ficha de produto monta variações usando os componentes existentes.
  `
  INSERT INTO composition_items (slug, name, kind, unit, sellable, stock_controlled, created_at, updated_at)
    SELECT 'produto-composicao-' || id,
      CASE slug WHEN 'kit-caixas' THEN 'Caixinhas' WHEN 'kit-lacos' THEN 'Laços' ELSE name END,
      'COMPONENTE', unit, 0, stock_controlled, unixepoch() * 1000, unixepoch() * 1000
    FROM composition_items
    WHERE archived = 0 AND kind <> 'MATERIA_PRIMA' AND (sellable = 1 OR slug IN ('kit-caixas', 'kit-lacos'));

  INSERT INTO composition_variants (item_id, name)
    SELECT id, 'Padrão' FROM composition_items WHERE slug LIKE 'produto-composicao-%';

  INSERT INTO composition_parts (parent_item_id, child_item_id, quantity, position)
    SELECT product.id, base.id, 1, 1 FROM composition_items base
    JOIN composition_items product ON product.slug = 'produto-composicao-' || base.id;

  UPDATE composition_kit_sizes SET kit_item_id = (
    SELECT id FROM composition_items WHERE slug = 'produto-composicao-' || composition_kit_sizes.kit_item_id
  )
  WHERE commercial = 1
    AND EXISTS (SELECT 1 FROM composition_items WHERE slug = 'produto-composicao-' || composition_kit_sizes.kit_item_id)
    AND NOT EXISTS (SELECT 1 FROM composition_production_lots WHERE kit_size_id = composition_kit_sizes.id);

  INSERT INTO composition_kit_sizes (kit_item_id, total_units, multiplier, packaging_item_id,
    packaging_override_part_id, packaging_override_quantity)
    SELECT product.id, size.total_units, size.multiplier, size.packaging_item_id,
      size.packaging_override_part_id, size.packaging_override_quantity
    FROM composition_kit_sizes size
    JOIN composition_items product ON product.slug = 'produto-composicao-' || size.kit_item_id
    WHERE size.commercial = 1;

  UPDATE composition_kit_sizes SET commercial = 0
    WHERE EXISTS (SELECT 1 FROM composition_items WHERE slug = 'produto-composicao-' || kit_item_id);

  UPDATE composition_items SET sellable = CASE WHEN slug LIKE 'produto-composicao-%' THEN 1 ELSE 0 END;
  ALTER TABLE composition_items RENAME COLUMN sellable TO is_product;
  `,

  // 27 — os itens comuns e as receitas das variações são editáveis separadamente.
  `
  ALTER TABLE composition_kit_sizes ADD COLUMN variant_name TEXT;

  CREATE TABLE composition_size_parts (
    size_id INTEGER NOT NULL REFERENCES composition_kit_sizes(id) ON DELETE CASCADE,
    child_item_id INTEGER NOT NULL REFERENCES composition_items(id) ON DELETE RESTRICT,
    quantity REAL CHECK(quantity IS NULL OR quantity > 0),
    position INTEGER NOT NULL,
    PRIMARY KEY (size_id, child_item_id)
  );
  CREATE INDEX idx_composition_size_parts_child ON composition_size_parts(child_item_id);

  WITH lines(size_id, child_item_id, quantity, position) AS (
    SELECT s.id, p.child_item_id, p.quantity * s.multiplier, p.position
    FROM composition_kit_sizes s JOIN composition_parts p ON p.parent_item_id = s.kit_item_id
    WHERE s.commercial = 1
    UNION ALL
    SELECT s.id, p.child_item_id,
      CASE WHEN p.id = s.packaging_override_part_id THEN s.packaging_override_quantity ELSE p.quantity END,
      100000 + p.position
    FROM composition_kit_sizes s JOIN composition_items e ON e.id = s.packaging_item_id
    JOIN composition_parts p ON p.parent_item_id = e.id
    WHERE s.commercial = 1 AND e.waste_percent = 0
    UNION ALL
    SELECT s.id, e.id, 1, 100000
    FROM composition_kit_sizes s JOIN composition_items e ON e.id = s.packaging_item_id
    WHERE s.commercial = 1 AND (e.waste_percent <> 0
      OR NOT EXISTS (SELECT 1 FROM composition_parts WHERE parent_item_id = e.id))
  )
  INSERT INTO composition_size_parts (size_id, child_item_id, quantity, position)
    SELECT size_id, child_item_id,
      CASE WHEN COUNT(quantity) = COUNT(*) THEN SUM(quantity) END, MIN(position)
    FROM lines GROUP BY size_id, child_item_id;

  DELETE FROM composition_parts WHERE parent_item_id IN (
    SELECT kit_item_id FROM composition_kit_sizes WHERE commercial = 1
  );

  INSERT INTO composition_parts (parent_item_id, child_item_id, quantity, position)
    SELECT product.id, material.id, 1, CASE material.slug WHEN 'etiqueta' THEN 1 ELSE 2 END
    FROM composition_items base
    JOIN composition_items product ON product.slug = 'produto-composicao-' || base.id
    JOIN composition_items material ON material.slug IN ('etiqueta', 'saco')
    WHERE base.slug IN ('kit-caixas', 'kit-lacos');

  UPDATE composition_kit_sizes SET variant_name = total_units || ' peças',
    multiplier = 1, packaging_item_id = NULL, packaging_override_part_id = NULL,
    packaging_override_quantity = NULL WHERE commercial = 1;
  `

]

export const MIGRATION_COUNT = migrations.length

function splitStatements(sql: string): string[] {
  const statements: string[] = []
  let current = ''
  let quote: "'" | '"' | null = null
  let lineComment = false
  let blockComment = false

  for (let i = 0; i < sql.length; i++) {
    const char = sql[i]
    const next = sql[i + 1]
    if (lineComment) {
      current += char
      if (char === '\n') lineComment = false
      continue
    }
    if (blockComment) {
      current += char
      if (char === '*' && next === '/') {
        current += next
        i++
        blockComment = false
      }
      continue
    }
    if (!quote && char === '-' && next === '-') {
      current += char + next
      i++
      lineComment = true
      continue
    }
    if (!quote && char === '/' && next === '*') {
      current += char + next
      i++
      blockComment = true
      continue
    }
    if (quote) {
      current += char
      if (char === quote) {
        if (next === quote) {
          current += next
          i++
        } else quote = null
      }
      continue
    }
    if (char === "'" || char === '"') {
      quote = char
      current += char
      continue
    }
    if (char === ';') {
      if (current.trim()) statements.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  if (current.trim()) statements.push(current.trim())
  return statements
}

export function migrationStatements(index: number): string[] {
  return splitStatements(migrations[index])
}
