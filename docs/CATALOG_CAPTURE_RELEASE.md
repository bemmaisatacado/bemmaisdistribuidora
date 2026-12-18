# Cadastro móvel assistido

- Produtos → Cadastrar por foto; /admin/produtos?capturar=1 abre o fluxo diretamente.
- Captura/galeria são somente identificação e análise voluntária pela OpenAI. Não são persistidas como mídia do produto.
- Busca de imagem usa resultados reais de web_search, nunca URLs escritas pelo modelo. Exige revisão de modelo/cor e autorização de uso; sem correspondência, deixar pendente. Fonte e confirmação ficam em products.metadata.catalog_image_source.
- Gateway e reserva de uso existentes são reutilizados; nenhuma chave vai ao navegador. URLs assinadas por usuário/identidade/expiração; download HTTPS com DNS/IP público fixado, redirects revalidados, limite de bytes e assinatura de arquivo.
- Oito etapas, opcionais puláveis; dados preservados enquanto o diálogo permanece aberto. Nenhuma escrita de produto/estoque antes de Salvar tudo. Fechar perde o formulário não salvo.
- commit_catalog_capture reutiliza create_product_master e inventory_movements. Sessão persistente + lock + fingerprint + índice único impedem duplicação por retry. Produto, variantes e entradas positivas são uma transação.
- Owner é a organização ativa is_platform, resolvida no SQL. Para calçados, a contagem é de pares por SKU. Campo vazio não vira zero nem saldo fictício; zero não gera movimento. Não altera posições existentes. Identidade compatível existente exige revisão no catálogo.
- Permissão inventory.intake.create concede só entrada inicial em SKU criado nesta transação. Nunes continua sem inventory.manage, finance.read, ajuste, saída ou leitura geral de estoque. RLS sensíveis anteriores não são relaxadas.
- Upload da imagem ocorre após a transação; se falhar, produto/entrada permanecem válidos e a tela informa foto pendente. Retry com a mesma intenção não duplica estoque.
- Migration incremental 20261218180915_catalog_capture_intake.sql: sessão compatível com a estrutura SmartScan histórica e referências reais de categorias/marcas. O seed histórico não é reescrito: o novo bloco aditivo resolve a ambiguidade PL/pgSQL category_id. Não marca migrations históricas pendentes como aplicadas.
- Homologação isolada de concorrência/rollback PostgreSQL continua pendente; testes Node não a substituem. QA em produção deve navegar/analisar/buscar sem criar produtos ou saldos fictícios.

## Validação desta entrega

265 testes Node aprovados, typecheck e build Vercel aprovados. Lint dos arquivos novos/auxiliares aprovado; produtos.tsx mantém o erro preexistente ban-ts-comment na primeira linha, sem nova supressão.

Migration restrita aplicada no projeto confirmado pdufhqrfdflwhsfunmpa e registrada como 20261218180915; histórico passou de 15 para 16 entradas. Criou 12 marcas e 25 categorias reais, sem produtos ou saldos de teste. Conferidos catálogo=true, entrada inicial=true, admin=false, estoque geral=false e financeiro=false para Nunes. Função anônima sem EXECUTE; RLS habilitada; chamadas inválidas e sem identidade rejeitadas em transação revertida. Isso não homologa concorrência/rollback operacional completo, que segue pendente em ambiente isolado.

QA no perfil real do Nunes: identificação de foto, categoria sugerida, descrição, navegação, pular contagem, busca web com quatro candidatos e download/preview validado passaram. Nenhum cadastro ou saldo foi criado no teste. Largura de 390 px sem overflow horizontal. Foto e contagem não foram confirmadas como dados reais.
