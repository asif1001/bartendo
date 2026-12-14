import type { LucideIcon } from 'lucide-react';
import { cn } from '../utils/format';

export interface TabSpec<Id extends string> {
  id: Id;
  label: string;
  icon: LucideIcon;
  /** Future-stage destinations stay visible but locked (Stage 1 scope). */
  disabled?: boolean;
}

interface TabBarProps<Id extends string> {
  tabs: Array<TabSpec<Id>>;
  active: Id;
  onChange: (id: Id) => void;
}

/** Fixed bottom navigation — navy bar, mint active state, safe-area aware. */
export function TabBar<Id extends string>({ tabs, active, onChange }: TabBarProps<Id>) {
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t border-outline-soft bg-[#0a111a]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl"
      aria-label="Primary"
    >
      <ul className="mx-auto flex max-w-lg items-stretch px-2">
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
                  'relative flex w-full flex-col items-center gap-1 py-2.5 text-[11px] font-semibold transition active:scale-95',
                  isActive && 'text-sky-400',
                  !isActive && !tab.disabled && 'text-text-muted hover:text-text',
                  tab.disabled && 'cursor-not-allowed text-text-muted/40',
                )}
              >
                <Icon
                  className="h-[22px] w-[22px]"
                  strokeWidth={isActive ? 2.4 : 1.8}
                />
                <span className="max-w-full truncate px-0.5">{tab.label}</span>
                {isActive && (
                  <span
                    aria-hidden
                    className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-sky-400"
                  />
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
