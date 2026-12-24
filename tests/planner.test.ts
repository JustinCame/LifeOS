import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import type { DishItem, MealEntry } from '../src/db/types'
import { parseDishDay } from '../src/lib/dish/parse'
import { lastClose, padded, planDay, planMessage, sumLines, type PlanInput, type PlanLine } from '../src/lib/dish/planner'
import { rawDay } from './fixtures'

const goals = { calories: 2100, protein: 180 }
const own: PlanLine[] = [
  { key: 'food-1', name: 'Shake', servingSize: '1 scoop', servings: 1, foodId: 1, macros: { calories: 160, protein: 30, carbs: 5, fat: 2 } },
  { key: 'food-2', name: 'Oats', servingSize: '1 cup', servings: 1, foodId: 2, macros: { calories: 300, protein: 10, carbs: 54, fat: 5 } },
  { key: 'food-3', name: 'Yogurt', servingSize: '1 cup', servings: 1, foodId: 3, macros: { calories: 150, protein: 20, carbs: 12, fat: 2 } },
]
const input = (over: Partial<PlanInput> = {}): PlanInput => ({
  day: parseDishDay(rawDay()), minutes: 600, goals, entries: [], swipesUsed: 0, own, ...over,
})
const entry = (over: Partial<MealEntry>): MealEntry => ({
  date: 0, type: 'lunch', foodName: 'x', servings: 1, createdAt: 0,
  macros: { calories: 0, protein: 0, carbs: 0, fat: 0 }, ...over,
})
const atLunch = (calories: number, protein: number) => entry({
  macros: { calories, protein, carbs: 0, fat: 0 },
  dish: { date: '2027-01-20', period: 'lunch', itemKey: 'g1' },
})

