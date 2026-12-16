import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChatIaEmbutido } from "@/components/cerebro/ChatIaEmbutido";
import { origemCerebro } from "@/lib/cerebro/embed";

export const metadata: Metadata = { title: "Chat IA" };

/**
 * Chat IA do cérebro dentro do site (doc cerebro-servidor §12): menu lateral do site à esquerda,
 * a UI do cérebro (iframe) na área de conteúdo. Sem NEXT_PUBLIC_CEREBRO_LAN_URL a rota não existe.
 */
export default function ChatIaPage() {
  const origem = origemCerebro(process.env.NEXT_PUBLIC_CEREBRO_LAN_URL);
  if (!origem) notFound();
  return <ChatIaEmbutido origem={origem} />;
}
