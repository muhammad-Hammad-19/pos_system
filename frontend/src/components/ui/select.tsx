import * as React from 'react';
import { cn } from '@/lib/utils';

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  forceLtr?: boolean;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, forceLtr = false, children, ...props }, ref) => (
    <select
      ref={ref}
      data-ltr={forceLtr ? 'true' : undefined}
      dir={forceLtr ? 'ltr' : undefined}
      className={cn(
        'flex h-10 min-h-[40px] w-full rounded-[6px] border border-line bg-surface px-3 py-1.5 text-[13px] text-ink outline-none transition-shadow focus:border-brand focus:ring-2 focus:ring-[#B33132]/15 disabled:cursor-not-allowed disabled:bg-canvas disabled:text-muted',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  ),
);
Select.displayName = 'Select';
