// family 云函数的纯逻辑（不依赖 wx-server-sdk，可用 node 测试）。
const crypto = require('crypto')

// 去掉容易混淆的 0/O、1/I/L
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_LEN = 6
const MAX_MEMBERS = 20

const { AppError } = require('./access.js') // 与其他云函数共用的错误类型

// randInt(n) 返回 [0, n) 的整数，测试时可注入
function genInviteCode(randInt) {
  const rnd = randInt || (n => crypto.randomInt(n))
  let s = ''
  for (let i = 0; i < CODE_LEN; i++) s += ALPHABET[rnd(ALPHABET.length)]
  return s
}

// 用户输入 -> 规范邀请码；不合法返回 ''
function normalizeInviteCode(raw) {
  const s = String(raw == null ? '' : raw).trim().toUpperCase()
  if (s.length !== CODE_LEN) return ''
  for (const ch of s) if (ALPHABET.indexOf(ch) === -1) return ''
  return s
}

function isMember(family, openid) {
  return !!(openid && family && Array.isArray(family.members) && family.members.indexOf(openid) !== -1)
}

// 家庭名：可省略，默认「我的家庭」，最长 20 字
function validateFamilyName(raw) {
  if (raw == null || raw === '') return { ok: true, value: '我的家庭' }
  if (typeof raw !== 'string') return { ok: false, message: '家庭名称不正确' }
  const v = raw.trim()
  if (!v) return { ok: true, value: '我的家庭' }
  if (v.length > 20) return { ok: false, message: '家庭名称最长 20 个字' }
  return { ok: true, value: v }
}

// ---------- 存放位置 ----------
// 位置列表内嵌在 families 文档的 locations 字段：[{ id, name }]，只有一层。物品存 locationId，
// 所以重命名位置不需要改物品；删除位置前由云函数检查有没有物品在用。
const PRESET_LOCATIONS = ['厨房', '卧室', '客厅', '卫生间', '阳台', '储物间']
const LOCATION_NAME_MAX = 10
const MAX_LOCATIONS = 50

// 比较名称是否重复：去首尾空格、忽略大小写
const locationKey = name => String(name == null ? '' : name).trim().toLowerCase()

function newLocationId(randHex) {
  return 'l' + (randHex || crypto.randomBytes(4).toString('hex'))
}

// 校验位置名 / 分类名。list 是现有列表，excludeId 用于重命名时排除自己。label 只用于提示文案。
function validateListName(raw, list, excludeId, label) {
  if (typeof raw !== 'string') return { ok: false, message: label + '名称不正确' }
  const name = raw.trim()
  if (!name) return { ok: false, message: '请填写' + label + '名称' }
  if (name.length > LOCATION_NAME_MAX) return { ok: false, message: label + '名称最长 ' + LOCATION_NAME_MAX + ' 个字' }
  if (/[\u0000-\u001f\u007f]/.test(name)) return { ok: false, message: label + '名称含有非法字符' }
  const dup = (list || []).some(l => l.id !== excludeId && locationKey(l.name) === locationKey(name))
  if (dup) return { ok: false, message: '已经有同名的' + label + '了' }
  return { ok: true, value: name }
}

const validateLocationName = (raw, list, excludeId) => validateListName(raw, list, excludeId, '位置')
const validateCategoryName = (raw, list, excludeId) => validateListName(raw, list, excludeId, '分类')

function validateLocationId(id) { return typeof id === 'string' && /^l[0-9a-f]{8}$/.test(id) }

// ---------- 物品分类（机制与存放位置相同：内嵌在 families.categories，物品存 categoryId）----------
// 预置分类带稳定的内部 key，改名不影响自动识别词典（utils/category-rules.js 按 key 找分类）；用户自建分类没有 key。
const PRESET_CATEGORIES = [
  { key: 'food', name: '食物饮品' }, { key: 'kitchen', name: '厨房用品' }, { key: 'medicine', name: '药品' },
  { key: 'daily', name: '日用品' }, { key: 'skincare', name: '护肤' }, { key: 'pet', name: '宠物' }, { key: 'other', name: '其他' }
]
const MAX_CATEGORIES = 20

const newCategoryId = randHex => 'c' + (randHex || crypto.randomBytes(4).toString('hex'))
function validateCategoryId(id) { return typeof id === 'string' && /^c[0-9a-f]{8}$/.test(id) }
function presetCategories(randHex) {
  return PRESET_CATEGORIES.map(c => ({ id: newCategoryId(randHex && randHex()), name: c.name, key: c.key }))
}

// v1/旧数据迁移：预置位置 + 旧物品里出现过的不重复位置文本（超长截断、忽略大小写去重、总数封顶）。
// 返回 [{id,name}]。randHex 可注入，便于测试。
function planLocations(legacyTexts, randHex) {
  const out = []
  const seen = {}
  const push = name => {
    const k = locationKey(name)
    if (!k || seen[k] || out.length >= MAX_LOCATIONS) return
    seen[k] = 1
    out.push({ id: newLocationId(randHex && randHex()), name: name })
  }
  PRESET_LOCATIONS.forEach(push)
  ;(legacyTexts || []).forEach(t => { if (typeof t === 'string') push(t.trim().slice(0, LOCATION_NAME_MAX).trim()) })
  return out
}

// 旧物品的位置文本 -> locations 里的 id；找不到返回 ''
function matchLegacyLocation(text, locations) {
  const k = locationKey(String(text || '').trim().slice(0, LOCATION_NAME_MAX))
  const hit = k && (locations || []).find(l => locationKey(l.name) === k)
  return hit ? hit.id : ''
}

module.exports = {
  ALPHABET, CODE_LEN, MAX_MEMBERS, AppError, genInviteCode, normalizeInviteCode, isMember, validateFamilyName,
  PRESET_LOCATIONS, LOCATION_NAME_MAX, MAX_LOCATIONS, locationKey, newLocationId, validateLocationName, validateLocationId,
  PRESET_CATEGORIES, MAX_CATEGORIES, newCategoryId, validateCategoryId, validateCategoryName, presetCategories,
  planLocations, matchLegacyLocation
}
