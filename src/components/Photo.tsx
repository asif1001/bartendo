import { useState } from 'react';
import { Camera, Martini } from 'lucide-react';
import { cn } from '../utils/format';
import { resolveImageSrc } from '../utils/image';

interface PhotoProps {
  src?: string;
  alt: string;
  className?: string;
  /** Tint colour for the placeholder background. */
  tint?: string;
  /** Vector placeholder shown when there is no usable photo. */
  fallbackIcon?: 'martini' | 'camera';
}

/** Image with a clean vector placeholder when missing / offline / failed. */
export function Photo({ src, alt, className, tint, fallbackIcon = 'martini' }: PhotoProps) {
  // Remember which photo failed, so a replacement photo gets its own attempt.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const resolved = resolveImageSrc(src);

  if (!resolved || failedSrc === resolved) {
    const FallbackIcon = fallbackIcon === 'camera' ? Camera : Martini;
    return (
      <div
        role="img"
        aria-label={alt}
        className={cn(
          'flex items-center justify-center bg-gradient-to-br from-[#15293d] via-[#0f1f31] to-[#0a1625]',
          className,
        )}
        style={
          tint
            ? { background: `radial-gradient(circle at 35% 25%, ${tint}55, #0f1f31 72%)` }
            : undefined
        }
      >
        <FallbackIcon
          aria-hidden
          strokeWidth={1.5}
          className="text-white/25"
          style={{ width: '34%', height: '34%', maxWidth: 46, maxHeight: 46, minWidth: 14, minHeight: 14 }}
        />
      </div>
    );
  }

  return (
    <img
      src={resolved}
      alt={alt}
      loading="lazy"
      onError={() => setFailedSrc(resolved)}
      className={cn('object-cover', className)}
    />
  );
}

/** Square ingredient thumbnail (photo or coloured initial bubble). */
export function IngredientPhoto({
  ingredient,
  className,
}: {
  ingredient?: { name: string; colour?: string; image?: string };
  className?: string;
}) {
  if (ingredient?.image) {
    return (
      <Photo
        src={ingredient.image}
        alt={ingredient.name}
        className={cn('rounded-xl', className)}
        tint={ingredient.colour}
      />
    );
  }
  return (
    <div
      role="img"
      aria-label={ingredient?.name ?? 'Ingredient'}
      className={cn(
        'flex items-center justify-center rounded-xl text-[14px] font-extrabold text-white/90 ring-1 ring-white/10 ring-inset',
        className,
      )}
      style={{
        background: `radial-gradient(circle at 32% 24%, ${ingredient?.colour ?? '#2a6f5a'}dd, ${ingredient?.colour ?? '#132433'}88 78%)`,
      }}
    >
      {(ingredient?.name ?? '?').slice(0, 1).toUpperCase()}
    </div>
  );
}
