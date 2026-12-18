# SmartScan somente catálogo

Fluxo em /admin/produtos → cadastro rápido/completo: até duas fotos, análise explícita, revisão e aplicação das sugestões no wizard existente. Nome/referência/descrições/atributos editáveis. Marca e categoria resolvidas somente por correspondência única com identificadores existentes. Não cria variantes com disponibilidade presumida nem inventa GTIN. Criação usa create_product_master, sempre rascunho, mantendo verificação de duplicidade e matriz existente.

Permissão: can_manage_master_catalog no backend; o perfil platform_catalog_editor mantém somente catalog.master.write. Não recebe catalog.manage, inventário, financeiro ou aprovação. O SmartScan operacional antigo não foi liberado ou modificado e sua migration não deve ser aplicada para esta função.

Fotos comprimidas no navegador, até 1.200.000 bytes cada e duas imagens; backend confere formato inline, assinatura binária e limites. Sem URLs arbitrárias, sem leitura remota fornecida pelo cliente. Fotos enviadas à OpenAI somente após clique informado; store:false. Logs contêm apenas identificadores, modelo, tokens, duração e status. Após revisão/criação, fotos são salvas no product-media privado pelas permissões do próprio usuário. Falha de mídia gera aviso sem repetir criação de produto; produto e mídia não compartilham transação.

Gateway/provedor existentes reutilizados. Vercel Production: OPENAI_API_KEY sensível e OPENAI_VISION_MODEL=gpt-6.1-terra. Nenhuma chave no cliente/banco. Modelo recomendado verificado em https://developers.openai.com/api/docs/models/gpt-6.1-terra. Não é pesquisa externa ou garantia de identidade/autenticidade: revisão humana obrigatória.

Migration incremental 20261218145831_catalog_photo_assistant.sql: somente configuração de IA e RPC de reserva de uso. Limite inicial de 500 tentativas por organização/mês, configurável em ai_features.monthly_quota_per_org; 12 por minuto. Contabiliza tentativas inclusive falhas, com lock por organização no PostgreSQL. Não altera tabelas de estoque, pedidos, pagamentos ou permissões do perfil. Outros toggles de IA preservados. Banco confirmado antes da implantação: OpenAI e todos os sete recursos anteriores desativados.

Validação local: 237 → 248 testes, typecheck e build Vercel aprovados. Lint dos novos arquivos/gateway/provedor/testes aprovado. A página produtos.tsx preserva uma infração preexistente ban-ts-comment na linha 1 (@ts-nocheck); não foi adicionada supressão e não se ampliou escopo para reescrever tipos legados. Testes estáticos não homologam RLS/concorrência. Teste real de análise depende de chave/modelo/crédito na OpenAI e foto real; não criar produto fictício de teste na produção.

Implantação: migration aplicada no projeto pdufhqrfdflwhsfunmpa em transação única e registrada integralmente (histórico 14 → 15). Consultas reais confirmaram EXECUTE negado a anon, somente catalog.master.write para o perfil e zero outros recursos de IA habilitados. Interface de produção verificada, com seleção/compressão/prévia de foto existente do projeto, sem criar produto ou chamar a OpenAI. A Central de IA ainda informou chave ausente no servidor dessa publicação. Teste real da OpenAI segue pendente até configuração da chave/modelo e redeploy.

O acesso direto a /smartscan redireciona o catalogador ativo para /admin/produtos, onde há o botão Cadastrar por foto. O SmartScan operacional existente permanece inalterado para seus demais usuários; não foi habilitado para Nunes.

## Correção da captura mobile

A câmera agora usa input nativo diretamente tocável com capture=environment, sem .click() em campo display:none. Galeria permanece disponível, com orientação para abrir no Chrome se o navegador interno bloquear a captura. Não foi homologada câmera física Android nesta máquina.

A foto de identificação NÃO é mais passada ao wizard nem enviada ao bucket product-media. Nunca se torna imagem oficial automaticamente. O rascunho atual pode ficar sem imagem oficial até a implementação da busca/aprovação de imagens externas. Nenhuma mídia já existente foi apagada.
