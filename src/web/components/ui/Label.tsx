import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export function Label({
  className,
  checkbox,
  htmlFor,
  children,
  ...props
}: ComponentProps<'label'> & { checkbox?: boolean }) {
  return (
    <label
      htmlFor={htmlFor}
      data-slot="label"
      className={cn(
        'tw:flex tw:text-[14px]',
        checkbox
          ? 'checkbox tw:cursor-pointer tw:items-start tw:gap-[10px] tw:font-[650]'
          : 'field tw:min-w-0 tw:flex-col tw:gap-[7px] tw:font-extrabold',
        className,
      )}
      {...props}
    >
      {children}
    </label>
  )
}
