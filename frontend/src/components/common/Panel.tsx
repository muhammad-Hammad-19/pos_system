import * as React from 'react';
import { cn } from '@/lib/utils';

export interface PanelProps {
  title?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  padded?: boolean;
}

export function Panel({
  title,
  actions,
  children,
  className,
  bodyClassName,
  padded = true,
}: PanelProps) {
  return (
    <section
      data-erp-panel="true"
      className={cn(
        'mb-5 overflow-hidden rounded-[8px] border border-line bg-surface',
        className,
      )}
    >
      {title || actions ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-5 py-3.5">
          {title ? <h2 className="text-[16px] font-semibold text-ink">{title}</h2> : <span />}
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={cn(padded && 'p-5', bodyClassName)}>{children}</div>
    </section>
  );
}
