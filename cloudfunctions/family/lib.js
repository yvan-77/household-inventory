// family 云函数的纯逻辑（不依赖 wx-server-sdk，可用 node 测试）。
const crypto = require('crypto')

// 去掉容易混淆的 0/O、1/I/L
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_LEN = 6
const MAX_MEMBERS = 20

class AppError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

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

module.exports = { ALPHABET, CODE_LEN, MAX_MEMBERS, AppError, genInviteCode, normalizeInviteCode, isMember, validateFamilyName }
