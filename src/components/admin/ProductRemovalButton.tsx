import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { productOperationError, type CatalogRpc } from "@/lib/catalog/product-operations";
import { FormModal } from "./Modal";
import { Btn, Field, TextInput } from "./ui";
export function ProductRemovalButton({
  product,
  onRemoved,
}: {
  product: { id: string; name: string; updated_at: string; status: string };
  onRemoved?: () => void;
}) {
  const restoring = product.status === "archived";
  const cache = useQueryClient();
  const [open, setOpen] = useState(false),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null);
  async function remove() {
    setBusy(true);
    setError(null);
    try {
      if (reason.trim().length < 5)
        throw Error("Informe um motivo com pelo menos cinco caracteres.");
      const response = await (supabase as unknown as CatalogRpc).rpc(
        restoring ? "restore_catalog_product" : "remove_catalog_product",
        {
          _product_id: product.id,
          _reason: reason.trim(),
          _expected_updated_at: product.updated_at,
        },
      );
      if (response.error) throw Error(productOperationError(response.error.message));
      await cache.invalidateQueries({ queryKey: ["catalog-central"] });
      await cache.invalidateQueries({ queryKey: ["catalog-metrics"] });
      await cache.invalidateQueries({ queryKey: ["product-360"] });
      setOpen(false);
      onRemoved?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível remover.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Btn
        variant="ghost"
        className="text-danger"

        onClick={() => setOpen(true)}
      >
        {restoring ? "Restaurar rascunho" : "Excluir produto"}
      </Btn>
      {open && (
        <FormModal
          open
          onOpenChange={(value) => {
            if (!busy) setOpen(value);
          }}
          title={restoring ? "Restaurar rascunho" : "Excluir do catálogo"}
          onSubmit={() => void remove()}
          submitting={busy}
          error={error}
          submitLabel={restoring ? "Confirmar restauração" : "Confirmar remoção"}
        >
          <p className="text-sm font-semibold break-words">{product.name}</p>
          <p className="text-sm">
            {restoring
              ? "O produto voltará como rascunho, sem publicação automática ou alteração de estoque e preços."
              : "O produto será arquivado e sairá da lista padrão. O histórico será preservado e poderá ser consultado pelo filtro Arquivado. Não apagamos estoque nem pedidos."}
          </p>
          <p className="text-sm text-muted-foreground">
            O estoque e seu histórico são preservados. Produtos com ofertas, lojas ou pedidos
            vinculados exigem revisão antes da remoção.
          </p>
          <Field label="Motivo obrigatório">
            <TextInput
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              required
              minLength={5}
            />
          </Field>
        </FormModal>
      )}
    </>
  );
}
