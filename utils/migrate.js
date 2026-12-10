// v1 本地数据 -> 云端 的迁移。
// v1 把物品存在本地存储 'items'，照片是本地文件路径。导入时逐条上传，
// 全部成功后把原数据复制到 'items_v1_backup' 再移除 'items'（不直接删除）；
// 有失败时保留 'items'，已成功的 id 记在 'items_v1_migrated'，重试不会重复导入。

const KEY = 'items'
const BACKUP_KEY = 'items_v1_backup'
const DONE_KEY = 'items_v1_migrated'

// ---------- 纯逻辑 ----------

// v1 物品 -> 云端 add 接口的字段（不含 photo）；丢弃 id/createdAt/updatedAt/本地照片路径。
// v1 的位置是自由文本，由调用方解析成 locationId 传进来；新字段给安全默认值。
function toCloudItem(it, locationId) {
  const days = Number(it.shelfDays)
  return {
    name: String(it.name == null ? '' : it.name).trim(),
    locationId: locationId || '',
    placePhoto: '',
    lowStock: null,
    alertDays: null,
    qty: Number(it.qty) || 0,
    unit: String(it.unit || '个'),
    buyDate: it.buyDate || '',
    price: it.price === '' || it.price == null || isNaN(Number(it.price)) ? '' : Number(it.price),
    platform: String(it.platform || ''),
    note: String(it.note || ''),
    expiry: it.expiry || '',
    expiryMode: it.expiryMode === 'produce' ? 'produce' : 'date',
    produceDate: it.produceDate || '',
    shelfDays: Number.isInteger(days) && days > 0 ? days : null
  }
}

function pendingItems(all, doneIds) {
  const done = {}
  ;(doneIds || []).forEach(id => { done[id] = 1 })
  return all.filter(it => it && it.id && !done[it.id])
}

// 位置文本去首尾空格、截到 10 个字（与云函数的位置名规则一致），忽略大小写比较
const LOCATION_NAME_MAX = 10
const cleanName = t => String(t || '').trim().slice(0, LOCATION_NAME_MAX).trim()
const findLocation = (locations, text) => {
  const k = cleanName(text).toLowerCase()
  return k ? (locations || []).find(l => l.name.toLowerCase() === k) : null
}

// ---------- 存储 ----------

function read(key) {
  try { return wx.getStorageSync(key) || [] } catch (e) { return [] }
}

function pendingCount() {
  return pendingItems(read(KEY), read(DONE_KEY)).length
}

// 导入到云端。api 由调用方传入（避免循环依赖）；onProgress(done, total)。
// 返回 Promise<{ total, imported, failed, photoFailed }>
function importAll(api, family, onProgress) {
  const familyId = family.id
  let locations = family.locations || []
  const all = read(KEY)
  const todo = pendingItems(all, read(DONE_KEY))
  const result = { total: todo.length, imported: 0, failed: 0, photoFailed: 0 }

  // v1 的位置文本 -> locationId：已有同名位置就用，没有就新建；新建失败（名称非法、超上限）则该物品不设位置
  function resolveLocation(text) {
    const hit = findLocation(locations, text)
    if (hit) return Promise.resolve(hit.id)
    const name = cleanName(text)
    if (!name) return Promise.resolve('')
    return api.addLocation(name).then(f => {
      locations = f.locations
      const made = findLocation(locations, name)
      return made ? made.id : ''
    }, () => '')
  }

  function one(it) {
    // 本地照片丢失或上传失败时，物品仍导入（不带照片），计入 photoFailed；原数据保留在本地备份里
    const photo = it.photo ? api.uploadPhoto(familyId, it.photo).catch(() => { result.photoFailed++; return '' }) : Promise.resolve('')
    return Promise.all([photo, resolveLocation(it.location)]).then(r => api.add(Object.assign(toCloudItem(it, r[1]), { photo: r[0] })).catch(e => {
      api.deleteFile(r[0])
      throw e
    }))
  }

  return todo.reduce((p, it, i) => p.then(() => one(it).then(() => {
    result.imported++
    wx.setStorageSync(DONE_KEY, read(DONE_KEY).concat(it.id))
  }, () => { result.failed++ }).then(() => { if (onProgress) onProgress(i + 1, todo.length) })), Promise.resolve())
    .then(() => {
      if (result.failed === 0) {
        wx.setStorageSync(BACKUP_KEY, all)
        wx.removeStorageSync(KEY)
        wx.removeStorageSync(DONE_KEY)
      }
      result.locations = locations // 导入过程中新建的位置，调用方可据此刷新缓存
      return result
    })
}

module.exports = { toCloudItem, pendingItems, pendingCount, importAll }
