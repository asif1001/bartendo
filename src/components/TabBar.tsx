import type { LucideIcon } from 'lucide-react';
import { cn } from '../utils/format';

export interface TabSpec<Id extends string> {
  id: Id;
  label: string;
  icon: LucideIcon;
  /** Future-stage destinations stay visible but locked. */
  disabled?: boolean;
}

interface TabBarProps<Id extends string> {
  tabs: Array<TabSpec<Id>>;
  active: Id;
  onChange: (id: Id) => void;
}

/** Floating glass tab bar — safe-area aware, mint active pill. */
export function TabBar<Id extends string>({ tabs, active, onChange }: TabBarProps<Id>) {
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[color:var(--border-glass)] bg-[color:var(--nav-bg)] pb-[env(safe-area-inset-bottom)] backdrop-blur-2xl"
      aria-label="Primary"
    >
      <ul className="mx-auto flex max-w-lg items-stretch px-3">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = tab.id === active;
          return (
            <li key={tab.id} className="flex-1">
              <button
                type="button"
                disabled={tab.disabled}
                onClick={() => onChange(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                title={tab.disabled ? 'Available in a later stage' : tab.label}
                className={cn(
                  'relative flex w-full flex-col items-center gap-1 pt-2 pb-2.5 text-[10.5px] font-semibold tracking-tight transition active:scale-95',
                  isActive && 'text-sky-400',
                  !isActive && !tab.disabled && 'text-text-muted hover:text-text',
                  tab.disabled && 'cursor-not-allowed text-text-muted/40',
                )}
              >
                <span
                  className={cn(
                    'flex h-7 w-12 items-center justify-center rounded-full transition-colors duration-200',
                    isActive && 'bg-sky-400/15',
                  )}
                >
                  <Icon className="h-[21px] w-[21px]" strokeWidth={isActive ? 2.4 : 1.8} />
                </span>
                <span className="max-w-full truncate px-0.5">{tab.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
