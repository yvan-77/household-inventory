// items 云函数的纯逻辑（不依赖 wx-server-sdk，可用 node 测试）。
// 日期、数量规则与小程序端 utils/store.js 保持一致（云函数无法 require 小程序目录，故各留一份，tests 里有一致性检查）。

const { AppError } = require('./access.js') // 与其他云函数共用的错误类型

function isMember(family, openid) {
  return !!(openid && family && Array.isArray(family.members) && family.members.indexOf(openid) !== -1)
}

function pad(n) { return n < 10 ? '0' + n : '' + n }

function isValidDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '')
  if (!m) return false
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) === s
}

function clampQty(qty, delta) {
  const v = Math.round((Number(qty) + delta) * 10) / 10
  return v < 0 ? 0 : v
}

const isNum = v => typeof v === 'number' && isFinite(v)
const fail = message => ({ ok: false, message: message })

// 校验并规范化物品输入。只放行白名单字段；familyId 用于校验照片 fileID 属于本家庭，
// locationIds / categoryIds 是本家庭现有位置、分类的 id 列表，locationId / categoryId 必须在其中（或为空表示未设置/未分类）。
// 成功：{ ok: true, value }；失败：{ ok: false, message }
function validateItem(input, familyId, locationIds, categoryIds) {
  if (!input || typeof input !== 'object') return fail('物品数据不正确')
  const str = (k, max, label) => {
    const v = input[k] == null ? '' : input[k]
    if (typeof v !== 'string') return { err: label + '不正确' }
    const t = v.trim()
    if (t.length > max) return { err: label + '最长 ' + max + ' 个字' }
    return { v: t }
  }
  const out = {}
  const rules = [['name', 40, '名称'], ['unit', 10, '单位'], ['platform', 30, '购买平台'], ['note', 500, '备注']]
  for (const r of rules) {
    const x = str(r[0], r[1], r[2])
    if (x.err) return fail(x.err)
    out[r[0]] = x.v
  }
  if (!out.name) return fail('请填写名称')
  if (!out.unit) out.unit = '个'

  if (!isNum(input.qty) || input.qty < 0 || input.qty > 1e6) return fail('剩余数量不正确')
  out.qty = input.qty

  if (input.price === '' || input.price == null) out.price = ''
  else if (isNum(input.price) && input.price >= 0 && input.price <= 1e7) out.price = input.price
  else return fail('价格不正确')

  for (const k of ['buyDate', 'expiry', 'produceDate']) {
    const v = input[k] == null ? '' : input[k]
    if (v !== '' && !(typeof v === 'string' && isValidDate(v))) return fail('日期格式不正确')
    out[k] = v
  }

  out.expiryMode = input.expiryMode === 'produce' ? 'produce' : 'date'

  if (input.shelfDays == null || input.shelfDays === '') out.shelfDays = null
  else if (Number.isInteger(input.shelfDays) && input.shelfDays > 0 && input.shelfDays <= 36500) out.shelfDays = input.shelfDays
  else return fail('保质天数不正确')

  // 低库存阈值：可选；空表示不参与「剩余少」
  if (input.lowStock == null || input.lowStock === '') out.lowStock = null
  else if (isNum(input.lowStock) && input.lowStock >= 0 && input.lowStock <= 1e6) out.lowStock = input.lowStock
  else return fail('低库存阈值不正确')

  // 提前提醒天数：可选；空表示按默认规则（见 utils/store.js defaultAlertDays）
  if (input.alertDays == null || input.alertDays === '') out.alertDays = null
  else if (Number.isInteger(input.alertDays) && input.alertDays >= 0 && input.alertDays <= 3650) out.alertDays = input.alertDays
  else return fail('提前提醒天数不正确')

  const locationId = input.locationId == null ? '' : input.locationId
  if (locationId !== '' && !(typeof locationId === 'string' && (locationIds || []).indexOf(locationId) !== -1)) return fail('存放位置不存在')
  out.locationId = locationId

  const categoryId = input.categoryId == null ? '' : input.categoryId
  if (categoryId !== '' && !(typeof categoryId === 'string' && (categoryIds || []).indexOf(categoryId) !== -1)) return fail('分类不存在')
  out.categoryId = categoryId

  // 物品照片、放置位置照片：云存储 fileID 形如 cloud://env.bucket/<familyId>/xxx.jpg，路径必须落在本家庭目录下
  for (const [k, label] of [['photo', '照片'], ['placePhoto', '放置位置照片']]) {
    const v = input[k] == null ? '' : input[k]
    if (v !== '' && !(typeof v === 'string' && v.indexOf('cloud://') === 0 && v.length <= 300 && v.indexOf('/' + familyId + '/') !== -1)) {
      return fail(label + '不正确')
    }
    out[k] = v
  }
  return { ok: true, value: out }
}

function validateDelta(delta) {
  return isNum(delta) && delta !== 0 && Math.abs(delta) <= 1000
}

module.exports = { AppError, isMember, isValidDate, clampQty, validateItem, validateDelta }
