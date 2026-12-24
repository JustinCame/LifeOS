import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { db, getSetting, setSetting } from '../../db'
import type { DishChoices, DishItem, DishPeriod } from '../../db/types'
import { getMacroGoal, MACRO_GOALS, setMacroGoal } from '../macros'
import { refreshDishDay, savePasscode, type DishProblem } from './client'
import { logDish, undoDishLog, type LogRequest } from './log'
import { lastClose, ownLines, planDay } from './planner'
import { correctSwipes, SWIPES_PER_WEEK, swipesUsed } from './swipes'
import { dateToLocalStart, isDeviceToday, nyNow } from './time'

const GOALS_DISMISSED = 'dish_goals_dismissed'
const UNDO_MS = 30_000
const TARGET = { calories: MACRO_GOALS.calories.default, protein: MACRO_GOALS.protein.default }

export function useDish() {
  const [now, setNow] = useState(() => nyNow())
  const [problem, setProblem] = useState<DishProblem | null>(null)
  const [loading, setLoading] = useState(true)
  const [lastLog, setLastLog] = useState<{ id: string; date: string } | null>(null)
  const { date, minutes } = now

  const refresh = useCallback(async () => {
    const result = await refreshDishDay(date).catch((err: unknown) => {
      console.warn('[dish] refresh failed:', err)
      return { problem: 'unknown' as const }
    })
    setProblem(result.problem)
    setLoading(false)
  }, [date])

  useEffect(() => {
    // refresh() only sets state after awaiting, never during the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh()
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      setNow(nyNow())
      void refresh()
    }
    const timer = window.setInterval(() => setNow(nyNow()), 60_000)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
    }
  }, [refresh])

  useEffect(() => {
    if (!lastLog) return
    const timer = window.setTimeout(() => setLastLog(null), UNDO_MS)
    return () => window.clearTimeout(timer)
  }, [lastLog])

  const data = useLiveQuery(async () => {
    const [day, choices, entries, used, foods, recipes, calories, protein, savedCal, savedProtein, dismissed] =
      await Promise.all([
        db.dish_days.get(date),
        db.dish_plans.get(date),
        db.meal_entries.where('date').equals(dateToLocalStart(date)).toArray(),
        swipesUsed(date),
        db.foods.toArray(),
        db.recipes.toArray(),
        getMacroGoal('calories'),
        getMacroGoal('protein'),
        getSetting<number>(MACRO_GOALS.calories.settingKey),
        getSetting<number>(MACRO_GOALS.protein.settingKey),
        getSetting<boolean>(GOALS_DISMISSED),
      ])
    const differs =
      (savedCal !== undefined && savedCal !== TARGET.calories) ||
      (savedProtein !== undefined && savedProtein !== TARGET.protein)
    return {
      day, choices, entries, used,
      own: ownLines(foods, recipes),
      goals: { calories, protein },
      offerGoals: differs && !dismissed,
    }
  }, [date])

  const closed = lastClose(data?.day, minutes)
  const result = useMemo(
    () =>
      data?.day
        ? planDay({
            day: data.day,
            minutes: closed,
            goals: data.goals,
            entries: data.entries,
            swipesUsed: data.used,
            choices: data.choices,
            own: data.own,
          })
        : null,
    [data, closed],
  )

  const toggle = async (list: 'hiddenItems' | 'hiddenStations', value: string) => {
    await db.transaction('rw', db.dish_plans, async () => {
      const row: DishChoices = (await db.dish_plans.get(date)) ?? { date, hiddenItems: [], hiddenStations: [] }
      const next = row[list].includes(value) ? row[list].filter((v) => v !== value) : [...row[list], value]
      await db.dish_plans.put({ ...row, [list]: next })
    })
  }

  return {
    date,
    minutes,
    sameDay: isDeviceToday(date),
    loading: loading || !data,
    problem,
    day: data?.day,
    choices: data?.choices,
    result,
    goals: data?.goals ?? TARGET,
    swipesLeft: Math.max(0, SWIPES_PER_WEEK - (data?.used ?? 0)),
    offerGoals: data?.offerGoals ?? false,
    target: TARGET,
    // Gone once its rows have been deleted by hand or the day has changed.
    canUndo: lastLog?.date === date && !!data?.entries.some((e) => e.logId === lastLog.id),
    log: async (request: Omit<LogRequest, 'date'>) => {
      await logDish({ ...request, date })
      setLastLog({ id: request.logId, date })
    },
    undo: async () => {
      if (!lastLog) return
      await undoDishLog(lastLog.id, lastLog.date)
      setLastLog(null)
    },
    toggleItem: (period: DishPeriod, item: Pick<DishItem, 'key'>) => toggle('hiddenItems', `${period}:${item.key}`),
    toggleStation: (period: DishPeriod, id: number) => toggle('hiddenStations', `${period}:${id}`),
    correctSwipes: (change: 1 | -1) => correctSwipes(date, change),
    setPasscode: async (value: string) => {
      await savePasscode(value)
      setLoading(true)
      await refresh()
    },
    acceptGoals: async () => {
      await setMacroGoal('calories', TARGET.calories)
      await setMacroGoal('protein', TARGET.protein)
    },
    dismissGoals: () => setSetting(GOALS_DISMISSED, true),
  }
}

export type Dish = ReturnType<typeof useDish>
