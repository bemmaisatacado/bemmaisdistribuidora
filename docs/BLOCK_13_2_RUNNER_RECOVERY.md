# Bloco 13.2 — runner local recuperável

Nenhuma migration ou SQL executado nesta etapa. Destino continua limitado à stack local descartável bemmais-homologation, com as verificações/acknowledgement existentes. Não utiliza Supabase remoto ou credenciais remotas.

## Alternativas e decisão

PostgreSQL 15 não permite utilizar um novo valor de enum antes do commit que o adiciona: https://www.postgresql.org/docs/15/sql-altertype.html. Manter uma transação por arquivo não resolve as funções SQL que usam os valores nesse arquivo. Reescrever funções/migrations, desativar check_function_bodies ou executar tudo em autocommit foi rejeitado.

Adotada separação mínima de prefixos explícitos de quatro arquivos históricos que ampliam enums: org_status, org_capability, store_status e payment_status. Todas as 34 migrations permanecem byte a byte intactas. O parser aceita somente prefixos contíguos revisados; novas extensões ou alterações nos prefixos falham fechadas. Não divide SQL arbitrário por ponto e vírgula.

## Rastreamento e retomada

Uma única sessão psql mantém advisory lock exclusivo durante toda a aplicação. Schema privado `bemmais_homologation_runner` contém manifesto completo (nomes, ordinais, hashes SHA-256 do original e da fase) e journal de fases confirmadas, com timestamp. Não é histórico do Supabase CLI e não deve ser confundido com ele.

Cada fase executa SQL e insere seu journal na MESMA transação. Falha anterior ao commit reverte ambos; falha depois do commit, inclusive perda de acknowledgement, deixa registro persistente. Reexecutar o mesmo comando valida manifesto e prefixo contínuo do journal, ignora fases confirmadas e retoma a primeira pendente. Nenhuma migration seguinte ultrapassa uma fase que falhou.

Sem journal, banco com tabelas public é rejeitado. Manifesto divergente, fase ausente/reordenada ou hash divergente são bloqueios: não apagar/editar journal para continuar. A versão atual fixa o manifesto completo; adicionar migrations posteriormente exige evolução explícita e revisão dessa política, não é aceito silenciosamente.

Timeout/desconexão pode deixar resultado desconhecido: aguardar encerramento da sessão/lock e repetir para reconciliar o journal, nunca inferir rollback apenas pelo exit code. A lock_timeout pode fazer uma segunda execução concorrente falhar seguramente. O journal é confiável dentro do modelo de proprietário postgres autorizado; manipulação por superusuário externo ou DDL manual fora do runner não é detectada integralmente.

## Fixtures

Corrigidos somente INSERTs de fixtures para fornecer slug único: teste super-admin-hardening.sql e fixture de corrida de pagamentos embutida no runner. Não alterado domínio de organizations nem arquivos pendentes do Bloco 5.2.

## Validação e Bloco 14

Testes Node verificam plano das 34 migrations, barreira de commit, registro transacional, rejeição de divergências e retomada simulada antes/depois do commit. Simulações unitárias NÃO comprovam commits, locks ou recuperação PostgreSQL real.

No Bloco 14, exclusivamente na stack descartável: testar interrupção antes do commit, depois do commit sem acknowledgement e após fase enum; repetir comando e conferir nenhuma reaplicação; executar dois runners concorrentes e verificar lock; conferir grants do journal e manifesto; executar suites funcionais e cenários concorrentes do Bloco 13.1. Não instalar/iniciar infraestrutura implicitamente. A correção do runner está preparada para homologação, não homologada.
