import { weekdayIndex } from './time'

export interface RawSchedule {
  name: string
  type: string
  start_date?: string | null
  end_date?: string | null
  meal_periods: { meal_period: string; opening_hours: string }[]
}

export interface Hours {
  open: number
  close: number
}

const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

function coversDay(selector: string, day: number): boolean {
  return selector.split(',').some((part) => {
    const [from, to = from] = part.trim().split('-').map((d) => DAYS.indexOf(d))
    if (from < 0 || to < 0) return false
    return from <= to ? day >= from && day <= to : day >= from || day <= to
  })
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

// Reads strings like "Mo-Fr 07:00-10:00; Sa,Su off". Later rules win. A day
// that no rule covers is closed.
export function parseOpeningHours(text: string, date: string): Hours | null {
  const day = weekdayIndex(date)
  let result: Hours | null = null
  for (const rule of text.split(';')) {
    const m = rule.trim().match(/^([A-Za-z,\- ]+?)\s+(off|(\d{1,2}:\d{2})-(\d{1,2}:\d{2}))/)
    if (!m || !coversDay(m[1], day)) continue
    if (m[2] === 'off') {
      result = null
      continue
    }
    const open = toMinutes(m[3])
    const close = toMinutes(m[4])
    // "20:00-00:00" and later run past midnight.
    result = { open, close: close <= open ? close + 1440 : close }
  }
  return result
}

const span = (s: RawSchedule) => Date.parse(s.end_date!) - Date.parse(s.start_date!)

// A special schedule covering the date replaces the standard one. When two
// overlap, the shorter (more specific) one wins.
export function scheduleFor(schedules: RawSchedule[], date: string): RawSchedule | undefined {
  const special = schedules
    .filter((s) => s.start_date && s.end_date && s.start_date <= date && date <= s.end_date)
    .sort((a, b) => span(a) - span(b))[0]
  return special ?? schedules.find((s) => s.type === 'standard')
}

export function hoursFor(schedule: RawSchedule | undefined, meal: string, date: string): Hours | null {
  const row = schedule?.meal_periods.find((p) => p.meal_period === meal)
  return row ? parseOpeningHours(row.opening_hours, date) : null
}
