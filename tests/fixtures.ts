// Invented foods only. Real menu data must not be committed: this repo is
// public and the dining site's terms do not allow republishing.
import type { RawDishDay } from '../src/lib/dish/parse'

type M = [calories: number, protein: number, carbs: number, fat: number]
const attrs = ([c, p, cb, f]: M) => ({
  calories: String(c), protein: String(p), total_carbohydrates: String(cb), total_fat: String(f),
})
const simple = (sku: string, name: string, m: M | null, extra = {}) => ({
  name, sku, sizes: [], attributes: { serving_size: '1 portion', ...(m ? attrs(m) : {}), ...extra },
})

export const STATIONS = [
  { id: 1, name: 'Test Grill' }, { id: 2, name: 'Test Entree' },
  { id: 3, name: 'Test Greens' }, { id: 4, name: 'Test Deli' },
  { id: 5, name: 'Test Global' }, { id: 6, name: 'Test Sweets' },
]

const items = [
  simple('g1', 'Mock Grilled Chicken', [165, 31, 0, 4]),
  simple('g2', 'Mock Burger', [420, 26, 30, 22]),
  simple('e1', 'Mock Roast Turkey', [150, 28, 1, 3]),
  simple('e2', 'Mock Mashed Potato', [190, 4, 30, 7]),
  simple('s1', 'Mock Green Beans', [45, 2, 9, 1]),
  simple('s2', 'Mock Brown Rice', [215, 5, 45, 2]),
  simple('d1', 'Mock Tuna Wrap', [330, 30, 32, 9]),
  simple('d2', 'Mock Fruit Cup', [70, 1, 18, 0]),
  simple('w1', 'Mock Shrimp Stir Fry', [210, 27, 12, 6]),
  simple('w2', 'Mock Noodles', [260, 8, 48, 4]),
  simple('x1', 'Mock Brownie', [310, 4, 42, 15]),
  simple('x2', 'Mock Mystery Soup', null),
  {
    name: 'Mock Eggs', sku: 'egg', sizes: [{ id: 'o1', title: '2 each' }, { id: 'o2', title: '4 each' }],
    attributes: {
      configurable_option_attributes: JSON.stringify({
        o1: { sku: 'egg-2', ...attrs([140, 12, 1, 10]) },
        o2: { sku: 'egg-4', ...attrs([280, 24, 2, 20]) },
      }),
    },
  },
]
const stations = [
  { id: 1, skus: { simple: ['g1', 'g2'], configurable: [{ sku: 'egg', variants: ['egg-2'] }] } },
  { id: 2, skus: { simple: ['e1', 'e2'], configurable: [] } },
  { id: 3, skus: { simple: ['s1', 's2'], configurable: [] } },
  { id: 4, skus: { simple: ['d1', 'd2'], configurable: [] } },
  { id: 5, skus: { simple: ['w1', 'w2'], configurable: [] } },
  { id: 6, skus: { simple: ['x1', 'x2'], configurable: [] } },
]

export const rawDay = (date = '2027-01-20'): RawDishDay => structuredClone({
  date,
  fetchedAt: 1,
  stations: STATIONS,
  schedules: [
    {
      name: 'Standard', type: 'standard',
      meal_periods: [
        { meal_period: 'Breakfast', opening_hours: 'Mo-Fr 09:00-11:00; Sa,Su off' },
        { meal_period: 'Brunch', opening_hours: '' },
        { meal_period: 'Lunch', opening_hours: 'Mo-Su 11:00-14:00' },
        { meal_period: 'Dinner', opening_hours: 'Mo-Su 16:00-20:00' },
      ],
    },
    {
      name: 'Test Break', type: 'special', start_date: '2027-03-13', end_date: '2027-03-21',
      meal_periods: [
        { meal_period: 'Lunch', opening_hours: 'Mo-Su off' },
        { meal_period: 'Dinner', opening_hours: 'Mo-Sa off; Su 16:00-19:00' },
      ],
    },
  ],
  menus: [
    { periodId: 10, stations: [stations[0]], items },
    { periodId: 25, stations, items },
    { periodId: 16, stations, items },
  ],
})
