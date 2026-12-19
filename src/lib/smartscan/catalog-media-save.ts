export type CatalogMediaPort = {
  upload(
    path: string,
  ): Promise<{ error: { message: string; statusCode?: string | number } | null }>;
  find(path: string): Promise<{ id: string } | null>;
  hasPrimary(): Promise<boolean>;
  insert(path: string, primary: boolean): Promise<{ error: unknown }>;
};

/** Retry only this stage: the purchase-free capture RPC has already committed once. */
export async function persistCatalogMedia(path: string, port: CatalogMediaPort) {
  try {
    if (await port.find(path)) return { saved: true, error: null };
    const upload = await port.upload(path);
    if (
      upload.error &&
      !(
        /already exists|duplicate/i.test(upload.error.message) ||
        String(upload.error.statusCode) === "409"
      )
    ) {
      return {
        saved: false,
        error: "O produto foi salvo, mas o envio da foto falhou. Tente salvar a foto novamente.",
      };
    }
    const primary = !(await port.hasPrimary());
    const inserted = await port.insert(path, primary);
    if (!inserted.error || (await port.find(path))) return { saved: true, error: null };
    // Another photo may have become primary concurrently. Keep it and append this image.
    if (primary) {
      const retry = await port.insert(path, false);
      if (!retry.error || (await port.find(path))) return { saved: true, error: null };
    }
    return {
      saved: false,
      error:
        "O produto foi salvo, mas a foto ainda não entrou na mídia. Tente salvar a foto novamente.",
    };
  } catch {
    return {
      saved: false,
      error:
        "Não foi possível confirmar a gravação da foto. Tente novamente; o produto e o estoque não serão duplicados.",
    };
  }
}
