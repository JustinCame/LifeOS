import { db } from '../../db'
import type { DishEntryRef, DishPeriod } from '../../db/types'
import { weekStart } from './time'

export const SWIPES_PER_WEEK = 5

type MealRef = Pick<DishEntryRef, 'date' | 'period'>

export function swipesUsed(date: string): Promise<number> {
  return db.swipe_uses.where('weekStart').equals(weekStart(date)).count()
}

// Call inside a transaction covering swipe_uses.
export async function spendSwipe(date: string, period: DishPeriod): Promise<void> {
  const existing = await db.swipe_uses.where('[date+period]').equals([date, period]).count()
  if (existing > 0) return
  await db.swipe_uses.add({ weekStart: weekStart(date), date, period, createdAt: Date.now() })
}

// Gives the swipe back once no food from that meal is left in the log. Call
// inside a transaction covering meal_entries and swipe_uses.
export async function releaseSwipeIfUnused(entryDate: number, meal: MealRef): Promise<void> {
  const rows = await db.meal_entries.where('date').equals(entryDate).toArray()
  if (rows.some((r) => r.dish?.date === meal.date && r.dish.period === meal.period)) return
  await db.swipe_uses.where('[date+period]').equals([meal.date, meal.period]).delete()
}

// Manual correction for swipes the app did not see, or counted wrongly.
export async function correctSwipes(date: string, change: 1 | -1): Promise<void> {
  const week = weekStart(date)
  if (change === 1) {
    const now = Date.now()
    await db.swipe_uses.add({ weekStart: week, date, period: `manual-${now}`, createdAt: now })
    return
  }
  const rows = await db.swipe_uses.where('weekStart').equals(week).sortBy('createdAt')
  const target = rows.filter((r) => r.period.startsWith('manual-')).at(-1) ?? rows.at(-1)
  if (target) await db.swipe_uses.delete(target.id!)
}
