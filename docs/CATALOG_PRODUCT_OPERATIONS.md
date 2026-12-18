# Edição completa e condições comerciais

- A rota pai de Produtos agora renderiza Outlet no detalhe. O formulário de identidade e as abas de variantes, mídia e conteúdo existentes são reutilizados.
- Campos da Central usam brand_name/category_name/variant_count/offer_count retornados pela RPC real; métricas usam agregados reais.
- Categoria inicialmente ausente pode ser preenchida sem recriar variantes. Trocas entre categorias já definidas continuam protegidas.
- Nunes mantém cadastro em rascunho, sem consultas de ofertas, preços, estoque ou auditoria financeira. Operações comerciais e remoção/restauração são exclusivas de is_platform_admin, inclusive no SQL.
- Remoção lógica: rascunhos/rejeitados/em análise sem ledger, ofertas, lojas ou pedidos são arquivados mediante motivo e updated_at esperado. Referências e auditoria nunca são apagadas. Filtro Arquivado permite localizar; restauração específica retorna para rascunho. Nenhuma remoção foi executada como teste em produção.
- Comercial reutiliza supplier_offers, supplier_offer_variants, pricing_rules, resolve_platform_price e store_listings. Não há preço ou custo em products. Não cria loja, publicação ou cobrança automaticamente.
- Custo base é compartilhado pelas modalidades da oferta. Acréscimo opcional cria regra explícita de SKU/modalidade, afetando todas as ofertas desse SKU. Promoções/regras mais prioritárias podem prevalecer; o resultado exibido sempre vem do SQL. Em branco preserva regras.
- Margem bruta BemMais = acréscimo / fornecimento. Margem bruta da loja = (venda - fornecimento) / venda. Bases zero retornam não calculável. Não inclui frete, impostos, taxas ou outras despesas e não representa lucro líquido.
- Preço público só é alterado em listing existente e compatível; pedido histórico e estoque não são alterados. Valores monetários digitados são normalizados com os helpers de centavos existentes; operações autoritativas usam NUMERIC.
- Migration incremental 20261218190817_catalog_editor_commercial_operations.sql. Homologação SQL de concorrência/rollback com ambiente isolado continua pendente; testes Node não a substituem.