describe('planDay', () => {
  it('hits the padded Dish target and the day', () => {
    const [a] = planDay(input()).plans
    expect(a.dish!.target).toEqual({ calories: 1155, protein: 99 })
    expect(a.dish!.hits).toBe(true)
    expect(a.dish!.counted.protein).toBeGreaterThanOrEqual(94)
    const listed = sumLines(a.dish!.lines)
    expect(a.dish!.counted.calories).toBe(Math.round(listed.calories * 1.1))
    expect(a.dish!.counted.protein).toBe(Math.round(listed.protein * 0.9))
    expect(a.hits).toBe(true)
    expect(a.own.length).toBeGreaterThan(0)
  })

  it('respects portion, item and station limits in every plan', () => {
    for (const minutes of [600, 700, 1000]) {
      for (const p of planDay(input({ minutes })).plans) {
        const lines = p.dish!.lines
        expect(lines.length).toBeLessThanOrEqual(5)
        expect(new Set(lines.map((l) => l.stationId)).size).toBeLessThanOrEqual(3)
        expect(new Set(lines.map((l) => l.name)).size).toBe(lines.length)
        for (const l of lines) {
          const main = l.macros.protein >= 10 && l.macros.protein * 4 >= l.macros.calories * 0.25
          expect(l.servings).toBeLessThanOrEqual(main ? 3 : 2)
        }
      }
    }
  })

  it('gives backups from other stations and another meal', () => {
    const { plans } = planDay(input())
    const by = Object.fromEntries(plans.map((p) => [p.label, p.dish!]))
    const stations = (l: string) => new Set(by[l].lines.map((x) => x.stationId))
    expect(by.B.period).toBe(by.A.period)
    expect([...stations('B')].some((s) => stations('A').has(s))).toBe(false)
    expect(by.C.period).not.toBe(by.A.period)
  })

  it('never plans food without nutrition', () => {
    for (const p of planDay(input()).plans)
      expect(p.dish!.lines.some((l) => l.key === 'x2')).toBe(false)
  })

  it('plans only meals that have not closed', () => {
    const { plans } = planDay(input({ minutes: 900 }))
    expect(plans.every((p) => p.dish!.period === 'dinner')).toBe(true)
    expect(planDay(input({ minutes: 1300 })).note).toBe('over')
  })

  it('re-plans around "Not there" items and stations', () => {
    const before = planDay(input({ minutes: 900 })).plans[0].dish!.lines
    const choices = {
      date: '2027-01-20',
      hiddenItems: [`dinner:${before[0].key}`],
      hiddenStations: ['dinner:4'],
    }
    const after = planDay(input({ minutes: 900, choices })).plans[0].dish!.lines
    expect(after.some((l) => l.key === before[0].key || l.stationId === 4)).toBe(false)
  })

  it('shrinks what is left after logging other food', () => {
    const logged = entry({ macros: { calories: 1300, protein: 80, carbs: 0, fat: 0 } })
    const [a] = planDay(input({ entries: [logged] })).plans
    expect(a.dish!.target).toEqual({ calories: 800, protein: 99 })
  })

  it('finishes a started meal without needing another swipe, then stops', () => {
    const started = planDay(input({ minutes: 700, swipesUsed: 5, entries: [atLunch(300, 40)] }))
    expect(started.note).toBeNull()
    expect(started.plans.every((p) => p.dish!.period === 'lunch')).toBe(true)
    expect(started.plans[0].dish!.target).toEqual({ calories: 825, protein: 63 })
    const later = planDay(input({ minutes: 900, swipesUsed: 1, entries: [atLunch(300, 40)] }))
    expect(later.note).toBe('dish-done')
    expect(later.plans[0].dish).toBeNull()
  })

  it('still plans saved food with no swipes or a closed hall', () => {
    const noSwipes = planDay(input({ swipesUsed: 5 }))
    expect(noSwipes.note).toBe('no-swipes')
    expect(noSwipes.plans[0].own.length).toBeGreaterThan(0)
    expect(planDay(input({ day: parseDishDay(rawDay('2027-03-17')) })).note).toBe('closed')
  })

  it('says so when the day cannot be hit, and never invents food', () => {
    const raw = rawDay()
    for (const m of raw.menus) m.stations = m.stations.filter((s) => s.id === 6)
    const [a] = planDay(input({ day: parseDishDay(raw), own: [] })).plans
    expect(a.hits).toBe(false)
    expect(a.own).toEqual([])
    expect(a.left.protein).toBeGreaterThan(100)
    expect(a.total.protein + a.left.protein).toBe(180)
  })

  it('returns nothing once the day is full, and handles an empty menu', () => {
    const full = entry({ macros: { calories: 2150, protein: 185, carbs: 0, fat: 0 } })
    expect(planDay(input({ entries: [full] })).plans).toEqual([])
    const raw = rawDay()
    raw.menus = []
    expect(planDay(input({ day: parseDishDay(raw) })).note).toBe('no-menu')
  })

  it('pads only dining hall food', () => {
    expect(padded({ calories: 100, protein: 10 }).calories).toBeCloseTo(110)
    expect(padded({ calories: 100, protein: 10 }).protein).toBeCloseTo(9)
    const [a] = planDay(input({ minutes: 1300, own: [], entries: [entry({ macros: { calories: 100, protein: 10, carbs: 0, fat: 0 } })] })).plans
    expect(a.total).toEqual({ calories: 100, protein: 10 })
  })

  it('limits saved foods to 2 servings of 4 items', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ ...own[0], key: `f${i}`, name: `F${i}`, foodId: i, macros: { calories: 60, protein: 6, carbs: 3, fat: 2 } }))
    const [a] = planDay(input({ minutes: 1300, own: many })).plans
    expect(a.own).toHaveLength(4)
    expect(a.own.every((l) => l.servings <= 2)).toBe(true)
  })

  it('does not claim a Dish meal was logged when other food filled the day', () => {
    const other = entry({ macros: { calories: 2050, protein: 100, carbs: 0, fat: 0 } })
    expect(planDay(input({ entries: [other] })).note).toBe('full')
  })

  it('warns only when the Dish meal misses or the day runs over', () => {
    const [good] = planDay(input({ own: [] })).plans
    expect(planMessage(good, goals)).toMatchObject({ kind: 'left', text: expect.stringContaining('Still to eat after this') })
    expect(planMessage(planDay(input()).plans[0], goals)).toBeNull()
    expect(planMessage({ ...good, dish: { ...good.dish!, hits: false } }, goals)!.kind).toBe('miss')
    const over = { ...good, total: { calories: 2500, protein: 190 }, left: { calories: 0, protein: 0 } }
    expect(planMessage(over, goals)).toEqual({ kind: 'miss', text: "Closest plan misses today's goal: 400 kcal over." })
  })

  it('changes its clock only when a meal closes', () => {
    const { day } = input()
    expect([600, 659, 660, 839, 840, 1300].map((m) => lastClose(day, m))).toEqual([0, 0, 660, 660, 840, 1200])
    expect(lastClose(undefined, 600)).toBe(0)
  })

  it('is repeatable and quick on a big menu', () => {
    const day = parseDishDay(rawDay())
    for (const meal of day.meals) {
      meal.items = Array.from({ length: 150 }, (_, i): DishItem => ({
        key: `k${i}`, name: `Mock ${i}`, stationId: (i % 14) + 1, servingSize: '1',
        macros: { calories: 60 + ((i * 37) % 400), protein: (i * 13) % 35, carbs: 10, fat: 5 },
      }))
    }
    const t = performance.now()
    const first = planDay(input({ day }))
    const ms = performance.now() - t
    console.log(`big menu: ${Math.round(ms)}ms`)
    expect(ms).toBeLessThan(500)
    expect(planDay(input({ day }))).toEqual(first)
  })
})
