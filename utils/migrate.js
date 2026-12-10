// v1 本地数据 -> 云端 的迁移。
// v1 把物品存在本地存储 'items'，照片是本地文件路径。导入时逐条上传，
// 全部成功后把原数据复制到 'items_v1_backup' 再移除 'items'（不直接删除）；
// 有失败时保留 'items'，已成功的 id 记在 'items_v1_migrated'，重试不会重复导入。

const KEY = 'items'
const BACKUP_KEY = 'items_v1_backup'
const DONE_KEY = 'items_v1_migrated'

// ---------- 纯逻辑 ----------

// v1 物品 -> 云端 add 接口的字段（不含 photo）；丢弃 id/createdAt/updatedAt/本地照片路径
function toCloudItem(it) {
  const days = Number(it.shelfDays)
  return {
    name: String(it.name == null ? '' : it.name).trim(),
    location: String(it.location || ''),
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

// ---------- 存储 ----------

function read(key) {
  try { return wx.getStorageSync(key) || [] } catch (e) { return [] }
}

function pendingCount() {
  return pendingItems(read(KEY), read(DONE_KEY)).length
}

// 导入到云端。api 由调用方传入（避免循环依赖）；onProgress(done, total)。
// 返回 Promise<{ total, imported, failed, photoFailed }>
function importAll(api, familyId, onProgress) {
  const all = read(KEY)
  const todo = pendingItems(all, read(DONE_KEY))
  const result = { total: todo.length, imported: 0, failed: 0, photoFailed: 0 }

  function one(it) {
    // 本地照片丢失或上传失败时，物品仍导入（不带照片），计入 photoFailed；原数据保留在本地备份里
    const photo = it.photo ? api.uploadPhoto(familyId, it.photo).catch(() => { result.photoFailed++; return '' }) : Promise.resolve('')
    return photo.then(fileID => api.add(Object.assign(toCloudItem(it), { photo: fileID })).catch(e => {
      api.deleteFile(fileID)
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
      return result
    })
}

module.exports = { toCloudItem, pendingItems, pendingCount, importAll }
