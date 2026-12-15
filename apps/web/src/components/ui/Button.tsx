import { LoaderCircle } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

const variants = {
  /** Sayfanin ana aksiyonu: dolu, canli. */
  primary: 'bg-primary text-on-primary shadow-xs hover:bg-primary-hover',
  /** Ikincil aksiyon: beyaz yuzey + ince kenarlik. */
  secondary: 'border border-border bg-surface text-text shadow-xs hover:border-border-strong hover:bg-surface-muted',
  ghost: 'text-text-secondary hover:bg-surface-muted hover:text-text',
  /** Kart ici kucuk aksiyonlar (Duzenle, Arsivle...): ikonlu, sessiz. */
  subtle: 'text-muted hover:bg-surface-muted hover:text-text',
  danger: 'bg-danger text-white shadow-xs hover:opacity-90',
} as const;

const sizes = {
  xs: 'h-8 gap-1.5 px-2.5 text-xs',
  sm: 'h-9 px-3.5 text-small',
  /** En az 44px dokunma alani. */
  md: 'h-11 px-5 text-small',
} as const;

export type ButtonProps = ComponentProps<'button'> & {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
  loading?: boolean;
};

/**
 * Dugme gorunumu (ayni varyant / boyut tablosu): baska bir ekrana goturen ve dugme gibi gorunmesi
 * gereken baglantilar (`<Link className={buttonClasses('secondary')}>`) icin.
 */
export function buttonClasses(variant: keyof typeof variants = 'primary', size: keyof typeof sizes = 'md', className?: string) {
  return cn(
    'inline-flex items-center justify-center gap-2 rounded-md font-semibold transition-colors',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
    'disabled:cursor-not-allowed disabled:opacity-50',
    variants[variant],
    sizes[size],
    className,
  );
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  className,
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClasses(variant, size, className)}
      {...props}
    >
      {loading && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}
