# Bloco 13.1 — preparação, não homologação

Base inspecionada: main, 95d1fdf. Nenhum SQL ou migration executado. Código de produção e runner permanecem intactos. A única stack autorizada para o Bloco 14 é a local descartável `bemmais-homologation`.

## Bloqueio de bootstrap e proposta sujeita a autorização

`scripts/validate-homologation.mjs:153` envolve cada arquivo em `BEGIN; ... COMMIT;`. Em `supabase/migrations/20261006163540_secure_payment_foundation.sql:3–4`, `ALTER TYPE public.payment_status ADD VALUE` adiciona `processing` e `expired`. A função SQL `payment_transition_allowed` no mesmo arquivo utiliza esses valores antes do commit. Em banco novo, isso pode produzir `unsafe use of new value`; diagnóstico estático, NÃO reproduzido.

O PostgreSQL exige commit antes de utilizar valores adicionados ao enum dentro de transação: https://www.postgresql.org/docs/15/sql-altertype.html.

Proposta mínima, NÃO implementada: uma fase explícita e allowlisted no runner, imediatamente antes dos arquivos afetados, adiciona os valores e faz commit; em seguida o corpo histórico roda integralmente em sua transação, com `IF NOT EXISTS` tornando as adições no-op. Registrar hashes, fases e aplicação parcial em caso de falha; conferir identidade local antes de qualquer fase. Inventariar também extensões de `store_status` em `20260928021102_store_engine_foundation.sql` e os outros enums antes de aprovar a lista. Não dividir SQL por ponto e vírgula, não desativar validação de funções, não colocar todas as migrations em autocommit. Uma migration posterior não resolve uma falha anterior de bootstrap. Essa estratégia requer autorização do usuário.

Outro bloqueio: a fixture do runner em `scripts/validate-homologation.mjs:174` e a fixture de `tests/sql/super-admin-hardening.sql` inserem organizations sem `slug`, campo NOT NULL no schema original. Confirmar defaults/triggers efetivos após bootstrap; se continuarem ausentes, adicionar slug único apenas às fixtures. Runner não alterado neste bloco.

## Nove roteiros existentes

| Roteiro em tests/sql | Cobertura preparada / limite |
| --- | --- |
| checkout-address.sql | Validador de endereço e retirada; não prova checkout/RLS |
| executive-dashboard.sql | Métricas, períodos, autorização e filas; positivo financeiro incompleto |
| homologation-security.sql | Catálogo de grants, RLS habilitada e search_path; não prova isolamento de linhas |
| logistics-foundation.sql | Volumes, snapshot, owners, autorização; concorrência separada |
| order-cancellation.sql | Bloqueios financeiros, retry, liberação e rollback |
| order-fulfillment.sql | Estados, owners, consumo, retry, rollback e auditoria |
| payment-hardening.sql | Confirmação, lifecycle e segurança; arquivo pendente preservado |
| super-admin-hardening.sql | Publicação, slug, reservas e autorização; fixture slug a revisar |
| super-admin-hardening-concurrency.sql | Duas sessões com alteração comercial; não cobre sozinho última unidade |

Nenhum desses roteiros está aprovado em PostgreSQL nesta entrega. Fixtures privilegiadas não são evidência de RLS: operações sob teste devem executar como authenticated/service_role conforme boundary; observação final pode usar o proprietário somente na stack local.

## Matriz operacional e cenários adicionais

