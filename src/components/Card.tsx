import type { ReactNode } from 'react';
import { cn } from '../utils/format';

interface CardProps {
  children: ReactNode;
  className?: string;
}

/** Layered glass card used across the app. */
export function Card({ children, className }: CardProps) {
  return (
    <div
      className={cn(
        'rounded-3xl border border-[color:var(--border-glass)] bg-[linear-gradient(180deg,var(--card-top),var(--card-bottom))] p-4',
        'shadow-[0_20px_44px_-28px_rgb(0_0_0/0.85),inset_0_1px_0_rgb(255_255_255/0.045)]',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function CardTitle({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="eyebrow mb-3 flex items-center gap-2">
      {icon}
      {children}
    </div>
  );
}
