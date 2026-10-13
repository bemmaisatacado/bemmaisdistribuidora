# Bloco 15.3 — prévia interna e dependência backend

**Atualização:** a proposta abaixo foi autorizada. A implementação SQL preparatória e os limites atuais estão em `docs/RESELLER_BACKEND_15_3.md`. As seções anteriores registram o histórico da preparação, não significam ativação nem execução de banco.

Base 2d89f2f. Sem SQL, migration, conexão remota, instalação ou commit. Não alterar o SQL 15.2 nem as migrations históricas nesta etapa.

## Implementado, mas não ativado

Contrato PurchaseProduct/PurchaseOption agrupa modalidades pelo mesmo Product Master. Só inclui preço de compra autorizado ao revendedor, nunca supply_cost, platform_amount ou regra privada. Variantes mantêm id, SKU, cor/tamanho; opções mantêm store/listing/offer/supplier reais. O componente interno permite busca, quantidades por variante e prévia por modalidade com progresso do mínimo. Recebe dados reais via props; não cria dados nem chama endpoint inexistente.

Interpretação pura reutiliza identidade/quantidade do CartItem existente, não cria carrinho persistente, catálogo de banco ou storage paralelo. A intenção final contém somente listingId, variantId, quantity, modality. O checkout continua autoridade. Nenhuma alteração em carrinho público, financeiro ou logística.

Auto: Variado quando o grupo elegível atinge o mínimo recebido do backend; abaixo, Drop autorizado; sem Drop elegível, bloqueado. Grupo conservador store + supplier + offer. Não compensar suppliers/offers diferentes. Grade é escolha explícita, com composição inteira e múltiplos iguais. Opções ambíguas bloqueiam; não escolher preço mais baixo arbitrariamente. Todos os valores são prévias em centavos/BigInt, não confirmação de cobrança.

## Por que o componente não está montado em rota

Não existe catálogo interno do revendedor autorizado no código atual. Há somente storefront público e catálogo administrativo. resolve_platform_price é platform-only; supplier_offers/SKUs não dão ao revendedor acesso global aos custos privados dos outros fornecedores. Montar esse componente lendo diretamente tais tabelas ou usando RPC pública seria inseguro.

Não adicionar preços de fornecimento ao published_snapshot, PublicListing, RPCs public_storefront_* ou localStorage público. Autenticação na página sozinha não substitui autorização SQL. A proteção atual é não integrar componente/helper a rotas públicas nem persistir os DTOs internos. Testes de import não homologam PII/RLS nem substituem teste HTTP/SQL.

## Proposta de dependência SQL, NÃO implementada

1. RPC de catálogo de compra autenticada, paginada, autorizada por usuário/organização/capacidade real; derivar comprador da sessão, verificar membership e capacidade. Retornar somente modalidades e preços de compra permitidos, mínimos efetivos, ids e condições sanitizadas. Nunca retornar custo do fornecedor ou margem. Reutilizar SQL de pricing sem conceder acesso ao resolver privado.
2. Definir fonte autoritativa do preço de COMPRA do revendedor versus retail_price de venda ao consumidor. O checkout 15.2 cobra retail_price; não enviar preço novo ao mesmo endpoint e presumir cobrança de fornecimento. Evoluir o mesmo checkout somente após aprovar contrato de comprador/contexto, preço e listing autorizado.
3. Catálogo deve produzir exatamente os mesmos critérios de elegibilidade/preço/grade da validação 15.2. Ofertas diferentes só podem somar MODELOS quando houver regra estruturada explícita de agrupamento aprovada. Hoje oferta referencia um Product Master, portanto soma entre modelos distintos NÃO está implementada; não inventar chave comercial.
4. Após esses contratos, montar o componente em área autenticada existente, conectar seleções ao carrinho atual e persistir apenas intenção sob contexto autorizado de usuário/organização. Não compartilhar cache/storage de preço interno com storefront público. Reavaliar itens/restaurar modalidade pelo backend em cada retomada.
5. Homologar em bemmais-homologation: RLS/tenant, RPC, preço real, alteração concorrente de regra, atingir/perder mínimo, grade, estoque/idempotência. Só depois habilitar compras. Não executar contra Supabase principal.

## Limites

Campos PurchaseOption são um contrato de resposta proposto, não novas colunas ou dados existentes verificados. O componente não prova autorização. Falta consulta real e integração final com carrinho/checkout. Não há cotação/pagamento fictícios. Não declarar Bloco 15.3 concluído operacionalmente ou pronto para lançamento.

