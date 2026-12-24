// Deterministic meal planning. No model calls: the same menu, log and goals
// always give the same plans, and every number traces to a listed value.
import type {
  DishChoices, DishDay, DishItem, DishMeal, DishPeriod, Food, Macros, MealEntry, Recipe,
} from '../../db/types'
import { perServingRecipeMacros, scaleMacros, ZERO_MACROS } from '../macros'
import { SWIPES_PER_WEEK } from './swipes'

const PAD_CALORIES = 1.1
const PAD_PROTEIN = 0.9
const DISH_SHARE = 0.55
const DISH_LIMITS = { items: 5, stations: 3 }
const OWN_LIMITS = { items: 4, stations: Infinity }
const MAX_MAIN = 3
const MAX_SIDE = 2
const PROTEIN_HIT = 0.95
export const CALORIE_HIT = 0.1
const BEAM = 40
const OWN_POOL = 60
const NEGLIGIBLE = { calories: 100, protein: 5 }

export interface Target {
  calories: number
  protein: number
}

export interface PlanLine {
  key: string
  name: string
  servingSize: string
  servings: number
  macros: Macros // one listed serving
  stationId?: number
  foodId?: number
  recipeId?: number
}

export interface MealPlan {
  period: DishPeriod
  lines: PlanLine[]
  listed: Macros
  counted: Target // after padding
  target: Target
  hits: boolean
}

export interface DayPlan {
  label: 'A' | 'B' | 'C'
  dish: MealPlan | null
  own: PlanLine[]
  total: Target // logged + planned, after padding
  left: Target // still unfilled, never negative
  hits: boolean
}

export interface PlanInput {
  day: DishDay
  minutes: number // New York minutes after midnight
  goals: Target
  entries: MealEntry[] // everything logged today
  swipesUsed: number
  choices?: DishChoices
  own: PlanLine[] // the user's saved foods, most used first
}

export type PlanNote = 'closed' | 'over' | 'no-menu' | 'no-swipes' | 'dish-done' | 'full' | null

export interface PlanResult {
  plans: DayPlan[]
  note: PlanNote // why there is no dining hall meal in the plans
}

const round = (t: Target): Target => ({
  calories: Math.round(t.calories),
  protein: Math.round(t.protein),
})
const minus = (a: Target, b: Target): Target => ({
  calories: a.calories - b.calories,
  protein: a.protein - b.protein,
})
const plus = (a: Target, b: Target): Target => ({
  calories: a.calories + b.calories,
  protein: a.protein + b.protein,
})

export const padded = (m: Target): Target => ({
  calories: m.calories * PAD_CALORIES,
  protein: m.protein * PAD_PROTEIN,
})

export function hits(total: Target, target: Target): boolean {
  return (
    total.protein >= target.protein * PROTEIN_HIT &&
    Math.abs(total.calories - target.calories) <= target.calories * CALORIE_HIT
  )
}

export function hasMacros(item: DishItem): item is DishItem & { macros: Macros } {
  return Object.values(item.macros).every((v) => v !== null)
}

export const isMainProtein = (m: Target): boolean =>
  m.protein >= 10 && m.protein * 4 >= m.calories * 0.25

/* ---------- search ---------- */

interface Candidate {
  line: PlanLine
  each: Target
  max: number
}
interface State {
  picks: { c: Candidate; servings: number }[]
  sum: Target
  score: number
}

function score(sum: Target, target: Target, items: number, thirds: number): number {
  const cal = (sum.calories - target.calories) / Math.max(1, target.calories)
  const short = Math.max(0, target.protein - sum.protein) / Math.max(1, target.protein)
  return (cal > 0 ? cal * 1.5 : -cal) + short * 2 + items * 0.02 + thirds * 0.015
}

const signature = (s: State) =>
  s.picks.map((p) => `${p.c.line.key}x${p.servings}`).sort().join('|')

