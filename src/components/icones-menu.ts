import {
  LayoutDashboard, Car, TrendingUp, Building2, Upload, Sparkles, LineChart, Repeat, Users, BarChart3,
  ClipboardCheck, MessageSquare, Settings, Store, TableProperties, FileSpreadsheet, type LucideIcon,
} from "lucide-react";
import type { IconeMenu } from "@/lib/navigation/menu";

/** Ícone de cada item do menu (o modelo em `@/lib/navigation/menu` é puro, sem React). */
export const ICONE_MENU: Record<IconeMenu, LucideIcon> = {
  "visao-geral": LayoutDashboard,
  estoque: Car,
  relatorios: FileSpreadsheet,
  vendas: TrendingUp,
  "painel-matriz": BarChart3,
  "todas-lojas": Store,
  repasses: Repeat,
  mesa: TableProperties,
  conferencia: ClipboardCheck,
  leads: Users,
  chat: MessageSquare,
  configuracoes: Settings,
  upload: Upload,
  lojas: Building2,
  insights: Sparkles,
  analise: LineChart,
};
