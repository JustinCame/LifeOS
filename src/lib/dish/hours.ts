import { weekdayIndex } from './time'

export class DishFormatError extends Error {
  constructor() {
    super('The menu came back in a format the app does not recognise.')
    this.name = 'DishFormatError'
  }
}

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

const RULE = /^([A-Za-z,\- ]+?)\s+(off|closed|[\d:,\- ]+)$/
const RANGE = /(\d{1,2}:\d{2})-(\d{1,2}:\d{2})/g

// Reads strings like "Mo-Fr 07:00-10:00; Sa,Su off". Later rules win. A day
// that no rule covers is closed. Text it cannot read is an error, because
// guessing "closed" would hide a real menu.
export function parseOpeningHours(text: string, date: string): Hours | null {
  const day = weekdayIndex(date)
  let result: Hours | null = null
  for (const rule of text.split(';')) {
    if (!rule.trim()) continue
    const m = rule.trim().match(RULE)
    if (!m) throw new DishFormatError()
    const shut = m[2] === 'off' || m[2] === 'closed'
    const ranges = [...m[2].matchAll(RANGE)]
    if (!shut && ranges.length === 0) throw new DishFormatError()
    if (!coversDay(m[1], day)) continue
    if (shut) {
      result = null
      continue
    }
    // A meal served in two sittings counts as open from first to last.
    const open = toMinutes(ranges[0][1])
    const close = toMinutes(ranges.at(-1)![2])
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