- Checkout: mesma chave/intenção retorna o mesmo pedido; chaves distintas disputando a última unidade devem produzir uma reserva e um erro INSUFFICIENT_STOCK. Executar em duas sessões realmente sobrepostas, ambas as ordens de chegada. Não substituir por Promise/mocks.
- Cancelamento: draft/pending_payment elegíveis conforme bloqueios; paid e pagamentos incertos bloqueiam. Ordem de locks: pedido, pagamentos, itens, posições owner/SKU ordenadas.
- Consumo: exige confirmação de pagamento, fulfillment packed e reserva íntegra; reserve original permanece, release e out são novos movimentos. on_hand e reserved reduzem uma vez; available não reduz duas vezes.
- Cancelamento concorrente com consumo: os dois não são simultaneamente elegíveis no domínio atual. Em pedido pago, cancelamento deve falhar e consumo ocorrer uma vez. Em pedido não pago, consumo deve falhar e cancelamento liberar uma vez. Não falsificar estado para fabricar corrida.
- Duas confirmações físicas: mesma RPC packed → ready_to_ship; segunda retorna idempotência, sem novos movimentos. Nova tentativa após consumo não libera reserva.
- Pagamento: chave persistente vincula intenção; confirmação interna e evento possuem idempotência, locks e unicidade paid/order. Failed não cancela pedido nem libera reserva. Regressão paid → processing deve falhar/ser rejeitada conforme contrato, sem efeito.
- Rollback: falha no último item deve deixar pedido/itens/movimentos intactos. O roteiro adicional testa rollback por subtransação; também executar a fixture multi-item com indisponibilidade real do último owner/SKU, sem alterar ledger histórico.
- RLS: outro tenant sem relação não lê pedidos, pagamentos, fulfillment, shipments ou endereços; RPCs negam acesso. Verificar anon, authenticated, membro comum, comprador e platform admin. JWT simulado em SQL local não homologa autenticação HTTP.
- Abandono: não foi identificada política automática completa de expiração/liberação de pedidos pendentes. Reserva pode permanecer indefinidamente. Decidir prazo, fonte de tempo, pagamentos incertos e job autorizado antes de implementar; não inventar timeout nem liberar por falha individual de pagamento.

## Uso dos novos roteiros (somente Bloco 14)

`checkout-stock-race.sql`: fornecer actor_id, store_slug, items_json, address_json, attempt_key e hold (on/off). Itens/endereço são fixtures autorizadas exclusivamente locais. Sessão A hold=on, iniciar B com outra chave enquanto A aguarda; confirmar A. B deve falhar com estoque insuficiente quando available inicial é exatamente a quantidade de uma compra. Para retry usar mesma chave e mesma intenção; comparar order_id e ledger como observador. Falha esperada faz psql sair não-zero; não classificá-la automaticamente como falha do cenário.

`fulfillment-concurrency.sql`: fornecer actor_id, fulfillment_id, hold. Sessão A hold=on; B executa a mesma RPC enquanto A aguarda; confirmar A e conferir idempotência de B. rollback=on executa consumo em subtransação abortada e exige status packed restaurado; depois a transação externa é revertida. Para cancelamento paralelo, uma terceira sessão authenticated chama cancel_order no order_id correspondente e exige bloqueio de pedido pago. Estes scripts não criam fixture nem alteram saldo diretamente.

## Checklist Bloco 14

1. Obter autorização para corrigir runner/estratégia acima. Revisar ordem integral de migrations e fixtures, inclusive slug e evolução dos triggers.
2. Confirmar stack `bemmais-homologation`, banco descartável vazio, host loopback e portas dedicadas. Recusar ref/URL principal, credentials remotas e targets desconhecidos. A variável de reconhecimento dos scripts NÃO verifica identidade do banco.
3. Validar pré-requisitos sem instalar implicitamente; registrar versões e identidade sanitizada, nunca secrets.
4. Aplicar migrations somente nessa stack, fase a fase, abortando na primeira falha. Validar grants efetivos e funções SECURITY DEFINER antes de fixtures.
5. Rodar nove suites com ON_ERROR_STOP; registrar PASS/FAIL/SKIPPED por suite e erro seguro. Corrigir fixtures somente após diagnóstico, sem afrouxar proteção de produção.
6. Executar os dois novos roteiros em sessões independentes, validar bloqueio real com pg_locks/pg_stat_activity em sessão observadora, e repetir ordem invertida. Não usar sleeps como prova de simultaneidade.
7. Comparar antes/depois: quantidade de pedidos, reservas, releases, out, saldo por owner/SKU, snapshots e valores históricos. Exigir uma saída e uma liberação por reserva consumida; rollback sem efeitos residuais.
8. Executar cenários de RLS com troca real de ROLE, incluindo acesso cruzado e ausência de PII em respostas/erros. Testar Edge Function no runtime local: adapter inexistente deve rejeitar, nenhum paid público.
9. Guardar relatório sanitizado reproduzível com comandos/versões/resultado. Não promover para produção sem homologação e plano de aplicação autorizado separado.

Conclusão: cenários preparados, SQL REAL NÃO EXECUTADO. Bloco 14 ainda bloqueado pela aprovação/correção do bootstrap e disponibilidade da stack isolada; preparação não equivale a homologação.
