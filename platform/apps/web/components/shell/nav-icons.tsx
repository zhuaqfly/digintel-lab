// 菜单图标名 → lucide 组件（lib/nav.ts 保持为无依赖的纯函数）
import { BarChart3, BookOpen, Building2, FlaskConical, FolderKanban, LayoutDashboard, Library, Network, ScrollText, Settings, Store, Users, type LucideIcon } from 'lucide-react';
import type { NavIcon } from '@/lib/nav';

export const NAV_ICONS: Record<NavIcon, LucideIcon> = {
  folder: FolderKanban,
  library: Library,
  store: Store,
  flask: FlaskConical,
  chart: BarChart3,
  dashboard: LayoutDashboard,
  users: Users,
  building: Building2,
  settings: Settings,
  scroll: ScrollText,
  ontology: Network,
  book: BookOpen,
};
