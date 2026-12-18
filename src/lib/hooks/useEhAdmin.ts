"use client";

import { useEffect, useState } from "react";
import { getSupabase } from "@/lib/data/supabase";

/**
 * A pessoa logada é admin? Pergunta ao banco (`auth_is_admin()`, 058) — a mesma regra do RLS de
 * `veiculo_renavam` (066). Enquanto não responde, ou se der erro (058 ausente, sem sessão), é
 * `false`: o que é só de admin fica escondido.
 */
export function useEhAdmin(): boolean {
  const [ehAdmin, setEhAdmin] = useState(false);
  useEffect(() => {
    let vivo = true;
    void (async () => {
      try {
        const { data, error } = await getSupabase().rpc("auth_is_admin");
        if (vivo) setEhAdmin(!error && data === true);
      } catch {
        if (vivo) setEhAdmin(false);
      }
    })();
    return () => {
      vivo = false;
    };
  }, []);
  return ehAdmin;
}