function search(
  pool: Candidate[],
  target: Target,
  limits: { items: number; stations: number },
): State {
  let best: State = { picks: [], sum: { calories: 0, protein: 0 }, score: score({ calories: 0, protein: 0 }, target, 0, 0) }
  let frontier = [best]
  for (let depth = 0; depth < limits.items; depth++) {
    const next: State[] = []
    for (const state of frontier) {
      const stations = new Set(state.picks.map((p) => p.c.line.stationId))
      const names = new Set(state.picks.map((p) => p.c.line.name))
      const thirds = state.picks.filter((p) => p.servings > 2).length
      for (const c of pool) {
        if (names.has(c.line.name)) continue
        if (!stations.has(c.line.stationId) && stations.size >= limits.stations) continue
        for (let servings = 1; servings <= c.max; servings++) {
          const sum = {
            calories: state.sum.calories + c.each.calories * servings,
            protein: state.sum.protein + c.each.protein * servings,
          }
          next.push({
            picks: [...state.picks, { c, servings }],
            sum,
            score: score(sum, target, depth + 1, thirds + (servings > 2 ? 1 : 0)),
          })
        }
      }
    }
    next.sort((a, b) => a.score - b.score)
    // The same combination is reached in several orders; keep one of each.
    const seen = new Set<string>()
    frontier = []
    for (const s of next) {
      const sig = signature(s)
      if (seen.has(sig)) continue
      seen.add(sig)
      frontier.push(s)
      if (frontier.length === BEAM) break
    }
    if (frontier.length === 0) break
    if (frontier[0].score < best.score - 1e-9) best = frontier[0]
  }
  return best
}

const toLines = (s: State): PlanLine[] =>
  s.picks.map((p) => ({ ...p.c.line, servings: p.servings }))

export function sumLines(lines: PlanLine[]): Macros {
  return lines.reduce((acc, l) => {
    const m = scaleMacros(l.macros, l.servings)
    return {
      calories: acc.calories + m.calories,
      protein: acc.protein + m.protein,
      carbs: acc.carbs + m.carbs,
      fat: acc.fat + m.fat,
    }
  }, { ...ZERO_MACROS })
}

/* ---------- inputs ---------- */

export function isHidden(
  choices: DishChoices | undefined,
  period: DishPeriod,
  item: Pick<DishItem, 'key' | 'stationId'>,
): boolean {
  return (
    !!choices &&
    (choices.hiddenItems.includes(`${period}:${item.key}`) ||
      choices.hiddenStations.includes(`${period}:${item.stationId}`))
  )
}

function dishPool(meal: DishMeal, choices: DishChoices | undefined): Candidate[] {
  return meal.items
    .filter((i) => !isHidden(choices, meal.period, i))
    .filter(hasMacros)
    .filter((i) => i.macros.calories > 0)
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.stationId - b.stationId))
    .map((i) => ({
      line: {
        key: i.key,
        name: i.name,
        servingSize: i.servingSize,
        servings: 1,
        macros: i.macros,
        stationId: i.stationId,
      },
      each: padded(i.macros),
      max: isMainProtein(i.macros) ? MAX_MAIN : MAX_SIDE,
    }))
}

export function ownLines(foods: Food[], recipes: Recipe[]): PlanLine[] {
  const rows = [
    ...foods.map((f) => ({
      use: f.useCount ?? 0,
      line: {
        key: `food-${f.id}`, name: f.name, servingSize: f.servingSize, servings: 1,
        macros: f.macros, foodId: f.id,
      } as PlanLine,
    })),
    ...recipes.map((r) => ({
      use: r.useCount ?? 0,
      line: {
        key: `recipe-${r.id}`, name: r.name, servingSize: '1 serving', servings: 1,
        macros: perServingRecipeMacros(r), recipeId: r.id,
      } as PlanLine,
    })),
  ]
  return rows
    .filter((r) => r.line.macros.calories > 0)
    .sort((a, b) => b.use - a.use || (a.line.key < b.line.key ? -1 : 1))
    .slice(0, OWN_POOL)
    .map((r) => r.line)
}

export function countLogged(entries: MealEntry[]): Target {
  return entries.reduce<Target>(
    (acc, e) => plus(acc, e.dish ? padded(e.macros) : e.macros),
    { calories: 0, protein: 0 },
  )
}

// The latest meal close that has already passed, or 0. The planner only cares
// which meals have ended, so this is all the clock it needs.
export function lastClose(day: DishDay | undefined, minutes: number): number {
  return Math.max(0, ...(day?.meals ?? []).map((m) => m.close).filter((c) => c <= minutes))
}

export interface PlanMessage {
  kind: 'miss' | 'left' // a warning, or just what is still to eat
  text: string
}

// A good Dish meal with the rest of the day still open is not a miss.
export function planMessage(plan: DayPlan, goals: Target): PlanMessage | null {
  if (plan.hits) return null
  const over = plan.total.calories - goals.calories
  const parts = []
  if (plan.left.protein > 0) parts.push(`${plan.left.protein}g protein`)
  if (plan.left.calories > 0) parts.push(`${plan.left.calories} kcal`)
  const gap = parts.join(' and ')
  const tooMuch = over > goals.calories * CALORIE_HIT
  if (tooMuch || (plan.dish && !plan.dish.hits)) {
    const text = [gap && `${gap} short`, over > 0 && `${over} kcal over`].filter(Boolean).join(', ')
    return { kind: 'miss', text: `Closest plan misses today's goal: ${text}.` }
  }
  if (!gap) return null
  const when = plan.dish || plan.own.length > 0 ? 'after this' : 'today'
  const hint = plan.own.length === 0 ? " Save foods to your library and they'll be planned here." : ''
  return { kind: 'left', text: `Still to eat ${when}: ${gap}.${hint}` }
}

