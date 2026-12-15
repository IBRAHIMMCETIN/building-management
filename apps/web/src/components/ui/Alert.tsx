import { CircleAlert, CircleCheck, Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

const tones = {
  info: { icon: Info, className: 'border-border bg-surface-muted text-text-secondary' },
  warning: { icon: CircleAlert, className: 'border-warning/20 bg-warning/8 text-warning' },
  success: { icon: CircleCheck, className: 'border-success/20 bg-success/8 text-success' },
  danger: { icon: CircleAlert, className: 'border-danger/20 bg-danger/8 text-danger' },
} as const;

export function Alert({ tone = 'info', children }: { tone?: keyof typeof tones; children: ReactNode }) {
  const { icon: Icon, className } = tones[tone];
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn('flex items-start gap-2.5 rounded-lg border px-4 py-3 text-small', className)}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}
