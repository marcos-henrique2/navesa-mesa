/**
 * Papel do usuário no SERVIDOR (route handlers, layout). Só servidor: usa `next/headers`
 * via `@/lib/supabase/server`.
 *
 * Duas leituras, de propósito (docs/arquitetura/acesso-por-perfil.md §5):
 *
 * - `exigirPapel(...)`: GUARDA de rota de API. Consulta o BANCO (`rpc("auth_papel")`, helper
 *   SECURITY DEFINER da 058 que lê `perfis` por `auth.uid()`), não o JWT nem o app_metadata.
 *   Revogação imediata: perfil desativado ou rebaixado perde o acesso na próxima chamada.
 *   Falha fechada: erro na RPC (ex.: 058 não aplicada) = 403. Custa uma ida ao banco, o que é
 *   irrelevante perto do LLM/cérebro que essas rotas chamam.
 *
 * - `lerPapelDaSessao()`: só para decidir o que MOSTRAR (menu, botões). Lê
 *   `user.app_metadata.papel` do `getUser()` (Auth server, valor atual), o mesmo espelho que
 *   o proxy usa, sem query extra. Nunca usar como autorização de dado: isso é do RLS.
 */
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { lerPapel, type Papel } from "@/lib/auth/rotas";

export type ResultadoPapel =
  | { ok: true; user: User; papel: Papel }
  | { ok: false; status: 401 | 403; mensagem: string };

export async function exigirPapel(...permitidos: Papel[]): Promise<ResultadoPapel> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, status: 401, mensagem: "Não autenticado" };

  const { data, error } = await supabase.rpc("auth_papel");
  const papel = error ? null : lerPapel(data as unknown);
  if (!papel || !permitidos.includes(papel)) return { ok: false, status: 403, mensagem: "Sem permissão" };
  return { ok: true, user, papel };
}

export async function lerPapelDaSessao(): Promise<Papel | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user ? lerPapel(user.app_metadata) : null;
}
