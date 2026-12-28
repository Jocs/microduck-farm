import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export function Badge({ className, ...props }: ComponentProps<'span'>) {
  return (
    <span
      data-slot="badge"
      className={cn(
        'tag tw:flex tw:items-center tw:gap-[10px] tw:rounded-[4px] tw:border-[1.5px] tw:border-solid tw:border-border tw:bg-secondary tw:px-[7px] tw:py-[3px] tw:text-[11px] tw:font-[850] tw:tracking-[0.08em] tw:uppercase',
        className,
      )}
      {...props}
    />
  )
}
