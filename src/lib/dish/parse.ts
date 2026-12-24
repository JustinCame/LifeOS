import type { DishDay, DishItem, DishMacros, DishMeal, DishPeriod } from '../../db/types'
import { DishFormatError, hoursFor, scheduleFor, type RawSchedule } from './hours'
import { addDays } from './time'

// What /api/dish returns: the dining site's own data with unused fields cut.
export interface RawDishDay {
  date: string
  fetchedAt: number
  stations: { id: number; name: string }[]
  schedules: RawSchedule[]
  menus: { periodId: number; stations: RawStation[]; items: RawItem[] }[]
}

interface RawStation {
  id: number
  skus: {
    simple?: string[] | null
    configurable?: { sku: string; variants?: string[] | null }[] | null
  }
}

interface RawItem {
  name: string
  sku: string
  attributes: Record<string, unknown>
  sizes: { id: string; title: string }[]
}

const PERIODS: { id: number; name: string; period: DishPeriod }[] = [
  { id: 10, name: 'Breakfast', period: 'breakfast' },
  { id: 13, name: 'Brunch', period: 'brunch' },
  { id: 25, name: 'Lunch', period: 'lunch' },
  { id: 16, name: 'Dinner', period: 'dinner' },
]
const ALL_DAY = 4

// Values come from someone else's server, so anything implausible for one
// serving counts as not listed rather than reaching the user's totals.
function num(value: unknown, max: number): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  if (String(value).trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null
}

// Names end up on screen, in the log and in what the coaches read, so keep
// them to one short line of plain text.
function text(value: unknown): string | null {
  if (typeof value !== 'string') return null
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim()
  return clean ? clean.slice(0, 120) : null
}

// The site publishes unlisted nutrition as all zeros and hides it. Showing
// that as a real 0 would be inventing data, so it becomes "not listed".
export function readMacros(a: Record<string, unknown>): DishMacros {
  const m: DishMacros = {
    calories: num(a.calories, 5000),
    protein: num(a.protein, 500),
    carbs: num(a.total_carbohydrates, 500),
    fat: num(a.total_fat, 500),
  }
  const listed = Object.values(m).some((v) => v !== null && v > 0)
  return listed ? m : { calories: null, protein: null, carbs: null, fat: null }
}

const isYes = (v: unknown) => v === '1' || v === 1 || v === true || v === 'yes'
const isSkipped = (a: Record<string, unknown>) => isYes(a.is_bulk) || isYes(a.is_hide_from_web_menu)

function servingText(a: Record<string, unknown>): string {
  const parts = [a.serving_size, a.serving_fraction, a.serving_unit]
  return text(parts.filter((p) => typeof p === 'string' && p.trim()).join(' ')) ?? '1 serving'
}

function expandItem(raw: RawItem, stationId: number, variants: string[] | null): DishItem[] {
  const a = raw.attributes
  const name = text(raw.name)
  if (!name || isSkipped(a)) return []
  const json = a.configurable_option_attributes
  if (typeof json !== 'string' || !json) {
    return [
      { key: raw.sku, name, stationId, servingSize: servingText(a), macros: readMacros(a) },
    ]
  }
  const parsed = JSON.parse(json) as Record<string, Record<string, unknown>>
  return Object.entries(parsed)
    .filter(([, v]) => !isSkipped(v) && (!variants || variants.includes(String(v.sku))))
    .map(([optionId, v]) => ({
      key: String(v.sku),
      name,
      stationId,
      servingSize: text(raw.sizes.find((s) => s.id === optionId)?.title) ?? '1 serving',
      macros: readMacros(v),
    }))
}

function parseMenu(menu: RawDishDay['menus'][number]): DishItem[] {
  const bySku = new Map(menu.items.map((i) => [i.sku, i]))
  const out: DishItem[] = []
  for (const station of menu.stations) {
    const refs = [
      ...(station.skus.simple ?? []).map((sku) => ({ sku, variants: null })),
      ...(station.skus.configurable ?? []).map((c) => ({ sku: c.sku, variants: c.variants ?? null })),
    ]
    for (const ref of refs) {
      const raw = bySku.get(ref.sku)
      if (!raw) continue
      try {
        out.push(...expandItem(raw, station.id, ref.variants))
      } catch {
        // One unreadable item should not cost the user the whole menu.
      }
    }
  }
  return out
}

function assertShape(raw: unknown): asserts raw is RawDishDay {
  const r = raw as RawDishDay | null
  const ok =
    !!r &&
    typeof r.date === 'string' &&
    Array.isArray(r.stations) &&
    Array.isArray(r.schedules) &&
    r.schedules.length > 0 &&
    r.schedules.every((s) => Array.isArray(s.meal_periods)) &&
    Array.isArray(r.menus) &&
    r.menus.every((m) => Array.isArray(m.stations) && Array.isArray(m.items))
  if (!ok) throw new DishFormatError()
}

export function parseDishDay(raw: unknown): DishDay {
  assertShape(raw)
  const { date, fetchedAt } = raw
  const schedule = scheduleFor(raw.schedules, date)
  if (!schedule) throw new DishFormatError()
  const itemsFor = (id: number) => raw.menus.filter((m) => m.periodId === id).flatMap(parseMenu)
  const allDay = itemsFor(ALL_DAY)

  const meals: DishMeal[] = []
  for (const p of PERIODS) {
    const hours = hoursFor(schedule, p.name, date)
    if (!hours) continue
    // The same dish can be listed under All Day and under the meal.
    const unique = new Map<string, DishItem>()
    for (const item of [...itemsFor(p.id), ...allDay]) {
      const id = `${item.stationId}:${item.key}`
      if (!unique.has(id)) unique.set(id, item)
    }
    const items = [...unique.values()]
    const used = new Set(items.map((i) => i.stationId))
    meals.push({
      period: p.period,
      ...hours,
      stations: raw.stations.filter((s) => used.has(s.id)).map(({ id, name }) => ({ id, name: text(name) ?? 'Station' })),
      items,
    })
  }

  // Items can be listed while the hall is shut, so hours decide.
  if (meals.length === 0) {
    const special = schedule.type !== 'standard'
    return {
      date,
      fetchedAt,
      meals,
      closure: {
        name: (special && text(schedule.name)) || 'Closed today',
        ...(special && schedule.end_date ? { reopens: addDays(schedule.end_date, 1) } : {}),
      },
    }
  }
  return { date, fetchedAt, meals }
}
