export function installHelp(userAgent: string) {
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return "No Safari, toque em Compartilhar e depois em Adicionar à Tela de Início. Confirme em Adicionar.";
  }
  if (/Android/i.test(userAgent)) {
    return "No Chrome, abra o menu ⋮ e toque em Instalar aplicativo ou Adicionar à tela inicial. Se abriu pelo WhatsApp, primeiro escolha Abrir no Chrome.";
  }
  return "Abra o menu do navegador e escolha Instalar BemMais Catálogo ou Adicionar à tela inicial. No celular, use Chrome no Android ou Safari no iPhone.";
}
