// The dining hall runs on New York time wherever the phone happens to be, so
// "today" comes from Intl rather than the device clock's timezone.

export interface NyNow {
  date: string // YYYY-MM-DD
  minutes: number // after midnight
}

const FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

export function nyNow(at: Date = new Date()): NyNow {
  const p = Object.fromEntries(FORMAT.formatToParts(at).map((x) => [x.type, x.value]))
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
  }
}

// Calendar arithmetic in UTC, which has no daylight-saving gaps.
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

// 0 = Monday ... 6 = Sunday
export function weekdayIndex(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7
}

export function weekStart(date: string): string {
  return addDays(date, -weekdayIndex(date))
}

// meal_entries.date is device-local midnight everywhere else in the app.
export function dateToLocalStart(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).getTime()
}

// Away from New York the phone's day can differ from the hall's. Then the card
// hides, rather than logging food to a day the user is not looking at.
export function isDeviceToday(date: string, at: Date = new Date()): boolean {
  const local = new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()
  return dateToLocalStart(date) === local
}

export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24
  const m = minutes % 60
  const suffix = h < 12 ? 'am' : 'pm'
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${suffix}`
}
