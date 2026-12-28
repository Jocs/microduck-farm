import { ChevronRight } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Dialog } from '../../ui'

type RowProps = {
  title: string
  icon: ReactNode
  value?: ReactNode
  alert?: boolean
  onClick: () => void
}

export function DetailRow({ title, icon, value, alert, onClick }: RowProps) {
  return (
    <button className={'ios-row' + (alert ? ' attention' : '')} onClick={onClick}>
      {icon}
      <span>{title}</span>
      {value != null && <small>{value}</small>}
      <ChevronRight size={17} />
    </button>
  )
}

export function Detail({ children, ...row }: Omit<RowProps, 'onClick'> & { children: ReactNode }) {
  const [open, show] = useState(false)
  return (
    <>
      <DetailRow {...row} onClick={() => show(true)} />
      {open && (
        <Dialog title={row.title} close={() => show(false)}>
          {children}
        </Dialog>
      )}
    </>
  )
}
