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

// ---------- 提前提醒天数（默认规则 + 用户自定义） ----------
assert.strictEqual(s.defaultAlertDays(0), 3)
assert.strictEqual(s.defaultAlertDays(-5), 3)
assert.strictEqual(s.defaultAlertDays(30), 3)     // 边界：<=30
assert.strictEqual(s.defaultAlertDays(31), 14)
assert.strictEqual(s.defaultAlertDays(180), 14)   // 边界：<=180
assert.strictEqual(s.defaultAlertDays(181), 30)
assert.strictEqual(s.defaultAlertDays(null), 3)
// 总保质期：购买日期 -> 到期日；没有购买日期用录入日(createdAt)；都没有用今天
assert.strictEqual(s.totalShelfDays({ buyDate: '2025-01-01', expiry: '2025-01-31' }, T), 30)
assert.strictEqual(s.totalShelfDays({ buyDate: '', expiry: '2025-07-09', createdAt: new Date(2025, 0, 10, 12).getTime() }, T), 180)
assert.strictEqual(s.totalShelfDays({ expiry: '2025-07-10' }, '2025-01-10'), 181)
assert.strictEqual(s.totalShelfDays({ buyDate: '2025-01-01', expiry: '' }, T), null)
assert.strictEqual(s.totalShelfDays({ buyDate: '2025-02-01', expiry: '2025-01-01' }, T), -31)
assert.strictEqual(s.alertDaysOf({ buyDate: '2025-01-01', expiry: '2025-01-31' }, T), 3)
assert.strictEqual(s.alertDaysOf({ buyDate: '2025-01-01', expiry: '2025-02-01' }, T), 14)
assert.strictEqual(s.alertDaysOf({ buyDate: '2025-01-01', expiry: '2026-01-01' }, T), 30)
assert.strictEqual(s.alertDaysOf({ buyDate: '2025-01-01', expiry: '2026-01-01', alertDays: 7 }, T), 7)   // 用户填的优先
assert.strictEqual(s.alertDaysOf({ buyDate: '2025-01-01', expiry: '2026-01-01', alertDays: 0 }, T), 0)
assert.strictEqual(s.alertDaysOf({ expiry: '2025-06-30', alertDays: null }, '2025-01-01'), 14)
assert.strictEqual(s.alertDaysOf({ expiry: '2025-06-30', alertDays: '5' }, '2025-01-01'), 14)             // 非整数按未填
// 状态按阈值判断：长保质期物品 30 天内才变橙，短保质期 3 天
const longItem = { buyDate: '2025-01-01', expiry: '2025-07-09' }         // 总保质期 189 天 -> 默认 30
assert.strictEqual(s.decorate(longItem, '2025-06-09').status, 'soon')      // 剩 30 天
assert.strictEqual(s.decorate(longItem, '2025-06-08').status, 'ok')        // 剩 31 天
const shortItem = { buyDate: '2025-06-01', expiry: '2025-06-13' }        // 12 天 -> 默认 3
assert.strictEqual(s.decorate(shortItem, '2025-06-10').status, 'soon')     // 剩 3 天
assert.strictEqual(s.decorate(shortItem, '2025-06-09').status, 'ok')       // 剩 4 天
assert.strictEqual(s.decorate(Object.assign({ alertDays: 7 }, shortItem), '2025-06-09').status, 'soon')
assert.strictEqual(s.decorate(Object.assign({ alertDays: 0 }, shortItem), '2025-06-12').status, 'ok')
assert.strictEqual(s.decorate(Object.assign({ alertDays: 0 }, shortItem), '2025-06-13').status, 'soon')
assert.strictEqual(s.decorate(Object.assign({ alertDays: 90 }, shortItem), '2025-06-14').status, 'expired') // 已过期仍然标红
assert.strictEqual(s.decorate(shortItem, '2025-06-10').effectiveAlertDays, 3)
assert.strictEqual(s.getStatus('2025-06-17', T), 'soon')                    // 不传阈值仍是 7 天（兼容旧调用）

