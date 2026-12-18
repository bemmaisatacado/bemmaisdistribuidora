# Cadastro móvel assistido

- Produtos → Cadastrar por foto; /admin/produtos?capturar=1 abre o fluxo diretamente.
- Captura/galeria são somente identificação e análise voluntária pela OpenAI. Não são persistidas como mídia do produto.
- Busca de imagem usa resultados reais de web_search, nunca URLs escritas pelo modelo. Exige revisão do produto, conteúdo e embalagem e autorização de uso; sem correspondência, deixar pendente. Fonte e confirmação ficam em products.metadata.catalog_image_source.
- Gateway e reserva de uso existentes são reutilizados; nenhuma chave vai ao navegador. URLs assinadas por usuário/identidade/expiração; download HTTPS com DNS/IP público fixado, redirects revalidados, limite de bytes e assinatura de arquivo.
- Oito etapas, opcionais puláveis; dados preservados enquanto o diálogo permanece aberto. Nenhuma escrita de produto/estoque antes de Salvar tudo. Fechar perde o formulário não salvo.
- commit_catalog_capture reutiliza create_product_master e inventory_movements. Sessão persistente + lock + fingerprint + índice único impedem duplicação por retry. Produto, variantes e entradas positivas são uma transação.
- Owner é a organização ativa is_platform, resolvida no SQL. A contagem é pela apresentação do SKU (unidade, pacote, caixa ou fardo), sem multiplicação automática. Campo vazio não vira zero nem saldo fictício; zero não gera movimento. Não altera posições existentes. Identidade compatível existente exige revisão no catálogo.
- Permissão inventory.intake.create concede só entrada inicial em SKU criado nesta transação. Nunes continua sem inventory.manage, finance.read, ajuste, saída ou leitura geral de estoque. RLS sensíveis anteriores não são relaxadas.
- Upload da imagem ocorre após a transação; se falhar, produto/entrada permanecem válidos e a tela informa foto pendente. Retry com a mesma intenção não duplica estoque.
- Migration incremental 20261218180915_catalog_capture_intake.sql: sessão compatível com a estrutura SmartScan histórica e referências reais de categorias/marcas. O seed histórico não é reescrito: o novo bloco aditivo resolve a ambiguidade PL/pgSQL category_id. Não marca migrations históricas pendentes como aplicadas.
- Homologação isolada de concorrência/rollback PostgreSQL continua pendente; testes Node não a substituem. QA em produção deve navegar/analisar/buscar sem criar produtos ou saldos fictícios.

## Validação desta entrega

274 testes Node aprovados, typecheck e build Vercel aprovados. Lint dos arquivos novos/auxiliares aprovado; produtos.tsx mantém o erro preexistente ban-ts-comment na primeira linha, sem nova supressão.

Migration restrita aplicada no projeto confirmado pdufhqrfdflwhsfunmpa e registrada como 20261218180915; histórico passou de 15 para 16 entradas. Criou 12 marcas e 25 categorias reais, sem produtos ou saldos de teste. Conferidos catálogo=true, entrada inicial=true, admin=false, estoque geral=false e financeiro=false para Nunes. Função anônima sem EXECUTE; RLS habilitada; chamadas inválidas e sem identidade rejeitadas em transação revertida. Isso não homologa concorrência/rollback operacional completo, que segue pendente em ambiente isolado.

QA no perfil real do Nunes: identificação de foto, categoria sugerida, descrição, navegação, pular contagem, busca web com quatro candidatos e download/preview validado passaram. Nenhum cadastro ou saldo foi criado no teste. Largura de 390 px sem overflow horizontal. Foto e contagem não foram confirmadas como dados reais.

## Adaptação supermercado

Migration aditiva 20261218183502_grocery_catalog_capture.sql: reaproveita inventory_lots/inventory_locations da modelagem SmartScan e adiciona o vínculo inventory_lot_id na entrada original, sem editar movimentos antigos. Campos lote e validade são independentes e opcionais; lote desconhecido fica NULL, sem código fictício. Dados sem contagem ficam registrados na sessão; somente contagem positiva gera entrada e eventual lote. Um lote inicial por apresentação neste fluxo. Não é um módulo de reposição, conversão/desmembramento de embalagens ou FEFO.

EAN/GTIN opcional com checksum, unicidade do SKU no banco e rollback do cadastro se houver conflito. Conteúdo por embalagem é informativo e nunca multiplica saldo. Validade vencida bloqueia entrada positiva. Categorias oferecidas são descendentes de Supermercado, sem Hortifruti; categorias e produtos anteriores são preservados. Nenhuma permissão financeira ou de estoque geral foi acrescentada ao catalogador.

Publicação restrita de supermercado: migration 20261218183502 aplicada e registrada no alvo confirmado (16 → 17 entradas de histórico). Conferência SQL somente de função pura de GTIN e permissões passou; Nunes mantém entrada inicial=true, estoque geral=false, financeiro=false e anon sem EXECUTE. Não foram criados produtos, lotes de teste ou saldos fictícios. Homologação operacional concorrente continua pendente.
