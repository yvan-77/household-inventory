// 数据层。页面只通过本文件读写数据，以后换云开发只需改下面「存储层」部分。
// 纯逻辑部分（日期换算、排序、状态、筛选）不依赖 wx，可用 node 跑 tests/store.test.js。

const KEY = 'items'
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

function today() {
  const n = new Date()
  return n.getFullYear() + '-' + pad(n.getMonth() + 1) + '-' + pad(n.getDate())
}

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

// expired 已过期 / soon 7 天内(含当天) / ok / none 未填
function getStatus(expiry, todayStr) {
  const d = daysLeft(expiry, todayStr)
  if (d === null) return 'none'
  if (d < 0) return 'expired'
  if (d <= SOON_DAYS) return 'soon'
  return 'ok'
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

// keyword 按名称（忽略大小写）；location 为空表示全部
function filterItems(items, opt) {
  const kw = ((opt && opt.keyword) || '').trim().toLowerCase()
  const loc = (opt && opt.location) || ''
  return items.filter(it =>
    (!kw || String(it.name).toLowerCase().indexOf(kw) !== -1) &&
    (!loc || it.location === loc))
}

function locationsOf(items) {
  const set = {}
  items.forEach(it => { if (it.location) set[it.location] = 1 })
  return Object.keys(set).sort()
}

// 给列表/详情用的展示字段（wxml 里不能调函数）
function decorate(item, todayStr) {
  return Object.assign({}, item, {
    status: getStatus(item.expiry, todayStr),
    statusText: statusText(item.expiry, todayStr)
  })
}

// 数量加减，不低于 0；保留一位小数避免浮点误差
function clampQty(qty, delta) {
  const v = Math.round((Number(qty) + delta) * 10) / 10
  return v < 0 ? 0 : v
}

// ---------- 存储层（目前 wx 本地存储，换云开发改这里） ----------

function readAll() {
  try { return wx.getStorageSync(KEY) || [] } catch (e) { return [] }
}

function writeAll(items) { wx.setStorageSync(KEY, items) }

function list() { return readAll() }

function get(id) { return readAll().find(it => it.id === id) || null }

// 新增或更新；返回保存后的对象
function save(item) {
  const items = readAll()
  const now = Date.now()
  const idx = item.id ? items.findIndex(it => it.id === item.id) : -1
  if (idx >= 0) {
    items[idx] = Object.assign({}, items[idx], item, { updatedAt: now })
    writeAll(items)
    return items[idx]
  }
  const created = Object.assign({}, item, { id: 'i' + now + Math.floor(Math.random() * 1000), createdAt: now, updatedAt: now })
  items.push(created)
  writeAll(items)
  return created
}

function remove(id) {
  const items = readAll()
  const it = items.find(x => x.id === id)
  writeAll(items.filter(x => x.id !== id))
  if (it && it.photo) removePhoto(it.photo)
}

function adjustQty(id, delta) {
  const it = get(id)
  if (!it) return null
  return save({ id: id, qty: clampQty(it.qty, delta) })
}

// 选图并保存到本地持久目录；用户取消时 resolve(null)
function pickPhoto() {
  return new Promise((resolve, reject) => {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success(res) {
        wx.saveFile({
          tempFilePath: res.tempFiles[0].tempFilePath,
          success: r => resolve(r.savedFilePath),
          fail: reject
        })
      },
      fail(err) {
        if (/cancel/.test((err && err.errMsg) || '')) resolve(null)
        else reject(err)
      }
    })
  })
}

function removePhoto(path) {
  if (path) wx.removeSavedFile({ filePath: path, fail() {} })
}

module.exports = {
  SOON_DAYS, today, parseDate, calcExpiry, daysLeft, getStatus, statusText,
  sortByExpiry, filterItems, locationsOf, decorate, clampQty,
  list, get, save, remove, adjustQty, pickPhoto, removePhoto
}