// ---------- 低库存 ----------
assert.strictEqual(s.isLowStock({ qty: 2, lowStock: 2 }), true)             // <= 阈值
assert.strictEqual(s.isLowStock({ qty: 3, lowStock: 2 }), false)
assert.strictEqual(s.isLowStock({ qty: 0, lowStock: 0 }), true)
assert.strictEqual(s.isLowStock({ qty: 0 }), false)                          // 没填不参与
assert.strictEqual(s.isLowStock({ qty: 0, lowStock: null }), false)

// ---------- 标签 + 位置 + 搜索 组合 ----------
const locs = [{ id: 'la', name: '厨房' }, { id: 'lb', name: '卧室' }]
const raw = [
  { name: '牛奶', locationId: 'la', qty: 1, lowStock: 2, expiry: '2025-06-12', buyDate: '2025-06-01' },   // 厨房 快过期 低库存
  { name: '酱油', locationId: 'la', qty: 5, expiry: '2025-06-01', buyDate: '2025-01-01' },                // 厨房 已过期
  { name: '牛肉干', locationId: 'lb', qty: 1, lowStock: 1, expiry: '2026-06-01', buyDate: '2025-06-01' },  // 卧室 低库存
  { name: '面膜', locationId: 'gone', qty: 9 }                                                              // 位置已被删 -> 未设置
]
const named = s.attachLocationNames(raw, locs)
assert.deepStrictEqual(named.map(x => x.location), ['厨房', '厨房', '卧室', ''])
assert.strictEqual(raw[0].location, undefined)                                                             // 不改入参
const dec2 = named.map(x => s.decorate(x, T))
const base = opt => s.filterItems(dec2, opt)
assert.deepStrictEqual(s.tagCounts(dec2), { all: 4, soon: 1, expired: 1, low: 2 })
assert.deepStrictEqual(s.tagCounts(base({ location: '厨房' })), { all: 2, soon: 1, expired: 1, low: 1 })
assert.deepStrictEqual(s.tagCounts(base({ location: '卧室' })), { all: 1, soon: 0, expired: 0, low: 1 })
assert.deepStrictEqual(s.tagCounts(base({ keyword: '牛' })), { all: 2, soon: 1, expired: 0, low: 2 })
const pick = (opt, tag) => base(opt).filter(x => s.matchesTag(x, tag)).map(x => x.name)
assert.deepStrictEqual(pick({ location: '厨房' }, 'soon'), ['牛奶'])        // 厨房里快过期的
assert.deepStrictEqual(pick({ location: '厨房' }, 'low'), ['牛奶'])
assert.deepStrictEqual(pick({ location: '卧室' }, 'soon'), [])
assert.deepStrictEqual(pick({ keyword: '牛', location: '厨房' }, 'all'), ['牛奶'])
assert.deepStrictEqual(pick({}, 'expired'), ['酱油'])
assert.deepStrictEqual(s.locationsOf(named), ['卧室', '厨房'].sort())

// ---------- 备份包含位置列表和新字段 ----------
const bk = s.buildBackup({ name: '张家', locations: locs }, named, 0)
assert.strictEqual(bk.version, 4)
assert.deepStrictEqual(bk.family.locations, locs)
assert.strictEqual(bk.items[0].locationId, 'la')
assert.strictEqual(bk.items[0].lowStock, 2)
assert.deepStrictEqual(s.buildBackup(null, [], 0).family, { name: '', locations: [], categories: [] })

