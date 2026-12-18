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
 * - `lerPapelDaSessao()`: só para decidir o que MOSTRAR (menu, botões, qual tela de vendas).
 *   Lê a claim `app_metadata.papel` do JWT validado por `getClaims()`, a MESMA fonte do proxy
 *   (src/lib/supabase/middleware.ts): menu e proxy nunca discordam. Mudança de papel chega no
 *   próximo refresh do token. Nunca usar como autorização de dado: isso é do RLS.
 */
import { createClient } from "@/lib/supabase/server";
import { lerPapel, type Papel } from "@/lib/auth/rotas";
import { exigirPapelCom, type ResultadoPapel } from "@/lib/auth/exigir-papel";

export type { ResultadoPapel };

export async function exigirPapel(...permitidos: Papel[]): Promise<ResultadoPapel> {
  const supabase = await createClient();
  return exigirPapelCom(
    {
      usuario: async () => (await supabase.auth.getUser()).data.user,
      papelNoBanco: async () => {
        const { data, error } = await supabase.rpc("auth_papel");
        return { data: data as unknown, error };
      },
    },
    permitidos,
  );
}

export async function lerPapelDaSessao(): Promise<Papel | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  return claims?.sub ? lerPapel(claims.app_metadata) : null;
}
