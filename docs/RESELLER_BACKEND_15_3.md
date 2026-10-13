# Bloco 15.3 — backend preparado, não ativado

Atualização: rota autenticada `/compras` agora consulta a RPC e monta a prévia existente. Finalização permanece desabilitada. Histórico remoto indisponível por permissão negada no conector; migrations não aplicadas. As referências abaixo a componente sem rota descrevem a preparação anterior, não a integração de leitura atual.

Base 2d89f2f. SQL REAL NÃO EXECUTADO. Nenhuma conexão remota, instalação, tabela nova, edição de migration histórica, rota pública, commit ou push.

## Artefatos e ordem futura

1. `supabase/sql/reseller_catalog.sql`: preço compartilhado, autorização, declaração de grupos, trigger de proteção, consulta autenticada e normalização de grupos para validação MOQ.
2. `supabase/sql/commercial_checkout.sql`: evolução do núcleo transacional existente, wrapper público compatível e entrada explícita para compra interna.

Registradas, sem execução, como `20261013000000_reseller_commercial_catalog.sql` e depois `20261013000001_reseller_commercial_checkout.sql`. São cópias exatas das fontes acima, verificadas por teste para impedir divergência. O runner inventaria 36 migrations e prepara 40 fases (as quatro fases extras de enum são históricas). As 34 migrations e arquivos pendentes do Bloco 5.2 permanecem intactos. Nenhuma tabela nova.

CLI Supabase indisponível: arquivos registrados pelo formato de timestamp já validado pelo runner, sem instalar ferramentas. Registro em disco não valida compilação SQL nem aplica permissões. O runner não foi alterado.

O manifesto do runner é imutável: um banco com plano antigo de 34 migrations rejeita o plano ampliado com `MIGRATION_MANIFEST_CHANGED`. Para esta homologação, provisionar uma stack **nova** local descartável `bemmais-homologation` e registrar o plano completo de 36 desde o início. Não apagar journal ou reaplicar fases confirmadas. Retomada após falha aceita somente o mesmo manifesto e hashes; testes locais simulam a seleção de fases, não rollback PostgreSQL.

## Grupos sem tabela nova

`configure_mixed_purchase_group(supplier,key,offers,minimum)` grava atomicamente a mesma declaração `mixed_config.group` em todas as ofertas: key, supplier_id, revision, offer_ids ordenados, min_qty, authorized_by e authorized_at. Remove membros excluídos preservando o restante do JSON. Exige plataforma autorizada ou membro ativo do fornecedor com catalog.manage, fornecedor ativo com supply_products, ofertas do mesmo fornecedor com Variado permitido e configuração estruturada. Não reduz pisos quantitativos das ofertas/perfil. Configuração administrativa em nome do fornecedor registra o ator real, não inventa autoria dele.

Trigger SECURITY INVOKER impede alteração direta de group ou mudança de fornecedor da oferta agrupada pelo papel authenticated. Usa identidade do papel executor, não flags de cliente. O proprietário das funções é parte do boundary confiável e exige controle de grants na homologação. Configurar grupos usa advisory lock por fornecedor e linhas por UUID com NOWAIT; alterações por scripts privilegiados/legacy continuam sendo fronteira confiável, não operações públicas.

`internal_mixed_group` revalida todas as declarações, IDs, fornecedor, revisão, status, mínimos e configuração. Declaração inconsistente ou membro inativo bloqueia todo o grupo; não há consolidação entre fornecedores. `internal_reseller_commercial_lines` usa uma cópia dos itens para agregação por oferta âncora do grupo, sem mudar referências persistidas no pedido. Configuração textual não é interpretada. MOQ compartilhado da oferta permanece; mínimos distintos por modalidade exigem ofertas distintas já suportadas.

## Consulta e proteção

`reseller_purchase_catalog(org,store,search,page,page_size)` exige auth.uid(), membership ativo, stores.manage, organização ativa, loja publicada da própria organização e capacidade por modalidade (use_dropshipping/buy_mixed_wholesale/buy_closed_grade). Sem bypass para administrador fora da organização de compra. Fornecedores precisam estar ativos com supply_products e ofertas aprovadas/ativas disponibilizadas em listings da própria loja. Essa política conservadora reutiliza estruturas existentes: não oferece descoberta irrestrita de ofertas ou acesso aos custos dos fornecedores.

Busca server-side, paginação por Product Master até 50 e ordenação estável. Consulta projeta preço de compra por listing/variante, fornecedor, MOQ, pisos quantitativos/monetários e grade. Condições indisponíveis ficam sem preço e sem erro interno. Não concede SELECT de SKUs/ofertas/pricing_rules a compradores e não altera published_snapshot, RPCs públicas ou storage público.

`purchase-catalog-dto.ts` valida unknown com schemas estritos, rejeita campos financeiros privados extras e contexto divergente, mantém opções por variante e identifica grupos com namespace supplier. `supplyCatalogContract` remove campos privados de atributos. Componentes continuam sem rota/chamada; preços internos não são persistidos no carrinho público. Novos campos de resposta não são colunas adicionais.

## Preço e cobrança

