// 纯逻辑：日期换算、排序、状态、筛选、备份格式。不依赖 wx，可用 node 跑 tests/store.test.js。
// 数据读写（云函数调用、照片上传）在 utils/api.js。

const DAY = 86400000
const SOON_DAYS = 7

// ---------- 纯逻辑 ----------

function pad(n) { return n < 10 ? '0' + n : '' + n }

function fmt(d) { // UTC Date -> YYYY-MM-DD
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate())
}

function parseDate(s) { // 'YYYY-MM-DD' -> UTC 毫秒，非法返回 null
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '')
  if (!m) return null
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3])
  return fmt(new Date(t)) === s ? t : null // 拒绝 2024-02-31 这类日期
}

function dateOf(d) { // 本地时区 Date -> YYYY-MM-DD
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}

function today() { return dateOf(new Date()) }

// 到期日统一换算：mode 'date' 直接用 expiryDate；mode 'produce' 用 produceDate + shelfDays。
// 返回 'YYYY-MM-DD'；信息不全或非法返回 ''（表示未填保质期）。
function calcExpiry(input) {
  if (input.expiryMode === 'produce') {
    const p = parseDate(input.produceDate)
    const days = Number(input.shelfDays)
    if (p === null || !Number.isInteger(days) || days <= 0) return ''
    return fmt(new Date(p + days * DAY))
  }
  return parseDate(input.expiryDate) === null ? '' : input.expiryDate
}

// 距到期天数：负数表示已过期；无到期日返回 null
function daysLeft(expiry, todayStr) {
  const e = parseDate(expiry)
  const t = parseDate(todayStr)
  if (e === null || t === null) return null
  return Math.round((e - t) / DAY)
}

// expired 已过期 / soon alertDays 天内(含当天，默认 7) / ok / none 未填
function getStatus(expiry, todayStr, alertDays) {
  const d = daysLeft(expiry, todayStr)
  if (d === null) return 'none'
  if (d < 0) return 'expired'
  if (d <= (alertDays == null ? SOON_DAYS : alertDays)) return 'soon'
  return 'ok'
}

// 默认提前提醒天数，按总保质期长度：<=30 天 3 天，<=180 天 14 天，更长 30 天。总保质期未知按最短档。
function defaultAlertDays(totalDays) {
  if (totalDays == null || totalDays <= 30) return 3
  if (totalDays <= 180) return 14
  return 30
}

// 总保质期天数：从购买日期（没有就用录入日 createdAt，新物品尚无 createdAt 则用今天）到到期日；没有到期日返回 null
function totalShelfDays(item, todayStr) {
  const e = parseDate(item.expiry)
  if (e === null) return null
  let start = parseDate(item.buyDate)
  if (start === null) start = item.createdAt ? parseDate(dateOf(new Date(item.createdAt))) : parseDate(todayStr)
  return Math.round((e - start) / DAY)
}

// 物品实际生效的提前提醒天数：用户填了（非负整数）就用用户的，否则按默认规则
function alertDaysOf(item, todayStr) {
  const a = item.alertDays
  if (Number.isInteger(a) && a >= 0) return a
  return defaultAlertDays(totalShelfDays(item, todayStr))
}

// 剩余数量 <= 低库存阈值；没填阈值不参与
function isLowStock(item) {
  return typeof item.lowStock === 'number' && isFinite(item.lowStock) && Number(item.qty) <= item.lowStock
}

function statusText(expiry, todayStr) {
  const d = daysLeft(expiry, todayStr)
  if (d === null) return '未填保质期'
  if (d < 0) return '已过期 ' + (-d) + ' 天'
  if (d === 0) return '今天到期'
  return '还剩 ' + d + ' 天'
}

// 按到期日升序，无到期日排最后；同到期日按名称
function sortByExpiry(items) {
  return items.slice().sort((a, b) => {
    const ea = a.expiry || '', eb = b.expiry || ''
    if (ea && !eb) return -1
    if (!ea && eb) return 1
    if (ea !== eb) return ea < eb ? -1 : 1
    return String(a.name).localeCompare(String(b.name))
  })
}

