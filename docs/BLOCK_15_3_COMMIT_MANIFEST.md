# Bloco 15.3 — consolidação para revisão, sem commit

Base: `2d89f2f`, branch main. Nenhum SQL executado, integração ativada ou conexão de banco realizada nesta consolidação.

## Arquivos autorizados para um futuro commit

- `docs/COMMERCIAL_ENGINE_15_2.md`
- `docs/RESELLER_CATALOG_15_3.md`
- `docs/RESELLER_BACKEND_15_3.md`
- `docs/BLOCK_15_3_COMMIT_MANIFEST.md`
- `src/components/reseller/purchase-catalog.tsx`
- `src/routes/_authenticated/compras.tsx`
- `src/routeTree.gen.ts` (registro automático da rota autenticada)
- `src/lib/orders/reseller-cart.ts`
- `src/lib/orders/purchase-contract.ts`
- `src/lib/orders/purchase-catalog-dto.ts`
- `supabase/sql/reseller_catalog.sql`
- `supabase/sql/commercial_checkout.sql`
- `supabase/migrations/20261013000000_reseller_commercial_catalog.sql`
- `supabase/migrations/20261013000001_reseller_commercial_checkout.sql`
- `tests/commercial.test.ts`
- `tests/reseller-cart.test.ts`
- `tests/purchase-contract.test.ts`
- `tests/purchase-backend.test.ts`
- `tests/reseller-migrations.test.ts`
- `tests/migration-plan.test.ts` (somente seleção das 34 migrations históricas no teste preexistente)
- `tests/sql/reseller-commercial.sql`
- `tests/sql/reseller-commercial-negative.sql`
- `tests/sql/reseller-commercial-race.sql`
- `tests/sql/reseller-commercial-observer.sql`

## Exclusões obrigatórias — Bloco 5.2

Preservar os arquivos locais abaixo e **não incluí-los** no commit:

| Arquivo | SHA-256 preservado |
| --- | --- |
| `docs/PAYMENT_HARDENING_VALIDATION.md` | `0C557DC0F877C4DD67B8A1EFFD77CDCD0EEBBBC4F96D3657DACF7B3D2D706524` |
| `tests/sql/payment-hardening.sql` | `08114BCDDCADD7B619BA826DC956327440E0F4409E160C2C0B294679FF90CCD5` |
| `scripts/validate-payment-postgres.mjs` | `36F94373B2DF8253A03280E56F8644897D86B399383854CCFD9DBEFDF8B7316B` |

As 34 migrations históricas não fazem parte do diff. Não usar `git add .`. Nenhum commit/push está autorizado nesta etapa.

## Ordem e compatibilidade

Após as 34 históricas: catálogo/preço privado/autorização/grupos/trigger/RPC, depois validação comercial/núcleo de checkout/wrappers. Nenhum enum novo. Testes garantem igualdade entre fontes e migrations, ordem do plano e manutenção do bloqueio frontend `readyForCheckout:false`; não comprovam SQL executável.

O runner permanece intacto e descobre as novas migrations. Plano completo: 36 arquivos, 40 fases. Manifesto antigo de 34 não pode ser ampliado por retomada; utilizar stack local descartável nova com o plano completo. Recuperação de falhas depende de manifesto e hashes imutáveis. Não remover journal para contornar o guard.

## Aceite obrigatório no Bloco 14

1. Confirmar identidade da stack local descartável `bemmais-homologation`, nunca principal/remota, antes de qualquer execução autorizada.
2. Compilar/aplicar o plano completo somente após autorização; verificar fases enum históricas e retomada real após falha.
3. Verificar privilégios efetivos e owners de funções/triggers, helper privado sem EXECUTE público, autorização por organização/capacidade, RLS e isolamento consumidor/revendedor.
4. Preparar parâmetros/fixtures de teste exclusivamente no ambiente descartável; quatro roteiros comerciais são parametrizados, não integram automaticamente as suites padrão.
5. Executar Drop, Variado entre ofertas explicitamente agrupadas, Grade/múltiplos, mínimos quantitativos/monetários e preços por variante/modalidade. Configuração ambígua deve falhar.
6. Executar duas sessões reais: idempotência, última unidade, edição de grupo/preço/perfil durante checkout; verificar rollback total, reservas e ausência de duplicidade.
7. Comparar checkout público com o comportamento anterior: preço retail, MOQ por linha, snapshots e fingerprint. Provar que consumidor não acessa preço interno.
8. Conferir snapshots, valores, stock owners e on_hand/reserved; medir loops paginados por produto/variante e duração dos locks SHARE nas tabelas pricing_rules/grades.

SQL REAL NÃO EXECUTADO. Compilação, grants, RLS, concorrência, atomicidade e performance de banco permanecem não homologados. Sem incompatibilidade estrutural nova identificada estaticamente; isso não garante ausência de erros PostgreSQL.

## Validações locais da consolidação

Base: 218/218; após quatro testes adicionais: 222/222 aprovados. `npx tsc --noEmit`, `npm run build`, lint direcionado e `git diff --check` aprovados. Build mantém avisos de depreciação de inputValidator, plugin tsconfig e tamanho de chunk; sem ampliação de escopo para corrigir esses avisos. Hashes das 34 migrations e dos três arquivos protegidos conferidos e preservados. Nenhum teste PostgreSQL executado.

## Bloqueio operacional

Atualização de publicação: componente montado exclusivamente em `/compras`, sob `_authenticated`; consulta paginada chama `reseller_purchase_catalog`, que deve autorizar no banco. Cache não é persistido; ausência da RPC/permissão exibe indisponibilidade. Checkout mantém `readyForCheckout:false` e botão desabilitado. A leitura do histórico remoto foi negada pelo conector, portanto as duas migrations NÃO foram aplicadas e compras reais NÃO foram ativadas. Antes de ativar, homologar SQL, reconfirmar mudanças de preços e definir logística/cobrança real; não tratar prévia como valor final nem frete zero existente como cotação real.
