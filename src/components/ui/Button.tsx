import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/utils'

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-semibold transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 active:scale-[0.97]',
  {
    variants: {
      variant: {
        default:
          'btn-shimmer text-white bg-gradient-to-r from-[var(--primary-hex)] to-[var(--primary-to)] border border-white/25 shadow-[var(--glow-primary)] hover:brightness-110 hover:-translate-y-[1px]',
        destructive:
          'text-white bg-gradient-to-r from-rose-500 to-red-600 border border-white/25 shadow-[0_8px_24px_-4px_rgba(244,63,94,0.45)] hover:brightness-110 hover:-translate-y-[1px]',
        outline:
          'glass-pill text-foreground hover:bg-white/15 border border-white/25',
        secondary:
          'bg-white/10 text-foreground border border-white/15 backdrop-blur-xl hover:bg-white/15',
        ghost: 'hover:bg-white/10 hover:text-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
        glass: 'glass-panel-interactive text-foreground',
      },
      size: {
        default: 'h-9 px-4 py-2',
        sm: 'h-8 px-3 text-xs',
        lg: 'h-11 px-6',
        xl: 'h-12 px-8 text-base',
        icon: 'h-9 w-9',
        'icon-sm': 'h-7 w-7',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
)

interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
  loading?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading, children, disabled, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button'
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        disabled={disabled || loading}
        {...props}
      >
        {loading ? (
          <>
            <span className="h-4 w-4 rounded-full border-2 border-current border-t-transparent animate-spin" />
            {children}
          </>
        ) : children}
      </Comp>
    )
  }
)
Button.displayName = 'Button'

export { Button, buttonVariants }
