import { useState } from 'react';
import { cn } from '../utils/format';
import { resolveImageSrc } from '../utils/image';

interface PhotoProps {
  src?: string;
  alt: string;
  className?: string;
  /** Emoji shown when no photo is available. */
  fallback?: string;
  /** Tint colour for the placeholder background. */
  tint?: string;
}

/** Image with graceful placeholder when missing / offline / failed. */
export function Photo({ src, alt, className, fallback = '🍹', tint }: PhotoProps) {
  const [failed, setFailed] = useState(false);
  const resolved = resolveImageSrc(src);

  if (!resolved || failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={cn(
          'flex items-center justify-center bg-gradient-to-br from-[#16283a] via-[#101d2e] to-[#0b1624] text-2xl',
          className,
        )}
        style={
          tint
            ? { background: `radial-gradient(circle at 35% 25%, ${tint}55, #101d2e 70%)` }
            : undefined
        }
      >
        <span aria-hidden>{fallback}</span>
      </div>
    );
  }

  return (
    <img
      src={resolved}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className={cn('object-cover', className)}
    />
  );
}

/** Square ingredient thumbnail (photo or coloured initial bubble). */
export function IngredientPhoto({
  ingredient,
  className,
  fallback = '🧃',
}: {
  ingredient?: { name: string; colour?: string; image?: string };
  className?: string;
  fallback?: string;
}) {
  if (ingredient?.image) {
    return (
      <Photo
        src={ingredient.image}
        alt={ingredient.name}
        className={cn('rounded-xl', className)}
        tint={ingredient.colour}
        fallback={fallback}
      />
    );
  }
  return (
    <div
      role="img"
      aria-label={ingredient?.name ?? 'Ingredient'}
      className={cn(
        'flex items-center justify-center rounded-xl text-[15px] font-extrabold text-white/90',
        className,
      )}
      style={{
        background: `radial-gradient(circle at 35% 25%, ${ingredient?.colour ?? '#2a6f5a'}cc, ${ingredient?.colour ?? '#132433'} 75%)`,
      }}
    >
      {(ingredient?.name ?? '?').slice(0, 1).toUpperCase()}
    </div>
  );
}
