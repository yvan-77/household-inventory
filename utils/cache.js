// 首页「先显示缓存、后台刷新」的本地缓存。读写和清理是纯逻辑，存储通过 storage 参数注入，可用 node 测试。
//
// 规则：
//  - 缓存只用于首屏先显示。云端返回后一律以云端为准并覆盖缓存；家庭 id 对不上的缓存直接丢弃。
//  - 键是 PREFIX + 用户 openid，内容里再记家庭 id。只有登录页确认过「已通过」的用户才会去读（见 pages/index/index.js）。
//  - 出现 UNAUTHORIZED / PENDING / DISABLED、退出家庭、登录页发现未登录或未通过、检测到换了用户时清理。
//  - 容量：物品最多 1000 件；序列化后超过 MAX_BYTES（单个键 1MB 上限以内留余量）就减少条数再试；
//    写失败（容量满、存储异常）静默返回 false，绝不影响正常流程；读到损坏的数据按没有缓存处理并顺手清掉。

const PREFIX = 'inv_cache_v1:'
const VERSION = 1
const MAX_ITEMS = 1000
const MAX_BYTES = 800 * 1024

const keyOf = uid => PREFIX + uid

// storage: { get(key), set(key, value), remove(key), keys() }
function wxStorage() {
  return {
    get: k => wx.getStorageSync(k),
    set: (k, v) => wx.setStorageSync(k, v),
    remove: k => wx.removeStorageSync(k),
    keys: () => wx.getStorageInfoSync().keys
  }
}

function isValid(c) {
  return !!c && typeof c === 'object' && c.v === VERSION && typeof c.uid === 'string' &&
    !!c.family && typeof c.family.id === 'string' && Array.isArray(c.items)
}

// 读缓存；没有、损坏、版本不对、不属于该用户都返回 null
function read(storage, uid) {
  if (!uid || typeof uid !== 'string') return null
  try {
    const c = storage.get(keyOf(uid))
    if (isValid(c) && c.uid === uid) return { family: c.family, items: c.items, savedAt: c.savedAt }
    if (c) storage.remove(keyOf(uid)) // 损坏或旧版本，清掉
  } catch (e) { /* 读失败按没有缓存 */ }
  return null
}

// 写缓存；成功返回 true。family 为空（没有家庭）时不写并清掉旧缓存。
function write(storage, uid, family, items, now) {
  if (!uid || typeof uid !== 'string') return false
  try {
    if (!family || typeof family.id !== 'string' || !Array.isArray(items)) { storage.remove(keyOf(uid)); return false }
    let list = items.slice(0, MAX_ITEMS)
    let payload = { v: VERSION, uid: uid, family: family, items: list, savedAt: now || 0 }
    // shortcut: 超过大小就整体对半砍条数直到放得下，缓存只是加速首屏，丢一部分不影响正确性
    while (list.length > 0 && JSON.stringify(payload).length > MAX_BYTES) {
      list = list.slice(0, Math.floor(list.length / 2))
      payload = { v: VERSION, uid: uid, family: family, items: list, savedAt: now || 0 }
    }
    storage.set(keyOf(uid), payload)
    return true
  } catch (e) {
    return false
  }
}

function clear(storage, uid) {
  try { if (uid) storage.remove(keyOf(uid)) } catch (e) { /* 忽略 */ }
}

// 清掉所有用户的缓存（登录态失效、退出家庭时）
function clearAll(storage) {
  try { storage.keys().forEach(k => { if (k.indexOf(PREFIX) === 0) storage.remove(k) }) } catch (e) { /* 忽略 */ }
}

// 清掉除 keepUid 以外的缓存（检测到换了用户时，旧用户的缓存不留）
function clearOthers(storage, keepUid) {
  try { storage.keys().forEach(k => { if (k.indexOf(PREFIX) === 0 && k !== keyOf(keepUid)) storage.remove(k) }) } catch (e) { /* 忽略 */ }
}

module.exports = { PREFIX, MAX_ITEMS, MAX_BYTES, keyOf, wxStorage, read, write, clear, clearAll, clearOthers }
