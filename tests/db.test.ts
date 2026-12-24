import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { beforeEach, expect, it } from 'vitest'
import { db, getSetting, setSetting } from '../src/db'
import { exportAll, importAll } from '../src/lib/backup'

const macros = { calories: 100, protein: 10, carbs: 5, fat: 4 }

beforeEach(async () => {
  db.close()
  await Dexie.delete('LifeOS')
})

it('upgrades a version 14 database without losing rows', async () => {
  // Recreate v14 from the real schema, minus the v15 stores.
  await db.open()
  const stores: Record<string, string> = {}
  for (const t of db.tables) {
    if (['dish_days', 'dish_plans', 'swipe_uses'].includes(t.name)) continue
    stores[t.name] = [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(',')
  }
  db.close()
  await Dexie.delete('LifeOS')

  const old = new Dexie('LifeOS')
  old.version(14).stores(stores)
  await old.table('meal_entries').add({
    date: 1, type: 'lunch', foodName: 'Old toast', servings: 1, macros, createdAt: 1,
  })
  await old.table('settings').put({ key: 'goal_calories', value: 1999, updatedAt: 1 })
  old.close()

  await db.open()
  expect(db.verno).toBe(15)
  expect((await db.meal_entries.toArray())[0].foodName).toBe('Old toast')
  expect(await getSetting('goal_calories')).toBe(1999)
  expect(await db.swipe_uses.count()).toBe(0)
})

it('round-trips the new tables and keeps the passcode out of backups', async () => {
  await db.open()
  await setSetting('dish_passcode', 'hunter2')
  await db.dish_days.put({ date: '2027-01-20', fetchedAt: 5, meals: [] })
  await db.dish_plans.put({ date: '2027-01-20', hiddenItems: ['lunch:a'], hiddenStations: [] })
  await db.swipe_uses.add({ weekStart: '2027-01-18', date: '2027-01-20', period: 'lunch', createdAt: 1 })

  const json = JSON.stringify(await exportAll())
  expect(json).not.toContain('hunter2')
  await Promise.all([db.dish_days.clear(), db.dish_plans.clear(), db.swipe_uses.clear()])
  await importAll(json)

  expect(await db.dish_days.count()).toBe(1)
  expect((await db.dish_plans.get('2027-01-20'))?.hiddenItems).toEqual(['lunch:a'])
  expect(await db.swipe_uses.count()).toBe(1)
  expect(await getSetting('dish_passcode')).toBe('hunter2')
})

it('restores a backup made before the dining hall existed', async () => {
  await db.open()
  const backup = await exportAll()
  const data = backup.data as Partial<typeof backup.data>
  delete data.dish_days
  delete data.dish_plans
  delete data.swipe_uses
  data.meal_entries = [{ id: 1, date: 1, type: 'lunch', foodName: 'Soup', servings: 1, macros, createdAt: 1 }]
  await importAll(JSON.stringify(backup))
  expect(await db.meal_entries.count()).toBe(1)
  expect(await db.dish_days.count()).toBe(0)
})
