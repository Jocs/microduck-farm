import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

const fieldStyles =
  'tw:min-w-0 tw:max-w-full tw:min-h-[42px] tw:rounded-[5px] tw:border-[1.5px] tw:border-solid tw:border-input tw:bg-white tw:px-[12px] tw:py-[10px] tw:text-[16px] tw:font-[550]'

export function Input({ className, type, ...props }: ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        fieldStyles,
        type === 'checkbox' &&
          'tw:m-0 tw:size-[19px] tw:min-h-[19px] tw:flex-none tw:cursor-pointer tw:accent-foreground',
        className,
      )}
      {...props}
    />
  )
}

// Keep the system picker and the direct-child layout of the console filters.
export function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
  return <select data-slot="native-select" className={cn(fieldStyles, className)} {...props} />
}
