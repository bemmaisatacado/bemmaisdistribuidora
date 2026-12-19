import { createFileRoute, Outlet, Link, useLocation } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { AdminShell } from "@/components/admin/AdminShell";
import { catalogPathAllowed } from "@/lib/admin/catalog-access";

export const Route = createFileRoute("/_authenticated/admin")({
  head: () => ({
    links: [
      { rel: "manifest", href: "/catalog.webmanifest" },
      { rel: "apple-touch-icon", href: "/catalog-icon-192.png" },
    ],
    meta: [
      { name: "theme-color", content: "#ff6500" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "BemMais Catálogo" },
      { title: "Administração geral — BemMais" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminLayout,
});

function AdminLayout() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const { user } = Route.useRouteContext();
  const { data, isLoading } = useQuery({
    queryKey: ["platform-admin", user.id],
    queryFn: async () => {
      await supabase.rpc("activate_my_invites"); // invited members become active on first session
      const { data, error } = await supabase.rpc("is_platform_admin", { _uid: user.id });
      if (error) throw error;
      if (data) return { admin: true, catalog: false };
      const catalog = await (
        supabase as unknown as {
          rpc(
            name: "is_catalog_editor",
            args: { _uid: string },
          ): PromiseLike<{ data: unknown; error: unknown }>;
        }
      ).rpc("is_catalog_editor", { _uid: user.id });
      return { admin: false, catalog: !catalog.error && catalog.data === true };
    },
  });

  if (isLoading) return <p className="p-10 text-muted-foreground">Carregando...</p>;
  if (!data?.admin && !data?.catalog)
    return (
      <main className="mx-auto max-w-lg px-6 py-20 text-center">
        <h1 className="text-2xl font-bold">Conta criada</h1>
        <p className="mt-3 text-muted-foreground">
          Seu acesso ao Administração geral ainda não foi liberado pela equipe BemMais.
        </p>
      </main>
    );
  if (!data.admin)
    return (
      <div className="admin-canvas min-h-screen p-4 sm:p-8">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-bold">BemMais · Catálogo</h1>
            <p className="text-sm">{user.email} · Somente catálogo</p>
          </div>
          <button
            onClick={async () => {
              await supabase.auth.signOut();
              window.location.assign("/entrar");
            }}
          >
            Sair
          </button>
        </header>
        <nav aria-label="Catálogo" className="mb-6 flex gap-6">
          <Link to="/admin/produtos">Produtos</Link>
          <Link to="/admin/marcas">Marcas</Link>
          <Link to="/admin/categorias">Categorias</Link>
        </nav>
        {catalogPathAllowed(pathname) ? (
          <Outlet />
        ) : (
          <main>
            <p>
              Seu acesso é restrito ao catálogo. Estoque, financeiro e administração não estão
              disponíveis.
            </p>
            <Link to="/admin/produtos">Abrir catálogo de produtos</Link>
          </main>
        )}
      </div>
    );
  return (
    <AdminShell email={user.email ?? ""}>
      <Outlet />
    </AdminShell>
  );
}
