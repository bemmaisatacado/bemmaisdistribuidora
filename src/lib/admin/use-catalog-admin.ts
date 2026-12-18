import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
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
