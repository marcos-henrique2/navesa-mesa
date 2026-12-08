// Build do cérebro.
//  1. Servidor: esbuild resolve "@/..." (→ ../src, módulos puros do app), "@cerebro/..." (→ ./src)
//     e os pacotes mapeados em tsconfig.paths (ex.: exceljs → ./node_modules, usado por ../src)
//     pelo tsconfig e embute tudo em dist/server.js. Ficam de fora só as deps de runtime com
//     binário/arquivos próprios (em node_modules): o Agent SDK localiza o CLI nativo relativo a si.
//  2. UI própria (fatia 1b): React → dist/ui/assets/app.js + app.css, e dist/ui/index.html.
import { build } from "esbuild";
import { copyFile, mkdir, rm } from "node:fs/promises";

await build({
  entryPoints: ["src/server.ts"],
  outfile: "dist/server.js",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  tsconfig: "tsconfig.json",
  external: ["@anthropic-ai/claude-agent-sdk", "pg", "pg-native"],
  sourcemap: true,
  legalComments: "none",
  logLevel: "info",
  banner: {
    // `pg`/deps CJS usam require dinâmico; garante `require` no bundle ESM.
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
});

await rm("dist/ui", { recursive: true, force: true });
await mkdir("dist/ui/assets", { recursive: true });
await build({
  entryPoints: { app: "ui/main.tsx" },
  outdir: "dist/ui/assets",
  bundle: true,
  platform: "browser",
  target: ["chrome110", "edge110", "firefox115", "safari16"],
  format: "esm",
  tsconfig: "tsconfig.json",
  jsx: "automatic",
  minify: true,
  sourcemap: false,
  legalComments: "none",
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "info",
});
await copyFile("ui/index.html", "dist/ui/index.html");