/* ---------- plans ---------- */

function buildMeal(
  meal: DishMeal,
  target: Target,
  choices: DishChoices | undefined,
  avoidStations?: Set<number | undefined>,
): (MealPlan & { score: number }) | null {
  const pool = dishPool(meal, choices).filter((c) => !avoidStations?.has(c.line.stationId))
  const best = search(pool, target, DISH_LIMITS)
  if (best.picks.length === 0) return null
  const lines = toLines(best)
  return {
    period: meal.period,
    lines,
    listed: sumLines(lines),
    counted: round(best.sum),
    target: round(target),
    hits: hits(best.sum, target),
    score: best.score,
  }
}

export function planDay(input: PlanInput): PlanResult {
  const { day, minutes, goals, entries, choices } = input
  const logged = countLogged(entries)
  const remaining = minus(goals, logged)
  const ownPool = input.own.map((line) => ({
    line, each: { calories: line.macros.calories, protein: line.macros.protein }, max: MAX_SIDE,
  }))

  const finish = (label: DayPlan['label'], dish: MealPlan | null): DayPlan => {
    const dishCount = dish ? padded(dish.listed) : { calories: 0, protein: 0 }
    const gap = minus(remaining, dishCount)
    const wantsFood = gap.calories >= NEGLIGIBLE.calories
    const fill = wantsFood
      ? search(ownPool, { calories: gap.calories, protein: Math.max(0, gap.protein) }, OWN_LIMITS)
      : null
    const total = plus(plus(logged, dishCount), fill?.sum ?? { calories: 0, protein: 0 })
    const left = minus(goals, total)
    return {
      label,
      dish,
      own: fill ? toLines(fill) : [],
      total: round(total),
      left: round({ calories: Math.max(0, left.calories), protein: Math.max(0, left.protein) }),
      hits: hits(total, goals),
    }
  }
  const ownOnly = (note: PlanNote): PlanResult => {
    const worthIt =
      remaining.calories >= NEGLIGIBLE.calories || remaining.protein >= NEGLIGIBLE.protein
    return { plans: worthIt ? [finish('A', null)] : [], note }
  }

  if (day.meals.length === 0) return ownOnly('closed')

  const eaten = day.meals.filter((m) =>
    entries.some((e) => e.dish?.date === day.date && e.dish.period === m.period),
  )
  const current = eaten.find((m) => minutes < m.close)
  if (eaten.length > 0 && !current) return ownOnly('dish-done')
  if (!current && input.swipesUsed >= SWIPES_PER_WEEK) return ownOnly('no-swipes')

  const open = current ? [current] : day.meals.filter((m) => minutes < m.close)
  if (open.length === 0) return ownOnly('over')

  const already = current
    ? countLogged(entries.filter((e) => e.dish?.period === current.period))
    : { calories: 0, protein: 0 }
  const share = minus({ calories: goals.calories * DISH_SHARE, protein: goals.protein * DISH_SHARE }, already)
  const target = {
    calories: Math.min(share.calories, remaining.calories),
    protein: Math.max(0, Math.min(share.protein, remaining.protein)),
  }
  if (target.calories < NEGLIGIBLE.calories) return ownOnly(current ? 'dish-done' : 'full')

  const options = open
    .map((meal) => ({ meal, plan: buildMeal(meal, target, choices) }))
    .filter((o): o is { meal: DishMeal; plan: MealPlan & { score: number } } => o.plan !== null)
    .sort((a, b) => a.plan.score - b.plan.score || a.meal.open - b.meal.open)
  if (options.length === 0) return ownOnly('no-menu')

  const [first, second] = options
  const plans = [finish('A', first.plan)]
  const otherStations = buildMeal(
    first.meal, target, choices, new Set(first.plan.lines.map((l) => l.stationId)),
  )
  // A backup with little protein is not a real alternative.
  if (otherStations && otherStations.counted.protein >= target.protein / 2)
    plans.push(finish('B', otherStations))
  if (second && second.plan.counted.protein >= target.protein / 2)
    plans.push(finish('C', second.plan))
  return { plans, note: null }
}
