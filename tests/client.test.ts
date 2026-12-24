import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { db } from '../src/db'
import { refreshDishDay, savePasscode } from '../src/lib/dish/client'
import { rawDay } from './fixtures'

const date = '2027-01-20'
const fetchMock = vi.fn()
vi.stubGlobal('fetch', fetchMock)
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const good = () => reply({ ...rawDay(), fetchedAt: Date.now() })

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  fetchMock.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await savePasscode('  secret  ')
})

it('asks for a passcode before contacting the proxy', async () => {
  await savePasscode('')
  expect((await refreshDishDay(date)).problem).toBe('no-passcode')
  expect(fetchMock).not.toHaveBeenCalled()
})

it('saves the menu, shares one request and then uses the saved copy', async () => {
  fetchMock.mockImplementation(async () => good())
  await Promise.all([refreshDishDay(date), refreshDishDay(date)])
  await refreshDishDay(date)
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('Bearer secret')
  expect((await db.dish_days.get(date))!.meals).toHaveLength(3)
})

it('refreshes after 6 hours, or 30 minutes when no menu is posted', async () => {
  fetchMock.mockImplementation(async () => good())
  await refreshDishDay(date)
  const minutesAgo = (n: number) => db.dish_days.update(date, { fetchedAt: Date.now() - n * 60_000 })
  await minutesAgo(359)
  await refreshDishDay(date)
  expect(fetchMock).toHaveBeenCalledTimes(1)
  await minutesAgo(361)
  await refreshDishDay(date)
  expect(fetchMock).toHaveBeenCalledTimes(2)
  const day = (await db.dish_days.get(date))!
  await db.dish_days.put({ ...day, meals: day.meals.map((m) => ({ ...m, items: [] })), fetchedAt: Date.now() - 31 * 60_000 })
  await refreshDishDay(date)
  expect(fetchMock).toHaveBeenCalledTimes(3)
})

it('keeps the old copy when offline and retries straight away', async () => {
  await db.dish_days.put({ date, fetchedAt: 1, meals: [] })
  fetchMock.mockRejectedValueOnce(new TypeError('offline')).mockImplementation(async () => good())
  expect((await refreshDishDay(date)).problem).toBe('offline')
  expect((await db.dish_days.get(date))!.fetchedAt).toBe(1)
  expect((await refreshDishDay(date)).problem).toBeNull()
})

it('pauses after a wrong passcode until a new one is entered', async () => {
  fetchMock.mockImplementationOnce(async () => reply({}, 401)).mockImplementation(async () => good())
  expect((await refreshDishDay(date)).problem).toBe('wrong-passcode')
  expect((await refreshDishDay(date)).problem).toBe('wrong-passcode')
  expect(fetchMock).toHaveBeenCalledTimes(1)
  await savePasscode('new')
  expect((await refreshDishDay(date)).problem).toBeNull()
})

it('uses a corrected passcode even while the old request is running', async () => {
  let finishOld!: (r: Response) => void
  fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => (finishOld = r))).mockImplementation(async () => good())
  const old = refreshDishDay(date)
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  await savePasscode('right')
  expect((await refreshDishDay(date)).problem).toBeNull()
  finishOld(reply({}, 401))
  await old
  await db.dish_days.clear()
  expect((await refreshDishDay(date)).problem).toBeNull()
})

it('tells our own setup problems apart from the dining site', async () => {
  for (const [status, problem] of [[500, 'setup'], [503, 'setup'], [502, 'server']] as const) {
    fetchMock.mockImplementation(async () => reply({}, status))
    await savePasscode('x')
    expect((await refreshDishDay(date)).problem).toBe(problem)
  }
})

it('never saves an unknown format or another day', async () => {
  fetchMock.mockImplementation(async () => reply({ hello: 1 }))
  expect((await refreshDishDay(date)).problem).toBe('format')
  await savePasscode('again')
  fetchMock.mockImplementation(async () => reply(rawDay('2027-01-19')))
  expect((await refreshDishDay(date)).problem).toBe('format')
  expect(await db.dish_days.count()).toBe(0)
})
