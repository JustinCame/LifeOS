import { db } from '../../db'
import type { DishPeriod, Macros, MealEntry } from '../../db/types'
import { firePassiveMacroTrigger, scaleMacros, type MealType } from '../macros'
import type { PlanLine } from './planner'
import { releaseSwipeIfUnused, spendSwipe } from './swipes'
import { dateToLocalStart } from './time'

export const PERIOD_TO_MEAL: Record<DishPeriod, MealType> = {
  breakfast: 'breakfast',
  brunch: 'lunch',
  lunch: 'lunch',
  dinner: 'dinner',
}

export interface DishLogLine {
  key: string
  name: string
  servings: number
  macros: Macros // one listed serving
  est?: boolean
}

export interface LogRequest {
  logId: string // one per tap; repeating it does nothing
  date: string
  dish?: { period: DishPeriod; lines: DishLogLine[] }
  own?: PlanLine[]
}

// Writes everything from one tap, plus the swipe, or nothing at all.
export async function logDish({ logId, date, dish, own = [] }: LogRequest): Promise<void> {
  const day = dateToLocalStart(date)
  const createdAt = Date.now()
  const rows: MealEntry[] = [
    ...(dish?.lines ?? []).map((l) => ({
      date: day,
      type: PERIOD_TO_MEAL[dish!.period],
      foodName: l.name,
      servings: l.servings,
      macros: scaleMacros(l.macros, l.servings),
      createdAt,
      logId,
      dish: { date, period: dish!.period, itemKey: l.key, ...(l.est ? { est: true } : {}) },
    })),
    ...own.map((l) => ({
      date: day,
      type: 'snack' as const,
      ...(l.foodId !== undefined ? { foodId: l.foodId } : {}),
      ...(l.recipeId !== undefined ? { recipeId: l.recipeId } : {}),
      foodName: l.name,
      servings: l.servings,
      macros: scaleMacros(l.macros, l.servings),
      createdAt,
      logId,
    })),
  ]
  if (rows.length === 0) return
  if (rows.some((r) => !(r.servings > 0))) throw new Error('servings must be > 0')

  const wrote = await db.transaction(
    'rw',
    [db.meal_entries, db.swipe_uses, db.foods, db.recipes],
    async () => {
      const today = await db.meal_entries.where('date').equals(day).toArray()
      if (today.some((e) => e.logId === logId)) return false
      await db.meal_entries.bulkAdd(rows)
      if (dish?.lines.length) await spendSwipe(date, dish.period)
      for (const l of own) {
        const used = { lastUsedAt: createdAt }
        if (l.foodId !== undefined) {
          const f = await db.foods.get(l.foodId)
          if (f) await db.foods.update(l.foodId, { ...used, useCount: (f.useCount ?? 0) + 1 })
        } else if (l.recipeId !== undefined) {
          const r = await db.recipes.get(l.recipeId)
          if (r) await db.recipes.update(l.recipeId, { ...used, useCount: (r.useCount ?? 0) + 1 })
        }
      }
      return true
    },
  )
  if (wrote) firePassiveMacroTrigger()
}

export async function undoDishLog(logId: string, date: string): Promise<void> {
  const day = dateToLocalStart(date)
  await db.transaction('rw', db.meal_entries, db.swipe_uses, async () => {
    const rows = (await db.meal_entries.where('date').equals(day).toArray()).filter(
      (e) => e.logId === logId,
    )
    await db.meal_entries.bulkDelete(rows.map((r) => r.id!))
    const dish = rows.find((r) => r.dish)?.dish
    if (dish) await releaseSwipeIfUnused(day, dish)
  })
}
