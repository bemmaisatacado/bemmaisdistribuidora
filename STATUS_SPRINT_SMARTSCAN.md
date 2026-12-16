# Status — Sprint SmartScan

Atualizado em 16/12/2026. Este arquivo registra somente o estado verificável do repositório.

## Entregue localmente

- Migração incremental `20261216200637_smartscan_intelligent_catalogation.sql` criada, ainda **não aplicada remotamente**.
- Sessão de catalogação idempotente por organização, imagens privadas e auditáveis, análise revisável e confirmação humana.
- Integração de backend OpenAI via SDK oficial e Responses API com Structured Outputs, imagens múltiplas, timeout, duas tentativas controladas e sem modelo fixo no código.
- Variáveis necessárias: `OPENAI_API_KEY` e `OPENAI_VISION_MODEL`. Sem ambas, a análise falha de forma explícita e o cadastro manual continua disponível.
- Product Master é criado como `draft`; SKU/código interno continuam sendo gerados pelos triggers existentes. GTIN é opcional, validado, único e nunca inferido.
- Estoque inicial entra somente por `inventory_movements`; lotes, validade e localização são vinculados ao movimento. `inventory_lot_balances` é uma view derivada do ledger, não uma tabela paralela de saldo.
- Tela mobile `/smartscan` criada para câmera/galeria, revisão, quantidade, embalagem, lote, validade, localização, custo e preço sugerido. A tela volta a ficar pronta para o próximo item após a confirmação.
- Imagem original é preservada em `smartscan-media` (privado); miniatura WebP é opcional e não bloqueia o cadastro. O backend tenta copiar a imagem confirmada para `product-media` para o Product Master.

## Segurança

- Credenciais OpenAI só são lidas no backend.
- Storage é separado por `organization_id/session_id`, com RLS que exige `catalog.manage`.
- RPCs validam usuário, organização e capacidade no banco; o cliente não escolhe SKU, stock owner, custo interno de fornecedor ou status comercial.
- Limites por minuto e mês ficam em `platform_settings.smartscan`, no backend. Custos permanecem `null` até que a tabela de preços aprovada da conta seja configurada; não há custo inventado.

## Homologação e publicação

- Nenhuma migration foi aplicada no projeto Supabase remoto nesta sprint.
- A homologação isolada deve usar o ambiente descartável descrito em `docs/SUPABASE_HOMOLOGATION.md`; o projeto configurado em `supabase/config.toml` não é ambiente de testes. Em 16/12/2026, a pré-verificação encontrou o executável Docker, mas o daemon local não estava acessível. A inicialização também revelou incompatibilidade do Supabase CLI 3.6.0 com a configuração de teste legada (`inbucket`); nenhum container, migration ou banco remoto foi modificado.
- Antes de publicar: configurar secrets no backend, definir `OPENAI_VISION_MODEL` que tenha visão + Structured Outputs na conta, habilitar `smartscan_catalog`/OpenAI na Central de IA, aplicar a migration no ambiente homologado e executar os testes SQL/RLS.

## Pendências reais antes de operação produtiva

- Homologar a migration em PostgreSQL/Supabase isolado e gerar os tipos Supabase atualizados. É necessário iniciar Docker Desktop e usar a versão de CLI compatível com `tests/homologation/supabase/config.toml` (ou atualizar essa configuração em uma tarefa específica).
- Configurar a chave OpenAI e o modelo no ambiente de backend; não houve chamada real sem esses segredos.
- Criar a operação administrativa de importação CSV/XLSX e o painel consolidado de produtividade/exportação. O fluxo unitário móvel, o cadastro manual e o registro inicial em ledger são a prioridade implementada desta primeira entrega.
- OCR de código de barras pelo `BarcodeDetector` e processamento avançado (recorte interativo/fundo branco) continuam melhorias não bloqueantes; GTIN pode ser informado manualmente e a IA lê códigos visíveis.
