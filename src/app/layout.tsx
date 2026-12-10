import type { Metadata } from "next";
import { Geist_Mono, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { InventoryProvider } from "@/lib/store/inventory";
import { AppShell } from "@/components/AppShell";
import { chatHabilitado } from "@/lib/chat/cerebro-client";
import { THEME_INIT_SCRIPT } from "@/lib/tema";
import { lerPapelDaSessao } from "@/lib/auth/papel";
import { PapelProvider } from "@/lib/auth/papel-contexto";

// Fonte variável (400–800 num arquivo só), auto-hospedada no build: o CSP
// `font-src 'self'` continua valendo. O subset latin já cobre ç/ã/õ/é.
const plusJakarta = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta",
  subsets: ["latin"],
});

// Itálico variável (o 800 é o do logotipo; o resto serve aos `italic` que já
// existem, que ficariam todos em 800 se só houvesse a face 800). Mesma família,
// sem preload: o arquivo só baixa na página que tiver texto em itálico.
const plusJakartaItalico = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta-italico",
  subsets: ["latin"],
  style: "italic",
  preload: false,
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "Navesa Mesa · Precificação de Seminovos",
    template: "%s · Navesa Mesa",
  },
  description: "Plataforma interna de precificação e análise de vendas de seminovos do Grupo Navesa.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Papel da sessão (app_metadata, mesmo espelho do proxy) só para o que MOSTRAR: menu e
  // controles de edição. Sem usuário (/login) vem null. Autorização de dado é do RLS.
  const papel = await lerPapelDaSessao();
  return (
    // SSR já sai com .dark (tema padrão) para não piscar claro; o script do
    // <head> tira a classe antes da pintura para quem escolheu Claro/Sistema.
    <html
      lang="pt-BR"
      suppressHydrationWarning
      className={`dark ${plusJakarta.variable} ${plusJakartaItalico.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full bg-[var(--bg-app)] text-[var(--text-body)]">
        <PapelProvider papel={papel}>
          <InventoryProvider>
            {/* Flag booleana calculada no servidor (sem URL/token): o HTML do SSR já sai
                com ou sem a aba "Chat IA", então não há flash nem hydration mismatch. */}
            <AppShell chatHabilitado={chatHabilitado()}>{children}</AppShell>
          </InventoryProvider>
        </PapelProvider>
      </body>
    </html>
  );
}
