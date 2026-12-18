/**
 * Núcleo puro do `exigirPapel` (src/lib/auth/papel.ts): sem Next nem Supabase, testável com
 * um acesso falso. Falha fechada: sem usuário = 401; erro na RPC, papel nulo ou papel fora
 * da lista = 403.
 */
import type { User } from "@supabase/supabase-js";
import { lerPapel, type Papel } from "@/lib/auth/rotas";

export type ResultadoPapel =
  | { ok: true; user: User; papel: Papel }
  | { ok: false; status: 401 | 403; mensagem: string };

/** O que a guarda precisa do Supabase: o usuário da sessão e o `rpc("auth_papel")`. */
export type AcessoPapel = {
  usuario: () => Promise<User | null>;
  papelNoBanco: () => Promise<{ data: unknown; error: unknown }>;
};

export async function exigirPapelCom(acesso: AcessoPapel, permitidos: readonly Papel[]): Promise<ResultadoPapel> {
  const user = await acesso.usuario();
  if (!user) return { ok: false, status: 401, mensagem: "Não autenticado" };

  const { data, error } = await acesso.papelNoBanco();
  const papel = error ? null : lerPapel(data);
  if (!papel || !permitidos.includes(papel)) return { ok: false, status: 403, mensagem: "Sem permissão" };
  return { ok: true, user, papel };
}
