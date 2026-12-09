import { z } from "zod";
import type { NomeTool } from "@cerebro/perfis";
import { arredondar, type ContextoTool } from "@cerebro/tools/comum";

/** Tool pronta para o registro: shape Zod (para o MCP) + execução validada. */
export type ToolNavesa = {
  nome: NomeTool;
  descricao: string;
  entrada: z.ZodRawShape;
  /**
   * Valida `input` com Zod, executa e arredonda a saída. Lança ZodError em entrada inválida.
   * Tools só de snapshot são síncronas; as de I/O (SQL, arquivo) devolvem Promise.
   */
  executar: (input: unknown, ctx: ContextoTool) => unknown;
};

export function definirTool<S extends z.ZodRawShape>(def: {
  nome: NomeTool;
  descricao: string;
  entrada: S;
  executar: (args: z.output<z.ZodObject<S>>, ctx: ContextoTool) => unknown;
  /** Não arredonda a saída (dado bruto do banco, ex.: consulta_sql). */
  bruto?: boolean;
  /** Validação entre campos (ex.: De ≤ Até), aplicada depois do shape via `superRefine`. */
  refinar?: (args: z.output<z.ZodObject<S>>, ctx: z.RefinementCtx) => void;
}): ToolNavesa {
  const base = z.object(def.entrada).strict();
  const schema = def.refinar ? base.superRefine(def.refinar) : base;
  return {
    nome: def.nome,
    descricao: def.descricao,
    entrada: def.entrada,
    executar: (input, ctx) => {
      const r = def.executar(schema.parse(input ?? {}), ctx);
      const pos = def.bruto ? <T>(x: T) => x : arredondar;
      return r instanceof Promise ? r.then(pos) : pos(r);
    },
  };
}
