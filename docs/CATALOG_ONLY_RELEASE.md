# Acesso somente catálogo — preparado, não ativado

Destino solicitado: nunesoliveira85@gmail.com. Nenhuma conta ou link real gerado.

Perfil `platform_catalog_editor`, somente `catalog.master.write`. Não altera `is_platform_admin` e não recebe `catalog.manage`: SmartScan usa essa permissão mais ampla em RPC que pode gravar estoque. SmartScan não foi habilitado para este perfil. Cadastro em rascunho, mídia, marcas e categorias; sem aprovação, publicação, estoque, fornecedores, preços privados ou financeiro. RLS restritiva complementa as políticas anteriores; menus não são a autoridade.

Super Admin gera link com Auth `generateLink(type:invite)`, sem enviar e-mail. Token fica no fragmento da URL, não em logs, banco, query string ou cache de consulta. O destinatário consome o token ao clicar, define senha (mínimo de seis caracteres no formulário e validação final pelo Supabase Auth), então aceita a associação. O servidor não define a senha. `is_platform_admin` é verificado antes de chamar Auth. A política de senha efetiva do Auth não foi alterada/verificada; políticas mais fortes continuam valendo.

Auth e banco não compartilham transação: se a vinculação falhar, a conta Auth pode existir mas não recebe associação/acesso. E-mail já cadastrado requer revisão manual, não redefinição de credenciais. Token perdido/expirado depois de criar a conta exige revisão para reemissão; não usar senha provisória ou bypass.

## Bloqueio comprovado na publicação

Consulta somente leitura no projeto `pdufhqrfdflwhsfunmpa` retornou **false** para: `product_media`, `product_content_blocks`, `create_product_master`, `admin_catalog_search`, `admin_catalog_metrics`, `admin_find_product_duplicates`. A migration nova depende dessas estruturas e falha fechada se funções não coincidirem. Não aplicar somente ela sobre o estado atual nem aplicar todas as migrations indiscriminadamente. Alinhar e homologar as dependências de catálogo separadamente, com autorização e rastreabilidade antes de habilitar usuário real.

## Validação

Base 230 testes, 235 após implementação. Node e inspeção estática não certificam RLS, transação, funções SQL ou Auth. `tests/sql/catalog-only-access.sql` preparado, NÃO EXECUTADO; requer alvo descartável confirmado e parâmetros locais. Antes de ativar: verificar esquema/grants/owners/guardas reais; executar cenários do roteiro e testar fluxo completo sem enviar e-mail. Também verificar secrets server-side existentes para `generateLink`, sem expô-los.

Typecheck existente apresentava três erros de `product_media` no SmartScan: corrigida somente a fronteira tipada da tabela sem alteração do comportamento. Nenhuma migration histórica, landing ou arquivo pendente do Bloco 5.2 foi alterado.
