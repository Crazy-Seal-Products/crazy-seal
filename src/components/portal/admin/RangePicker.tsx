import React from 'react'
import { CustomRangePicker } from './CustomRangePicker'
import { DayPicker } from './DayPicker'
import { Segmented } from './ui'

/**
 * A page's date filter: the range buttons, plus the day picker while the
 * Daily option is on, or the From and To dates while Custom is on.
 * Switching range drops the picked day and dates.
 */
export function RangePicker({
  options,
  value,
  day,
  custom,
  today,
  min,
  base,
  params,
  param = 'range',
  dailyKey = 'day',
  customKey = 'custom',
}: {
  options: readonly { key: string; label: string }[]
  value: string
  /** The day shown when Daily is on, YYYY-MM-DD. */
  day: string
  /** The dates shown when Custom is on (the range's window), YYYY-MM-DD. */
  custom?: { from: string; to: string }
  today: string
  min?: string | null
  base: string
  /** The page's other params, without `day`, `from` and `to`. */
  params: Record<string, string | undefined>
  param?: string
  /** The option key that means Daily. */
  dailyKey?: string
  /** The option key that means Custom. */
  customKey?: string
}) {
  const own = { ...params, [param]: value }
  return (
    <>
      <Segmented options={options} value={value} param={param} base={base} params={{ ...params, day: undefined, from: undefined, to: undefined }} />
      {value === dailyKey && <DayPicker day={day} today={today} min={min} base={base} params={own} />}
      {value === customKey && custom && (
        <CustomRangePicker key={`${custom.from}:${custom.to}`} from={custom.from} to={custom.to} today={today} min={min} base={base} params={own} />
      )}
    </>
  )
}
