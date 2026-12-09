// 运行：node tests/store.test.js
const assert = require('assert')
const s = require('../utils/store.js')

// parseDate
assert.strictEqual(s.parseDate('2024-02-30'), null)
assert.strictEqual(s.parseDate('2024-2-3'), null)
assert.strictEqual(s.parseDate(''), null)
assert.notStrictEqual(s.parseDate('2024-02-29'), null)
assert.strictEqual(s.parseDate('2023-02-29'), null)

// calcExpiry: 直接到期日
assert.strictEqual(s.calcExpiry({ expiryMode: 'date', expiryDate: '2025-03-01' }), '2025-03-01')
assert.strictEqual(s.calcExpiry({ expiryMode: 'date', expiryDate: '' }), '')
assert.strictEqual(s.calcExpiry({ expiryMode: 'date', expiryDate: 'abc' }), '')
// calcExpiry: 生产日期 + 保质天数（跨月、跨年、闰年）
assert.strictEqual(s.calcExpiry({ expiryMode: 'produce', produceDate: '2024-01-31', shelfDays: '30' }), '2024-03-01')
assert.strictEqual(s.calcExpiry({ expiryMode: 'produce', produceDate: '2024-12-25', shelfDays: 10 }), '2025-01-04')
assert.strictEqual(s.calcExpiry({ expiryMode: 'produce', produceDate: '2024-02-28', shelfDays: 1 }), '2024-02-29')
assert.strictEqual(s.calcExpiry({ expiryMode: 'produce', produceDate: '2024-01-01', shelfDays: 365 }), '2024-12-31')
assert.strictEqual(s.calcExpiry({ expiryMode: 'produce', produceDate: '2024-01-01', shelfDays: 0 }), '')
assert.strictEqual(s.calcExpiry({ expiryMode: 'produce', produceDate: '', shelfDays: 10 }), '')
assert.strictEqual(s.calcExpiry({ expiryMode: 'produce', produceDate: '2024-01-01', shelfDays: 1.5 }), '')

// daysLeft / getStatus / statusText 边界
const T = '2025-06-10'
assert.strictEqual(s.daysLeft('2025-06-10', T), 0)
assert.strictEqual(s.daysLeft('2025-06-09', T), -1)
assert.strictEqual(s.daysLeft('', T), null)
assert.strictEqual(s.getStatus('2025-06-09', T), 'expired')
assert.strictEqual(s.getStatus('2025-06-10', T), 'soon')
assert.strictEqual(s.getStatus('2025-06-17', T), 'soon')   // 第 7 天
assert.strictEqual(s.getStatus('2025-06-18', T), 'ok')     // 第 8 天
assert.strictEqual(s.getStatus('', T), 'none')
assert.strictEqual(s.statusText('2025-06-08', T), '已过期 2 天')
assert.strictEqual(s.statusText('2025-06-10', T), '今天到期')
assert.strictEqual(s.statusText('2025-06-13', T), '还剩 3 天')
assert.strictEqual(s.daysLeft('2025-11-02', '2025-10-25'), 8) // 跨夏令时月份不应偏差

// sortByExpiry：升序，无到期日在最后，不修改入参
const input = [
  { name: 'd', expiry: '' },
  { name: 'c', expiry: '2025-09-01' },
  { name: 'a', expiry: '2025-01-01' },
  { name: 'b', expiry: '2025-01-01' }
]
const sorted = s.sortByExpiry(input)
assert.deepStrictEqual(sorted.map(x => x.name), ['a', 'b', 'c', 'd'])
assert.strictEqual(input[0].name, 'd')

// filterItems / locationsOf
const items = [
  { name: 'Milk 牛奶', location: '冰箱' },
  { name: '酱油', location: '厨房柜' },
  { name: '牛肉干', location: '厨房柜' },
  { name: '面膜', location: '' }
]
assert.strictEqual(s.filterItems(items, { keyword: '牛' }).length, 2)
assert.strictEqual(s.filterItems(items, { keyword: 'milk' }).length, 1)
assert.strictEqual(s.filterItems(items, { keyword: '牛', location: '厨房柜' }).length, 1)
assert.strictEqual(s.filterItems(items, { location: '冰箱' }).length, 1)
assert.strictEqual(s.filterItems(items, {}).length, 4)
assert.deepStrictEqual(s.locationsOf(items).sort(), ['冰箱', '厨房柜'].sort())

// clampQty
assert.strictEqual(s.clampQty(1, -1), 0)
assert.strictEqual(s.clampQty(0, -1), 0)
assert.strictEqual(s.clampQty(0.1, 0.2), 0.3)
assert.strictEqual(s.clampQty(2, 1), 3)

// decorate
const dec = s.decorate({ name: 'x', expiry: '2025-06-09' }, T)
assert.strictEqual(dec.status, 'expired')
assert.strictEqual(dec.name, 'x')

console.log('store.test.js: all assertions passed')
