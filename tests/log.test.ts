import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { db } from '../src/db'
import { logDish, undoDishLog } from '../src/lib/dish/log'
import { correctSwipes, swipesUsed } from '../src/lib/dish/swipes'
import { runTriggers } from '../src/lib/insights/engine'
import { deleteMealEntry, updateMealEntryServings } from '../src/lib/macros'

vi.mock('../src/lib/insights/engine', () => ({ runTriggers: vi.fn(async () => []) }))

const date = '2027-01-20'
const m = { calories: 100, protein: 10, carbs: 5, fat: 4 }
const lines = [
  { key: 'a', name: 'Mock A', servings: 2, macros: m },
  { key: 'b', name: 'Mock B', servings: 1, macros: m },
]
const lunch = (logId: string, l = lines) => ({ logId, date, dish: { period: 'lunch' as const, lines: l } })

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  vi.mocked(runTriggers).mockClear()
})

it('logs listed macros, one swipe and one insight check per tap', async () => {
  await logDish(lunch('1'))
  const rows = await db.meal_entries.toArray()
  expect(rows.map((r) => [r.foodName, r.type, r.macros.calories])).toEqual([
    ['Mock A', 'lunch', 200], ['Mock B', 'lunch', 100],
  ])
  expect(new Date(rows[0].date).getHours()).toBe(0)
  expect(await swipesUsed(date)).toBe(1)
  expect(runTriggers).toHaveBeenCalledTimes(1)
})

it('ignores a double tap', async () => {
  await Promise.all([logDish(lunch('1')), logDish(lunch('1'))])
  expect(await db.meal_entries.count()).toBe(2)
  expect(runTriggers).toHaveBeenCalledTimes(1)
})

it('uses one swipe per meal, and a second for another meal', async () => {
  await logDish(lunch('1'))
  await logDish(lunch('2', [lines[0]]))
  expect(await swipesUsed(date)).toBe(1)
  await logDish({ logId: '3', date, dish: { period: 'dinner', lines } })
  expect(await swipesUsed(date)).toBe(2)
})

it('undo removes only that tap, and frees the swipe with the last food', async () => {
  await logDish(lunch('1'))
  await logDish(lunch('2', [lines[0]]))
  await undoDishLog('1', date)
  expect([await db.meal_entries.count(), await swipesUsed(date)]).toEqual([1, 1])
  await undoDishLog('2', date)
  expect([await db.meal_entries.count(), await swipesUsed(date)]).toEqual([0, 0])
})

it('deleting the last food in Macros frees the swipe too', async () => {
  await logDish(lunch('1'))
  const [a, b] = await db.meal_entries.toArray()
  await deleteMealEntry(a.id!)
  expect(await swipesUsed(date)).toBe(1)
  await deleteMealEntry(b.id!)
  expect(await swipesUsed(date)).toBe(0)
})

it('keeps servings editable afterwards', async () => {
  await logDish(lunch('1', [lines[0]]))
  const [row] = await db.meal_entries.toArray()
  await updateMealEntryServings(row.id!, 1.5)
  expect((await db.meal_entries.get(row.id!))!.macros.calories).toBe(150)
})

it('logs saved foods without a swipe and updates their use count', async () => {
  const foodId = (await db.foods.add({ name: 'Shake', servingSize: '1', macros: m, createdAt: 1, useCount: 2 })) as number
  await logDish({ logId: '1', date, own: [{ key: 'f', name: 'Shake', servingSize: '1', servings: 1, macros: m, foodId }] })
  expect((await db.meal_entries.toArray())[0]).toMatchObject({ foodId, type: 'snack' })
  expect((await db.foods.get(foodId))!.useCount).toBe(3)
  expect(await swipesUsed(date)).toBe(0)
})

it('writes nothing when any line is invalid', async () => {
  await expect(logDish(lunch('1', [lines[0], { ...lines[1], servings: 0 }]))).rejects.toThrow()
  expect([await db.meal_entries.count(), await swipesUsed(date)]).toEqual([0, 0])
})

it('resets on Monday and accepts manual corrections', async () => {
  await logDish(lunch('1'))
  await correctSwipes(date, 1)
  expect(await swipesUsed('2027-01-24')).toBe(2)
  expect(await swipesUsed('2027-01-25')).toBe(0)
  await correctSwipes(date, -1)
  expect((await db.swipe_uses.toArray())[0].period).toBe('lunch')
})
