/**
 * Tipos do exceljs quando o import vem de ../src (gerador do Relatório customizado do site).
 *
 * Num clone limpo só existe cerebro/node_modules, então o tsconfig mapeia "exceljs" para
 * ./node_modules/exceljs/excel.js (o `main` do pacote: tsx e esbuild carregam o CJS certo; o
 * diretório não serve porque o pacote traz um index.ts que exporta o namespace de dist/es5).
 * Como o alvo é JS, o tsc não acha os tipos sozinho: esta declaração aponta para o index.d.ts
 * do próprio pacote ("exceljs-tipos" no tsconfig), sem copiar nada.
 */
declare module "exceljs" {
  export * from "exceljs-tipos";
  import * as ExcelJS from "exceljs-tipos";
  export default ExcelJS;
}
