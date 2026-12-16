import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'btn-erp inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] border font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B33132]/35 disabled:pointer-events-none disabled:opacity-45',
  {
    variants: {
      variant: {
        default: 'border-line bg-surface text-ink hover:bg-brand-tint hover:border-brand-border',
        primary: 'border-brand bg-brand text-white hover:border-brand-hover hover:bg-brand-hover',
        danger: 'border-line bg-surface text-danger hover:bg-[#fef2f2]',
        ghost: 'border-transparent bg-transparent text-ink/80 hover:bg-brand-soft hover:text-brand-hover',
      },
      size: {
        default: 'h-10 min-h-[40px] px-[14px] py-2 text-[13px]',
        sm: 'min-h-[32px] px-2.5 py-1 text-[12px]',
        lg: 'h-[44px] min-h-[44px] px-4 py-2 text-[13px]',
        icon: 'h-10 w-10 p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type = 'button', ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : type}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';
