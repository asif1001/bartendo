import { Star } from 'lucide-react';
import { cn } from '../utils/format';

const VALUES = [1, 2, 3, 4, 5];

/** Read-only 1-5 star rating; renders nothing for unrated drinks. */
export function Stars({ rating, className }: { rating?: number; className?: string }) {
  if (!rating) return null;
  return (
    <span role="img" aria-label={`${rating} of 5 stars`} className={cn('inline-flex items-center gap-0.5', className)}>
      {VALUES.map((v) => (
        <Star
          key={v}
          aria-hidden
          className={cn('h-[1em] w-[1em]', v <= rating ? 'fill-amber-300 text-amber-300' : 'text-white/35')}
        />
      ))}
    </span>
  );
}

/** Star picker; tapping the current rating clears it. */
export function StarInput({
  value,
  onChange,
}: {
  value?: number;
  onChange: (rating: number | undefined) => void;
}) {
  return (
    <div className="flex" role="group" aria-label="Star rating">
      {VALUES.map((v) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v === value ? undefined : v)}
          aria-label={`${v} star${v === 1 ? '' : 's'}`}
          aria-pressed={v === value}
          className="flex h-11 w-11 items-center justify-center transition active:scale-90"
        >
          <Star
            className={cn('h-6 w-6', value && v <= value ? 'fill-amber-400 text-amber-400' : 'text-text-muted')}
          />
        </button>
      ))}
    </div>
  );
}
