/**
 * Markdown → HTML das respostas do assistente. Primeira camada de sanitização, pura e testável
 * em Node: HTML cru vira texto escapado, links viram só o texto (o modelo não deve escrever
 * links; downloads aparecem como chips da UI) e imagens viram o texto alternativo.
 * No browser o resultado ainda passa pelo DOMPurify (segunda camada) antes de ir para o DOM.
 */
import { Marked, type Tokens } from "marked";

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escaparHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c]);

const md = new Marked({
  gfm: true,
  breaks: true,
  async: false,
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag): string {
      return escaparHtml(text);
    },
    link(token: Tokens.Link): string {
      return this.parser.parseInline(token.tokens);
    },
    image({ text }: Tokens.Image): string {
      return escaparHtml(text);
    },
  },
});

export function markdownParaHtml(texto: string): string {
  return md.parse(texto) as string;
}
