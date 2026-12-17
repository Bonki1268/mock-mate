'use client';

import { useState } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { cn } from '@/lib/cn';
import { navCookie } from './nav-state';

/**
 * 桌機左側選單的外框：貼在頂部列下方、自己捲動，可以收起成只剩圖示的窄欄。
 * 子元素用 group-data-[collapsed=true]/side 判斷要不要隱藏文字。
 */
export function SidebarFrame({
  initialCollapsed,
  children,
}: {
  initialCollapsed: boolean;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const toggle = () => {
    document.cookie = navCookie(!collapsed);
    setCollapsed(!collapsed);
  };
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose;
  return (
    <aside
      data-collapsed={collapsed}
      className={cn(
        'group/side sticky top-14 hidden h-[calc(100vh-3.5rem)] shrink-0 self-start overflow-y-auto border-r border-line bg-surface lg:block',
        collapsed ? 'w-16' : 'w-60',
      )}
    >
      <button
        type="button"
        onClick={toggle}
        aria-expanded={!collapsed}
        aria-label={collapsed ? '展開選單' : '收起選單'}
        title={collapsed ? '展開選單' : '收起選單'}
        className={cn(
          'flex min-h-11 w-full items-center gap-2.5 px-5 text-ink-soft hover:bg-canvas',
          collapsed && 'justify-center px-0',
        )}
      >
        <Icon className="size-4" aria-hidden />
        {!collapsed && '收起選單'}
      </button>
      {children}
    </aside>
  );
}