O algoritmo existente de resolve_platform_price foi extraído para helper interno revogado. O resolver anterior continua platform-only e delega ao mesmo núcleo: não há novo motor de margem. Conserva precedência de pricing_rules por escopo/prioridade/data, custo + valor de plataforma e modalidade. Apenas reseller_cost positivo e coerente em duas casas é projetado. Regras por modalidade permitem preços distintos; sem regra, mantém o comportamento existente do resolver, sem markup inventado. Antes de ativar, revisar preços reais/rules: ausência de regra pode significar margem zero.

Markup Drop não zero, condições textuais, MOQ específico do listing sem escopo, múltiplas grades ativas e preços de grade inconsistentes permanecem bloqueados. Grade precisa de SKUs elegíveis, composição/total coerentes e múltiplos exatos. Preço de pacote, quando cadastrado, deve concordar com os preços resolvidos; não distribuir diferença por heurística.

`create_reseller_purchase_order(org,store,items,address,key)` delega ao único `internal_create_commercial_order`. Comprador vem de auth.uid(), buyer_organization_id do escopo autorizado, seller da organização is_platform ativa neste contexto de compra BemMais. Supplier e stock owner são resolvidos pela oferta; fulfillment owner não é inventado. Persistem-se IDs reais, endereço, snapshots, preço NUMERIC histórico e reservas existentes, dentro da transação. Frontend não fornece preço/custo/owner/group; modalidade é apenas expectativa vinculada ao listing. Não trocar listing silenciosamente.

Fingerprint inclui contexto de compra interna, distinguindo-o do consumidor, e preserva o fingerprint público anterior. Retry igual retorna mesmo pedido antes de nova cobrança/reserva; intenção divergente gera conflito. Permissão é verificada antes de retornar pedido interno existente.

**Público:** create_storefront_order mantém assinatura, retail_price e MOQ por linha da migration 20261009003858. Nenhum parâmetro público alterna para preço de fornecimento. A proposta anterior 15.2 de validar em lote o storefront foi restrita à compra interna para respeitar a preservação do consumidor solicitada agora. Teste estático 15.2 atualizado; rotas e Store Builder intactos.

## Concorrência e limites de prontidão

Checkout bloqueia fatos de autorização, ofertas/membros dos grupos, perfis e referências comerciais antes de resolver preço. SHARE NOWAIT gera retry seguro em vez de esperar editores em ordem inversa. Locks de owner/SKU e reserva permanecem. SHARE nas tabelas pricing_rules e grade_compositions evita phantoms, mas pode bloquear edições não relacionadas nessas estruturas: medir duração/desempenho no Bloco 14. Não é lock global de estoque.

Catálogo é prévia; preço pode mudar até checkout. Antes de habilitar, a UX precisa de prévia/reconfirmação comercial de mudanças de preço. O contrato puro ainda retorna readyForCheckout:false. Consulta SQL usa laços por produto/variante, numa RPC paginada; perfilar cargas reais/quantidade de variantes na homologação e otimizar se necessário, sem prometer performance não medida.

Pedidos/frete/pagamentos não foram ativados. Frete permanece no comportamento anterior do checkout, sem cotação real; não declarar operação comercial pronta para cobrança com logística indefinida. Estoque não controlado permanece sem reserva fictícia.

## Bloco 14: testes SQL adicionais

Executar exclusivamente pelo alvo local descartável `bemmais-homologation`, após verificação de identidade pelo mecanismo existente e registro aprovado do SQL. Flag BEMMAIS_ISOLATED_TEST sozinha não identifica ambiente. Não usar URL/credenciais remotas.

- `tests/sql/reseller-commercial.sql`: parâmetros documentados no cabeçalho; requer fixtures locais autorizadas. Testa grupo, bloqueio de update genérico, consulta privada, preço autoritativo, tentativa/retry, intenção divergente, preço manipulado, rollback multi-item, isolamento/RLS e reservas. Termina em ROLLBACK.
- `tests/sql/reseller-commercial-negative.sql`: casos pré-configurados para Drop negado, MOQ, modalidade, grade, grupo inconsistente e mínimo monetário. Exige cobertura mínima e assert de ausência de pedido residual; ROLLBACK.
- `tests/sql/reseller-commercial-race.sql`: duas sessões, mesma chave para retry ou chaves distintas para última unidade; COMMIT somente no banco local descartável. Testar também concorrência com edição de grupos/perfis/custos/pricing_rules.
- `tests/sql/reseller-commercial-observer.sql`: assert de contagem de pedidos/reservas, quantidades e saldo não negativo após corrida. Apenas leitura; não certifica concorrência se as duas sessões não foram executadas.

Esses roteiros não foram adicionados às suites padrão automaticamente: dependem de parâmetros/fixtures e autorização do Bloco 14. Preparar também compras válidas Drop/Grade, múltiplos de grade, duas organizações/fornecedores com grupo de mesmo nome, preços por variante/modalidade e comparação do checkout público com retail_price. Conferir snapshots e on_hand/reserved antes/depois. Testes Node são puros/inspeção de texto: não comprovam compilação SQL, grants efetivos, RLS, atomicidade ou concorrência.

Próximo passo mínimo: revisar as migrations registradas e homologar no Bloco 14; depois, com autorização específica, integrar à área autenticada e carrinho existente com reconfirmação comercial. Sem avançar/ativar automaticamente. Manifesto de arquivos em `docs/BLOCK_15_3_COMMIT_MANIFEST.md`.
