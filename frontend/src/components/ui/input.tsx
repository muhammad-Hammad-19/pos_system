import * as React from 'react';
import { cn } from '@/lib/utils';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  forceLtr?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = 'text', forceLtr = false, dir, onWheel, ...props }, ref) => {
    const isLtrType =
      forceLtr ||
      type === 'number' ||
      type === 'tel' ||
      type === 'date' ||
      type === 'password' ||
      type === 'email';

    const handleWheel = (event: React.WheelEvent<HTMLInputElement>) => {
      if (type === 'number' && document.activeElement === event.currentTarget) {
        event.currentTarget.blur();
      }
      onWheel?.(event);
    };

    return (
      <input
        ref={ref}
        type={type}
        dir={isLtrType ? 'ltr' : dir ?? 'auto'}
        data-ltr={isLtrType ? 'true' : undefined}
        onWheel={handleWheel}
        className={cn(
          'flex h-10 min-h-[40px] w-full rounded-[6px] border border-line bg-surface px-3 py-2 text-[13px] text-ink outline-none transition-shadow placeholder:text-muted/80 focus:border-brand focus:ring-2 focus:ring-[#B33132]/15 disabled:cursor-not-allowed disabled:bg-canvas disabled:text-muted read-only:bg-canvas read-only:text-muted',
          type === 'number' &&
            '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none',
          className,
        )}
        {...props}
      />
    );
  },
);
Input.displayName = 'Input';
