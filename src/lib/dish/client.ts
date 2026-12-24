import { db, deleteSetting, getSetting, setSetting } from '../../db'
import type { DishDay } from '../../db/types'
import { DishFormatError, parseDishDay } from './parse'

export const DISH_PASSCODE_SETTING = 'dish_passcode'

const FRESH_MS = 6 * 60 * 60 * 1000
const EMPTY_FRESH_MS = 30 * 60 * 1000
const RETRY_PAUSE_MS = 5 * 60 * 1000

export type DishProblem = 'no-passcode' | 'wrong-passcode' | 'offline' | 'format' | 'server'

export interface DishLoad {
  problem: DishProblem | null
}

let inFlight: { date: string; run: Promise<DishLoad> } | null = null
let paused: { date: string; until: number; problem: DishProblem } | null = null

export async function savePasscode(value: string): Promise<void> {
  paused = null
  const clean = value.trim()
  if (clean) await setSetting(DISH_PASSCODE_SETTING, clean)
  else await deleteSetting(DISH_PASSCODE_SETTING)
}

export function isFresh(day: DishDay, now: number = Date.now()): boolean {
  const empty = day.meals.length > 0 && day.meals.every((m) => m.items.length === 0)
  return now - day.fetchedAt < (empty ? EMPTY_FRESH_MS : FRESH_MS)
}

// Makes sure dish_days holds a fresh menu for `date`. The UI reads the table
// itself, so an old copy stays on screen when this reports a problem.
export function refreshDishDay(date: string): Promise<DishLoad> {
  if (inFlight?.date === date) return inFlight.run
  const run = refresh(date).finally(() => {
    if (inFlight?.run === run) inFlight = null
  })
  inFlight = { date, run }
  return run
}

async function refresh(date: string): Promise<DishLoad> {
  const saved = await db.dish_days.get(date)
  if (saved && isFresh(saved)) return { problem: null }

  const passcode = await getSetting<string>(DISH_PASSCODE_SETTING)
  if (!passcode) return { problem: 'no-passcode' }
  if (paused?.date === date && Date.now() < paused.until) return { problem: paused.problem }

  const fail = (problem: DishProblem, pause = true): DishLoad => {
    if (pause) paused = { date, until: Date.now() + RETRY_PAUSE_MS, problem }
    return { problem }
  }

  let res: Response
  try {
    res = await fetch(`/api/dish?date=${date}`, {
      headers: { authorization: `Bearer ${passcode}` },
    })
  } catch {
    return fail('offline', false) // costs the dining site nothing to retry
  }
  if (res.status === 401) return fail('wrong-passcode')
  if (!res.ok) return fail('server')
  try {
    const day = parseDishDay(await res.json())
    if (day.date !== date) throw new DishFormatError()
    await db.dish_days.put(day)
    paused = null
    return { problem: null }
  } catch (err) {
    console.warn('[dish] could not read the menu:', err)
    return fail('format')
  }
}
