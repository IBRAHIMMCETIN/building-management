import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

/** Yumusak dolgu; renk yalnizca durumu tasimaz, metin de tasir. */
const tones = {
  neutral: 'border-transparent bg-surface-muted text-text-secondary',
  success: 'border-transparent bg-success/12 text-success',
  warning: 'border-transparent bg-warning/12 text-warning',
  accent: 'border-transparent bg-surface-accent text-accent',
  danger: 'border-transparent bg-danger/10 text-danger',
} as const;

export function Badge({ tone = 'neutral', className, ...props }: ComponentProps<'span'> & { tone?: keyof typeof tones }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap',
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}
