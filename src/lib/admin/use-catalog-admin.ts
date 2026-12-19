import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { CatalogRpc } from "@/lib/catalog/product-operations";
export function useCatalogArchive(userId: string) {
  return useQuery({
    queryKey: ["catalog-archive-ready", userId],
    queryFn: async () => {
      const result = await (supabase as unknown as CatalogRpc).rpc("catalog_archive_ready");
      return !result.error && result.data === true;
    },
  });
}
export function useCatalogAdmin(userId: string) {
  return useQuery({
    queryKey: ["catalog-admin", userId],
    queryFn: async () => {
      const result = await supabase.rpc("is_platform_admin", { _uid: userId });
      if (result.error) throw Error("Não foi possível verificar sua permissão.");
      return result.data === true;
    },
  });
}
