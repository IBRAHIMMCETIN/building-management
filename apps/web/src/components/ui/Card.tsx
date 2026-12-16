import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

type CardProps = ComponentProps<'section'> & {
  /** Liste kartlari: uzerine gelince kenarlik belirginlesir. */
  interactive?: boolean;
};

/** Kart: beyaz yuzey, ince kenarlik, lacivert tonlu yumusak golge, genis koseler (serin gri zeminden ayrilir). */
export function Card({ className, interactive, ...props }: CardProps) {
  return (
    <section
      className={cn(
        'rounded-2xl border border-border bg-surface p-5 shadow-sm md:p-6',
        interactive && 'transition-[border-color,box-shadow] duration-150 hover:border-border-strong hover:shadow-lg',
        className,
      )}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: ComponentProps<'h2'>) {
  return <h2 className={cn('text-base font-bold tracking-tight text-text md:text-heading', className)} {...props} />;
}
