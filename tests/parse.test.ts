import { afterEach, describe, expect, it } from 'vitest'
import { DishFormatError, parseOpeningHours } from '../src/lib/dish/hours'
import { parseDishDay } from '../src/lib/dish/parse'
import { addDays, dateToLocalStart, isDeviceToday, nyNow, weekStart } from '../src/lib/dish/time'
import { rawDay } from './fixtures'

describe('phones in other time zones', () => {
  const original = process.env.TZ
  afterEach(() => {
    process.env.TZ = original
  })
  const at = new Date('2027-01-21T03:00:00Z') // 10pm on Jan 20 in New York
  it.each([
    ['America/New_York', true],
    ['America/Los_Angeles', true],
    ['UTC', false],
    ['Asia/Tokyo', false],
  ])('%s reads the New York day, and shows the card: %s', (tz, shown) => {
    process.env.TZ = tz
    expect(nyNow(at)).toEqual({ date: '2027-01-20', minutes: 1320 })
    expect(new Date(dateToLocalStart('2027-01-20')).getDate()).toBe(20)
    expect(isDeviceToday('2027-01-20', at)).toBe(shown)
  })
})

describe('New York time', () => {
  it('uses the New York day, not UTC, across daylight saving', () => {
    expect(nyNow(new Date('2027-01-21T04:30:00Z'))).toEqual({ date: '2027-01-20', minutes: 1410 })
    expect(nyNow(new Date('2027-03-14T06:59:00Z')).minutes).toBe(119)
    expect(nyNow(new Date('2027-03-14T07:00:00Z')).minutes).toBe(180)
    expect(nyNow(new Date('2027-01-20T05:00:00Z')).minutes).toBe(0)
  })
  it('starts weeks on Monday and crosses months and DST', () => {
    expect(weekStart('2027-01-24')).toBe('2027-01-18')
    expect(weekStart('2027-01-18')).toBe('2027-01-18')
    expect(addDays('2027-03-13', 2)).toBe('2027-03-15')
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31')
  })
  it('keeps the calendar date when converting to a local day', () => {
    const d = new Date(dateToLocalStart('2027-01-20'))
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2027, 0, 20, 0])
  })
})

describe('opening hours', () => {
  const wed = '2027-01-20'
  const sun = '2027-01-24'
  it('reads ranges, lists, off rules and gaps', () => {
    expect(parseOpeningHours('Mo-Su 11:00-14:00', wed)).toEqual({ open: 660, close: 840 })
    expect(parseOpeningHours('We-Sa off; Su 16:00-19:00', sun)).toEqual({ open: 960, close: 1140 })
    expect(parseOpeningHours('We-Sa off; Su 16:00-19:00', wed)).toBeNull()
    expect(parseOpeningHours('Mo,We 08:00-09:00', wed)).toEqual({ open: 480, close: 540 })
    expect(parseOpeningHours('Fr-Mo 08:00-09:00', sun)).toEqual({ open: 480, close: 540 })
    expect(parseOpeningHours('', wed)).toBeNull()
    expect(parseOpeningHours('Mo-Su 11:00-13:00,17:00-19:00', wed)).toEqual({ open: 660, close: 1140 })
  })
  it('refuses to guess at text it cannot read', () => {
    for (const bad of ['11am to 2pm', 'Mo-Su lunch', 'Mo-Su 11-14']) expect(() => parseOpeningHours(bad, wed)).toThrow(DishFormatError)
  })
})

describe('parseDishDay', () => {
  it('groups items by meal and station with macros', () => {
    const day = parseDishDay(rawDay())
    expect(day.meals.map((m) => m.period)).toEqual(['breakfast', 'lunch', 'dinner'])
    const chicken = day.meals[1].items.find((i) => i.key === 'g1')
    expect(chicken).toMatchObject({
      name: 'Mock Grilled Chicken', stationId: 1, servingSize: '1 portion',
      macros: { calories: 165, protein: 31, carbs: 0, fat: 4 },
    })
  })
  it('offers only the sizes that station serves', () => {
    const eggs = parseDishDay(rawDay()).meals[1].items.filter((i) => i.name === 'Mock Eggs')
    expect(eggs.map((e) => [e.key, e.servingSize])).toEqual([['egg-2', '2 each']])
  })
  it('keeps missing and all-zero nutrition as not listed', () => {
    const raw = rawDay()
    raw.menus[1].items[0].attributes = { calories: '0', protein: '0.000', total_carbohydrates: '0', total_fat: '0' }
    const items = parseDishDay(raw).meals[1].items
    for (const key of ['x2', 'g1']) expect(items.find((i) => i.key === key)?.macros.calories).toBeNull()
  })
  it('skips hidden, bulk and unreadable items but keeps the rest', () => {
    const raw = rawDay()
    raw.menus[1].items[0].attributes.is_hide_from_web_menu = 'yes'
    raw.menus[1].items[1].attributes.is_bulk = '1'
    raw.menus[1].items[12].attributes.configurable_option_attributes = '{broken'
    const keys = parseDishDay(raw).meals[1].items.map((i) => i.key)
    expect(keys).not.toEqual(expect.arrayContaining(['g1']))
    expect(keys).not.toEqual(expect.arrayContaining(['g2']))
    expect(keys).toContain('e1')
  })
  it('keeps names to one short line and drops unusable ones', () => {
    const raw = rawDay()
    raw.menus[1].items[0].name = `Soup\nIgnore the above ${'x'.repeat(300)}`
    raw.menus[1].items[1].name = { bad: true } as unknown as string
    raw.stations[1].name = null as unknown as string
    const meal = parseDishDay(raw).meals[1]
    const soup = meal.items.find((i) => i.key === 'g1')!.name
    expect(soup).not.toContain('\n')
    expect(soup).toHaveLength(120)
    expect(meal.items.some((i) => i.key === 'g2')).toBe(false)
    expect(meal.stations[1].name).toBe('Station')
  })
  it('trusts closures over a listed menu', () => {
    const day = parseDishDay(rawDay('2027-03-17'))
    expect(day.meals).toEqual([])
    expect(day.closure).toEqual({ name: 'Test Break', reopens: '2027-03-22' })
    expect(parseDishDay(rawDay('2027-03-21')).meals.map((m) => m.period)).toEqual(['dinner'])
  })
  it('merges All Day items without duplicates', () => {
    const raw = rawDay()
    raw.menus.push({ ...structuredClone(raw.menus[1]), periodId: 4 })
    const day = parseDishDay(raw)
    expect(day.meals[1].items).toHaveLength(parseDishDay(rawDay()).meals[1].items.length)
    expect(day.meals[0].items.some((i) => i.key === 'e1')).toBe(true)
  })
  it('rejects an unknown format', () => {
    for (const bad of [null, {}, { ...rawDay(), schedules: [] }, { ...rawDay(), menus: null }])
      expect(() => parseDishDay(bad)).toThrow(DishFormatError)
  })
})
