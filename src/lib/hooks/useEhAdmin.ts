"use client";

import { useEffect, useState } from "react";
import { getSupabase } from "@/lib/data/supabase";

export type EstadoAdmin = { ehAdmin: boolean; carregando: boolean };

/**
 * A pessoa logada é admin? Pergunta ao banco (`auth_is_admin()`, 058) — a mesma regra do RLS de
 * `veiculo_renavam` (066). Enquanto não responde, ou se der erro (058 ausente, sem sessão), é
 * `false`: o que é só de admin fica escondido. `carregando` = ainda sem resposta (quem salva/exporta
 * espera, para a coluna só de admin não sumir em silêncio do arquivo do admin).
 */
export function useEhAdmin(): EstadoAdmin {
  const [estado, setEstado] = useState<EstadoAdmin>({ ehAdmin: false, carregando: true });
  useEffect(() => {
    let vivo = true;
    void (async () => {
      try {
        const { data, error } = await getSupabase().rpc("auth_is_admin");
        if (vivo) setEstado({ ehAdmin: !error && data === true, carregando: false });
      } catch {
        if (vivo) setEstado({ ehAdmin: false, carregando: false });
      }
    })();
    return () => {
      vivo = false;
    };
  }, []);
  return estado;
}