// ---------- 分类：名称解析、筛选、四者叠加与数量、备份 ----------
const cats = [{ id: 'cfood', name: '食物饮品', key: 'food' }, { id: 'cmed', name: '药品', key: 'medicine' }, { id: 'cmine', name: '我的', key: '' }]
const raw2 = [
  { name: '牛奶', locationId: 'la', categoryId: 'cfood', qty: 1, lowStock: 2, expiry: '2025-06-12', buyDate: '2025-06-01' },   // 厨房 食物 快过期 低库存
  { name: '酸奶', locationId: 'la', categoryId: 'cfood', qty: 5, expiry: '2025-06-01', buyDate: '2025-01-01' },               // 厨房 食物 已过期
  { name: '感冒药', locationId: 'lb', categoryId: 'cmed', qty: 1, lowStock: 1, expiry: '2026-06-01', buyDate: '2025-06-01' },  // 卧室 药品 低库存
  { name: '牛奶糖', locationId: 'la', categoryId: 'cmine', qty: 9, expiry: '2025-06-11', buyDate: '2025-06-01' },              // 厨房 自建分类 快过期
  { name: '杂物', locationId: 'la', qty: 9 },                                                                                   // 厨房 未分类
  { name: '旧', locationId: 'lb', categoryId: 'cdeleted', qty: 9 }                                                             // 分类已不存在 -> 未分类
]
const withCat = s.attachCategoryNames(raw2, cats)
assert.deepStrictEqual(withCat.map(x => x.category), ['食物饮品', '食物饮品', '药品', '我的', '', ''])
assert.strictEqual(raw2[0].category, undefined)
const dec3 = s.attachLocationNames(withCat, locs).map(x => s.decorate(x, T))
const q = opt => s.filterItems(dec3, opt)
const names3 = (opt, tag) => q(opt).filter(x => s.matchesTag(x, tag || 'all')).map(x => x.name)
assert.deepStrictEqual(names3({ categoryId: 'cfood' }), ['牛奶', '酸奶'])
assert.deepStrictEqual(names3({ categoryId: s.NO_CATEGORY }), ['杂物', '旧'])           // 未分类含分类已被删的
assert.deepStrictEqual(names3({ categoryId: '' }).length, 6)                              // 全部分类
assert.deepStrictEqual(names3({ categoryId: 'cfood', location: '厨房' }, 'soon'), ['牛奶'])       // 分类 + 位置 + 标签
assert.deepStrictEqual(names3({ categoryId: 'cfood', location: '厨房' }, 'expired'), ['酸奶'])
assert.deepStrictEqual(names3({ categoryId: 'cmine', location: '厨房' }, 'soon'), ['牛奶糖'])
assert.deepStrictEqual(names3({ categoryId: 'cfood', location: '卧室' }), [])
assert.deepStrictEqual(names3({ categoryId: 'cfood', keyword: '酸' }), ['酸奶'])                   // + 搜索
assert.deepStrictEqual(names3({ categoryId: s.NO_CATEGORY, location: '厨房', keyword: '杂' }), ['杂物'])
// 标签上的数字按当前位置、分类、搜索统计
assert.deepStrictEqual(s.tagCounts(q({ categoryId: 'cfood' })), { all: 2, soon: 1, expired: 1, low: 1 })
assert.deepStrictEqual(s.tagCounts(q({ categoryId: 'cfood', location: '厨房', keyword: '奶' })), { all: 2, soon: 1, expired: 1, low: 1 })
assert.deepStrictEqual(s.tagCounts(q({ categoryId: 'cmed' })), { all: 1, soon: 0, expired: 0, low: 1 })
assert.deepStrictEqual(s.tagCounts(q({ categoryId: s.NO_CATEGORY })), { all: 2, soon: 0, expired: 0, low: 0 })
assert.deepStrictEqual(s.tagCounts(q({ location: '厨房' })), { all: 4, soon: 2, expired: 1, low: 1 })
// 备份包含分类列表和物品分类
const bk2 = s.buildBackup({ name: '张家', locations: locs, categories: cats }, dec3, 0)
assert.deepStrictEqual(bk2.family.categories, cats)
assert.strictEqual(bk2.items[0].categoryId, 'cfood')
assert.strictEqual(bk2.items[0].category, '食物饮品')
assert.strictEqual(JSON.parse(JSON.stringify(bk2)).family.categories[1].key, 'medicine')

console.log('store.test.js: all assertions passed')
