'use client';

import * as React from 'react';
import { Star } from 'lucide-react';

import { cn } from '@/lib/utils';

export interface PromptEffectivenessRatingProps {
  value: number;
  onChange: (value: number) => void;
  className?: string;
}

export const PromptEffectivenessRating: React.FC<PromptEffectivenessRatingProps> = ({
  value,
  onChange,
  className,
}) => {
  const [hover, setHover] = React.useState<number | null>(null);
  const display = hover ?? value;

  return (
    <div
      role="group"
      aria-label="Prompt effectiveness"
      className={cn('flex items-center gap-0.5', className)}
      onMouseLeave={() => setHover(null)}
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const active = display >= n;
        return (
          <button
            key={n}
            type="button"
            className={cn(
              'rounded p-0.5 transition-colors duration-150',
              'hover:scale-110 active:scale-95',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
              active ? 'text-amber-500' : 'text-muted-foreground/45',
            )}
            aria-label={`${n} star${n > 1 ? 's' : ''} of 5`}
            onMouseEnter={() => setHover(n)}
            onClick={() => onChange(n === value ? 0 : n)}
          >
            <Star className={cn('size-4 transition-colors', active && 'fill-current')} strokeWidth={1.5} />
          </button>
        );
      })}
    </div>
  );
};
