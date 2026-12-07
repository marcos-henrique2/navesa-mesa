/**
 * Onde está o executável do Claude Code que o Agent SDK spawna.
 *
 * Conferido no @anthropic-ai/claude-agent-sdk 0.3.319 (sdk.mjs, função que monta a lista de
 * candidatos): sem `pathToClaudeCodeExecutable`, o SDK faz `require.resolve` de
 * `@anthropic-ai/claude-agent-sdk-<plataforma>-<arch>/claude[.exe]`, o pacote opcional que o
 * npm instala junto (no Windows x64: `claude-agent-sdk-win32-x64/claude.exe`, CLI 2.1.319).
 * Esse pacote tem a MESMA versão do SDK e está no package-lock: o CLI fica pinado dentro de
 * cerebro/node_modules, sem `npm i -g` (que instalaria no perfil do admin, invisível para
 * svc-cerebro) e sem autoupdate.
 *
 * No Windows passamos o caminho explicitamente (o mesmo que o SDK acharia), para que o
 * `--version` do /api/status e o processo do agente usem exatamente o mesmo binário, e para
 * que um CLI global no PATH nunca seja usado por engano. No Linux (Docker) deixamos o SDK
 * escolher entre glibc e musl.
 */
import { createRequire } from "node:module";

export type Resolver = (especificador: string) => string;

export function resolverCliClaude(
  env: NodeJS.ProcessEnv = process.env,
  plataforma: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  resolver: Resolver = createRequire(import.meta.url).resolve,
): string | undefined {
  const explicito = env.CEREBRO_CLAUDE_BIN?.trim();
  if (explicito) return explicito;
  if (plataforma !== "win32") return undefined;
  try {
    return resolver(`@anthropic-ai/claude-agent-sdk-win32-${arch}/claude.exe`);
  } catch {
    return undefined;
  }
}
