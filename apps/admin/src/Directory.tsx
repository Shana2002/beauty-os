import { type CSSProperties, type ReactNode } from 'react'
import { ArrowLeft, CalendarDays, ChevronRight, Search } from 'lucide-react'
import { dateLabel, initials } from '@beautyos/shared'
import './directory.css'

export function Person({ name, index = 0 }: { name: string; index?: number }) {
  return (
    <span className="person">
      <i className={'monogram hue' + (index % 5)}>{initials(name)}</i>
      {name}
    </span>
  )
}
export function Badge({ label }: { label: string }) {
  const tone =
    (
      {
        Booked: 1,
        'In service': 2,
        'Checked in': 3,
        Paid: 2,
        'Awaiting verification': 3,
        'Transfer rejected': 4,
        'Payout due': 3,
        'No-show': 4,
        Reviewed: 2,
        Cancelled: 4,
      } as Record<string, number>
    )[label] ?? 0
  return <span className={'pill hue' + tone}>{label}</span>
}
export function Grid({
  columns,
  widths,
  children,
  empty,
}: {
  columns: string[]
  widths: string
  children: ReactNode
  empty?: string
}) {
  return (
    <div className="record-grid" style={{ '--columns': widths + ' 20px' } as CSSProperties}>
      <div className="record-head">
        {columns.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
      {empty ? <p className="no-records">{empty}</p> : children}
    </div>
  )
}
export function Row({ children, open }: { children: ReactNode; open: () => void }) {
  return (
    <button className="record" type="button" onClick={open}>
      {children}
      <ChevronRight size={16} />
    </button>
  )
}
export function Find({
  value,
  change,
  placeholder,
}: {
  value: string
  change: (s: string) => void
  placeholder: string
}) {
  return (
    <label className="find">
      <Search size={19} />
      <input
        type="search"
        value={value}
        aria-label={placeholder}
        placeholder={placeholder}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  )
}
export function DateField({ day, change }: { day: string; change: (s: string) => void }) {
  return (
    <label className="date-field">
      <CalendarDays size={17} />
      {day ? dateLabel(day, 'full') : 'All dates'}
      <input
        aria-label="Choose date"
        type="date"
        value={day}
        onChange={(e) => change(e.target.value)}
        onClick={(e) => e.currentTarget.showPicker?.()}
      />
    </label>
  )
}
export function Back({ label, close }: { label: string; close: () => void }) {
  return (
    <button type="button" onClick={close}>
      <ArrowLeft size={17} />
      {label}
    </button>
  )
}