// 「未分类」筛选值
const NO_CATEGORY = '__none__'

// keyword 按名称（忽略大小写）；location 按位置名，为空表示全部；
// categoryId 为空表示全部分类，NO_CATEGORY 表示未分类（没有分类，或分类已不存在），其余按分类 id
function filterItems(items, opt) {
  const kw = ((opt && opt.keyword) || '').trim().toLowerCase()
  const loc = (opt && opt.location) || ''
  const cat = (opt && opt.categoryId) || ''
  return items.filter(it =>
    (!kw || String(it.name).toLowerCase().indexOf(kw) !== -1) &&
    (!loc || it.location === loc) &&
    (!cat || (cat === NO_CATEGORY ? !it.category : it.categoryId === cat)))
}

function locationsOf(items) {
  const set = {}
  items.forEach(it => { if (it.location) set[it.location] = 1 })
  return Object.keys(set).sort()
}

// 给列表/详情用的展示字段（wxml 里不能调函数）
function decorate(item, todayStr) {
  const alertDays = alertDaysOf(item, todayStr)
  return Object.assign({}, item, {
    effectiveAlertDays: alertDays,       // 实际生效的天数（item.alertDays 仍是用户填的值，可能为空）
    status: getStatus(item.expiry, todayStr, alertDays),
    statusText: statusText(item.expiry, todayStr),
    isLow: isLowStock(item)
  })
}

// 首页顶部标签：all 全部 / soon 快过期 / expired 已过期 / low 剩余少。items 需已 decorate。
const TAGS = [['all', '全部'], ['soon', '快过期'], ['expired', '已过期'], ['low', '剩余少']]

function matchesTag(item, tag) {
  if (tag === 'soon') return item.status === 'soon'
  if (tag === 'expired') return item.status === 'expired'
  if (tag === 'low') return !!item.isLow
  return true
}

function tagCounts(items) {
  const c = {}
  TAGS.forEach(t => { c[t[0]] = items.filter(it => matchesTag(it, t[0])).length })
  return c
}

// 把 categoryId 解析成分类名写到 item.category；没有分类或分类已不存在时为 ''（显示「未分类」）
function attachCategoryNames(items, categories) {
  const names = {}
  ;(categories || []).forEach(c => { names[c.id] = c.name })
  return items.map(it => Object.assign({}, it, { category: names[it.categoryId] || '' }))
}

// 把 locationId 解析成位置名写到 item.location（供按名称筛选和展示用）；位置已不存在按未设置
function attachLocationNames(items, locations) {
  const names = {}
  ;(locations || []).forEach(l => { names[l.id] = l.name })
  return items.map(it => Object.assign({}, it, { location: names[it.locationId] || '' }))
}

// 数量加减，不低于 0；保留一位小数避免浮点误差
function clampQty(qty, delta) {
  const v = Math.round((Number(qty) + delta) * 10) / 10
  return v < 0 ? 0 : v
}

// 时间戳 -> 'YYYY-MM-DD HH:mm'（本地时区）；0/空返回 ''
function formatTime(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

// 导出备份：当前家庭的物品 + 家庭名 + 位置列表 + 分类列表（物品带 locationId/location 和 categoryId/category）。照片只含云存储 fileID，不含图片本身。
function buildBackup(family, items, now) {
  return {
    app: 'household-inventory',
    version: 4,
    exportedAt: new Date(now).toISOString(),
    family: { name: family ? family.name : '', locations: family && family.locations ? family.locations : [], categories: family && family.categories ? family.categories : [] },
    items: items
  }
}

module.exports = {
  SOON_DAYS, today, parseDate, calcExpiry, daysLeft, getStatus, statusText,
  defaultAlertDays, totalShelfDays, alertDaysOf, isLowStock, TAGS, matchesTag, tagCounts, attachLocationNames, attachCategoryNames, NO_CATEGORY,
  sortByExpiry, filterItems, locationsOf, decorate, clampQty, buildBackup, formatTime
}
