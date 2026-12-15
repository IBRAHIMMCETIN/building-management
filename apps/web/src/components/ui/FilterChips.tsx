import { Check } from 'lucide-react';
import { cn } from '@/lib/cn';

type Props<T extends string> = {
  label: string;
  value: T;
  options: readonly { value: T; label: string; count?: number }[];
  onChange: (value: T) => void;
};

/** Tek secimli filtre dugmeleri (aria-pressed). Secili cip onay isareti tasir (renk tek basina degil). */
export function FilterChips<T extends string>({ label, value, options, onChange }: Props<T>) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 text-small font-medium text-text-secondary transition-colors',
            'hover:border-border-strong hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
            value === o.value && 'border-accent/40 bg-surface-accent text-accent hover:border-accent/60 hover:text-accent',
          )}
        >
          {value === o.value && <Check className="size-3.5" aria-hidden="true" />}
          {o.label}
          {o.count !== undefined && (
            <span className={cn('rounded-full px-1.5 text-xs tabular-nums', value === o.value ? 'bg-surface text-accent' : 'bg-surface-muted text-muted')}>
              {o.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
