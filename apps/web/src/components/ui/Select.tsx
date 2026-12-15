import { ChevronDown } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export type SelectProps = ComponentProps<'select'> & { invalid?: boolean };

/** Yerel <select>: mobilde isletim sisteminin secicisi acilir (erisilebilir, hafif). */
export function Select({ className, invalid, children, ...props }: SelectProps) {
  return (
    <div className="relative">
      <select
        aria-invalid={invalid || undefined}
        className={cn(
          'h-11 w-full appearance-none rounded-md border border-border-strong bg-surface pr-10 pl-3.5 text-body text-text shadow-xs transition-colors',
          'focus:border-accent focus:ring-4 focus:ring-accent/15 focus:outline-none',
          'aria-invalid:border-danger disabled:opacity-60',
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
    </div>
  );
}
