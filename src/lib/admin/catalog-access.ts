export const CATALOG_ROLE = "platform_catalog_editor";
export const MIN_CATALOG_PASSWORD_LENGTH = 6;
export function catalogPathAllowed(path: string) {
  return /^\/admin\/(produtos(?:\/[^/]+)?|marcas|categorias)\/?$/.test(path);
}
export function catalogPasswordValid(password: string, confirmation: string) {
  return password.length >= MIN_CATALOG_PASSWORD_LENGTH && password === confirmation;
}
export function catalogActivationLink(tokenHash: string) {
  if (!/^[a-zA-Z0-9_-]{32,256}$/.test(tokenHash)) throw new Error("INVALID_INVITATION");
  const url = new URL("https://bemmaisdistribuidora.lovable.app/ativar-catalogo");
  url.hash = new URLSearchParams({ token_hash: tokenHash }).toString();
  return url.toString();
}
export function readCatalogToken(hash: string) {
  const value = new URLSearchParams(hash.replace(/^#/, "")).get("token_hash");
  return value && /^[a-zA-Z0-9_-]{32,256}$/.test(value) ? value : null;
}
