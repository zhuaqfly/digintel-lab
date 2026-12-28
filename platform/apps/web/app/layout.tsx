import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '数智化咨询智能体平台',
  description: '面向咨询专家的项目工作台：配置驱动的多类型咨询项目端到端支撑',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
