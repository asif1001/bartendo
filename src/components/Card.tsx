import type { ReactNode } from 'react';
import { cn } from '../utils/format';

interface CardProps {
  children: ReactNode;
  className?: string;
}

/** Bordered navy surface card used across the app (reference design). */
export function Card({ children, className }: CardProps) {
  return (
    <div className={cn('rounded-2xl border border-outline-soft bg-surface p-4', className)}>
      {children}
    </div>
  );
}

export function CardTitle({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-2 text-[12px] font-bold tracking-[0.12em] text-text-muted uppercase">
      {icon}
      {children}
    </div>
  );
}
