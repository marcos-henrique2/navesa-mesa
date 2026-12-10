"use client";

/**
 * Falha fechada do acesso por perfil (docs/arquitetura/acesso-por-perfil.md §5.1): o proxy
 * manda pra cá quem está logado mas não tem papel (conta sem perfil, perfil inativo).
 * Sem shell nem DataGate (AppShell trata como o /login). Só deixa sair da conta.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, LogOut, ShieldAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

export default function SemAcessoPage() {
  const router = useRouter();
  const [saindo, setSaindo] = useState(false);

  async function sair() {
    setSaindo(true);
    try {
      await createClient().auth.signOut();
      router.replace("/login");
      router.refresh();
    } finally {
      setSaindo(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-app)] px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <img src="/logo-navesa.png" alt="Grupo Navesa" className="h-16 object-contain dark:brightness-0 dark:invert" />
          <p className="mt-3 text-sm text-[var(--text-muted)]">Mesa de Precificação · Seminovos</p>
        </div>

        <div className="rounded-2xl border border-[var(--border-soft)] bg-[var(--bg-surface)] p-6 shadow-sm">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <h1 className="text-base font-semibold text-[var(--text-strong)]">Sem acesso</h1>
          </div>
          <p className="mt-2 text-sm text-[var(--text-body)]">
            Sua conta ainda não tem permissão para usar o Navesa Mesa, ou foi desativada.
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">Fale com o administrador para liberar o acesso.</p>

          <button
            type="button"
            onClick={sair}
            disabled={saindo}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--border-soft)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-body)] transition hover:bg-[var(--bg-muted)] hover:text-[var(--text-strong)] disabled:opacity-50"
          >
            {saindo ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
            Sair da conta
          </button>
        </div>
      </div>
    </div>
  );
}
