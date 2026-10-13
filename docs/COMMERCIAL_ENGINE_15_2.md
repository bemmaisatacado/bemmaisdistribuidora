# Motor comercial 15.2 — contrato e ativação pendente

**Continuação 15.3:** o SQL fonte evoluiu conforme `docs/RESELLER_BACKEND_15_3.md`. A validação em lote e o preço de compra são agora restritos à entrada interna autorizada. A API pública preserva preço de varejo e MOQ por linha da versão histórica 20261009003858, evitando mudança silenciosa de cobrança ao consumidor. Este texto abaixo registra a proposta original, não uma migration aplicada.

Nenhum SQL executado. Nenhuma tabela, coluna ou enum criado. O arquivo supabase/sql/commercial_checkout.sql é uma mudança incremental de funções pronta para revisão, NÃO uma migration aplicada ou registrada. CLI Supabase indisponível; transformar em migration pela CLI e homologar exclusivamente na stack local descartável antes de ativar. As 34 migrations históricas e três arquivos do Bloco 5.2 permanecem intactos.

## Contrato determinístico

Permissões são a interseção de supplier_profiles.modalities e supplier_offers.modalities. Perfil ausente, oferta ausente nas modalidades comerciais ou mínimos inválidos bloqueiam. Retail com estoque próprio preserva fluxo existente; não é autorização implícita de Drop/Atacado.

Drop exige supports_unit_sale=true e drop_config.allowed=true. Uma unidade só é aceita quando o MOQ real da oferta e mínimos do fornecedor permitem: autorização unitária não apaga mínimos. Markup Drop não-zero ou inválido bloqueia COMMERCIAL_PRICE_CONFIGURATION_REQUIRED porque não existe vínculo estruturado que demonstre sua inclusão no listing; não calcular margem no frontend nem cobrar silenciosamente valor errado.

Wholesale conserva MOQ por SKU/linha da oferta, como o checkout anterior. Mixed_wholesale exige mixed_config.allowed=true e min_qty inteiro positivo; mínimo por oferta/modalidade é o maior entre moq e min_qty, agregado entre SKUs. Texto livre em mixed_config.rules bloqueia COMMERCIAL_RULE_UNSTRUCTURED; não interpretar condições em linguagem natural. Mínimos do perfil min_quantity e min_order_value são agregados por fornecedor/modalidade, sem compensação entre fornecedores ou modalidades. Oferta/configuração nunca dispensam esses pisos.

Closed_grade exige exatamente uma composição ativa na oferta, com variantes únicas, quantidades inteiras positivas e total_units coerente. O carrinho deve conter exatamente os SKUs da grade e múltiplos integrais iguais. MOQ da oferta aplica-se ao total do grupo. Se price da grade estiver configurado, deve concordar com soma dos preços dos listings multiplicada pelas quantidades; divergência bloqueia, não troca o preço silenciosamente.

Listing e modalidade são preservados/revalidados; preço vem exclusivamente de retail_price positivo atual sob locks. Cada listing pode ter preço diferente para o mesmo Product Master. commercial_config.moq de listing não tem escopo estruturado declarado e bloqueia estas modalidades em vez de competir com os pisos. Não integrar resolve_platform_price como nova precedência implícita.

Se Drop exige MOQ 1 e Atacado exige outro MOQ para o mesmo produto, usar ofertas separadas nas estruturas existentes, com listings próprios. Uma oferta multmodalidade compartilha seu moq geral; não presumir que allowed=true dispensa esse piso. Nenhum cadastro operacional foi criado ou alterado automaticamente.

## Segurança e integração

A mesma create_storefront_order mantém auth.uid(), autorização existente, validações produto/oferta/variant, fingerprint, retry anterior à revalidação, snapshot e reservas. Validação comercial em lote ocorre depois de resolver referências e antes de qualquer pedido/reserva. Locks compartilhados NOWAIT incluem perfis e grades. Para grade fechada há SHARE lock na tabela de composições para impedir phantom de nova grade ativa; pode bloquear edição de grades não relacionadas e necessita avaliação de concorrência no Bloco 14. Não bloqueia globalmente inventory.

Helper SQL é SECURITY INVOKER, sem grants públicos, chamado internamente pela RPC SECURITY DEFINER existente. Erros não incluem custos, PII ou payload bruto. TypeScript fornece contrato puro para testes, não autoridade monetária do checkout. Valores monetários no SQL permanecem NUMERIC; testes TS usam centavos/BigInt. O helper TS trata um grupo comercial; agregação entre múltiplas ofertas de um fornecedor permanece no SQL. Nenhum mock de negócio foi adicionado à aplicação.

## Limitações/propostas que exigem decisão

- Mais de uma grade ativa: bloqueado. Propor seleção explícita de composição vinculada ao listing e snapshot de grade antes de ampliar; não implementado.
- Vários listings do mesmo produto: RPC pública ainda escolhe um listing; seletor entre modalidades é uma próxima evolução, sem reconstruir Product Master.
- Preview do carrinho não homologa contrato comercial. Mensagem na página deixa explícita a validação final; não promete mínimo obtido de uma configuração não aplicada.
- Acréscimo Drop, regras textuais e MOQ de listing sem escopo precisam de contrato estruturado aprovado antes da ativação. Não migrar/limpar configurações operacionais automaticamente.
- Pagamento e frete continuam indisponíveis conforme blocos anteriores; não foram ativados.

## Homologação

Testes Node são regras puras e inspeção estática, não execução da RPC. No Bloco 14 executar: unitário autorizado/negado, variantes combinadas com mínimos por oferta e fornecedor, dois fornecedores sem compensação, duas modalidades sem compensação, grades erradas/completas/múltiplos, tentativa de trocar modalidade/preço/listing, bloqueio comercial com zero pedidos/reservas residuais, retry idempotente, concorrência com edição de perfil/grade, grants e RLS. Conferir snapshots e estoque preservados. SQL REAL NÃO EXECUTADO.

Validação local desta etapa: 182 testes Node aprovados, typecheck e build aprovados. Lint dos helpers/testes aprovado; página pública alterada conserva três diagnósticos preexistentes (ts-nocheck e dois any), não introduzidos neste bloco. Não declarar lint completo dos arquivos alterados aprovado.