Critério de entrega: helpers e componente prontos para revisão isolada; entrega funcional completa/commit de conclusão depende das decisões backend acima e homologação. Testes Node usam entradas sintéticas somente em tests, nunca mocks na aplicação. SQL REAL NÃO EXECUTADO.

## Continuação — contratos executáveis puros, sem ativação

`src/lib/orders/purchase-contract.ts` prepara a consulta paginada (até 50 registros), valida intenção com allowlist estrita e projeta DTO sem custo/margem/metadata. PurchaseAccess representa fatos obtidos pelo backend: sessão, organização, membership ativo, permissão e modalidades autorizadas. Não aceitar esse objeto do navegador. Autenticação, capacidades (`use_dropshipping`, `buy_mixed_wholesale`, `buy_closed_grade`), autorização comercial e isolamento deverão ser novamente impostos no SQL; estes testes não homologam RLS.

MixedPurchaseGroup é somente um contrato proposto, não um registro existente. Exige fornecedor autorizador, ofertas explicitamente enumeradas, mínimo, revisão, atividade e escopo de organização compradora/loja. A prévia pode combinar modelos de ofertas diferentes apenas nesse escopo. Ausência, ambiguidade ou declaração inválida não autoriza o grupo; modalidades que exigem grupo indisponível não usam seu mínimo isolado para conceder desconto. Preservam-se os maiores pisos das ofertas. `mixedGroupContractError` reutiliza CommercialContract do Bloco 15.2 para impedir redução desses pisos e condições em texto livre. O backend futuro deve validar essa declaração antes de fornecer o grupo. Mínimo monetário por fornecedor/modalidade, markup de Drop e preço/composição de grade continuam sujeitos ao motor 15.2 completo, não são dispensados pela prévia.

PurchaseCatalog recebe opcionalmente esse escopo; continua sem rota, endpoint ou persistência nova. A aplicação não possui dados reais para construir esses grupos hoje.

`purchaseBillingContract` é especificação pura, **não operação de cobrança**: recebe intenção desconhecida, rejeita campos extras (também em cada item), resolve identidade/owner comercial pela opção autorizada, compara listing/modalidade com a interpretação revalidada e usa preços exclusivamente do conjunto fornecido pelo servidor, em centavos exatos. Retorna `readyForCheckout: false` explicitamente. Modalidade enviada é expectativa a conferir, não autorização. A chave é somente transportada: idempotência persistente permanece responsabilidade da RPC existente. Endereço, estoque, auditoria, locks, regras comerciais completas e criação transacional permanecem no checkout existente.

### Proposta mínima de banco — aguarda aprovação, não implementada

Não criar tabela de catálogo/carrinho ou duplicar produtos. Reutilizar `supplier_offers.mixed_config` como possível suporte a declaração estruturada de grupo comercial: chave/revisão comum, ofertas participantes e mínimo com semântica explícita. Como cada oferta tem seu JSON, haverá necessidade de validação SQL de consistência entre declarações, autoria/permissão do fornecedor e alterações concorrentes; apenas compartilhar uma string não autoriza soma. Caso uma identidade única de grupo seja necessária para garantir integridade, apresentar separadamente a alternativa de tabela normalizada antes de implementá-la. Nenhuma coluna, tabela, JSON de negócio ou migration foi alterado nesta etapa.

Criar futuramente RPC autenticada de consulta, com projeção exclusiva do preço de COMPRA permitido e condições válidas. Não conceder acesso ao resolver privado nem retornar `supply_cost`/`platform_amount`. Evoluir a mesma RPC de checkout para contexto de compra autorizado, resolução SQL de preço por listing/modalidade e mesmo agrupamento; o atual `retail_price` não deve ser presumido preço de fornecimento. Não trocar nem escolher listing silenciosamente no servidor: divergência exige nova prévia/confirmação. As capacidades existentes não definem por si só acesso a todas as ofertas: aprovar também política comercial e permissão de leitura.

Somente após aprovação desses contratos de persistência/autorização/preço: registrar o SQL 15.2 e a evolução incremental necessária, homologar em `bemmais-homologation`, conectar área interna/carrinho existente e habilitar checkout. Nenhum SQL executado; sem conexão remota, commit ou push.
