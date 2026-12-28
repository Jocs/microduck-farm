import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

// The unprefixed classes are hooks for the website, desktop and iOS layouts.
const buttonVariants = cva(
  'tw:inline-flex tw:items-center tw:justify-center tw:gap-[0.6em] tw:text-center tw:font-extrabold tw:whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'button tw:bg-background tw:text-foreground',
        primary: 'button primary tw:bg-primary tw:text-primary-foreground',
        yellow: 'button yellow tw:bg-secondary tw:text-secondary-foreground',
        dark: 'button dark tw:bg-coal tw:text-white',
        destructive: 'button danger-button tw:bg-destructive tw:text-destructive-foreground',
        stop: 'stop tw:min-h-[43px] tw:bg-destructive tw:px-[20px] tw:py-[9px] tw:text-[16px] tw:tracking-[0.03em] tw:text-destructive-foreground tw:uppercase tw:compact:px-[12px] tw:compact:py-[7px] tw:compact:text-[14px]',
        icon: 'icon tw:size-[40px] tw:shrink-0',
        link: 'text-button',
        inline: 'inline-link tw:gap-[0.25em] tw:text-[17px]',
      },
      size: {
        default: '',
        sm: 'small tw:min-h-[40px] tw:px-[15px] tw:py-[7px] tw:text-[14px] tw:compact:px-[11px] tw:compact:text-[13px]',
      },
    },
    compoundVariants: [
      {
        variant: ['default', 'primary', 'yellow', 'dark', 'destructive'],
        size: 'default',
        className:
          'tw:min-h-[46px] tw:px-[19px] tw:py-[10px] tw:compact:px-[15px] tw:compact:text-[15px]',
      },
      {
        variant: ['link', 'inline'],
        className: 'tw:underline tw:decoration-2 tw:underline-offset-[5px]',
      },
    ],
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  ...props
}: ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'button'

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
