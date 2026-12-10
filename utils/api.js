// 云端数据层：封装云函数调用和照片上传。页面只通过本文件和 utils/store.js（纯逻辑）工作。
// wx 只在函数体内引用，模块本身可被 node 加载（见 tests/api.test.js）。

function apiError(code, message) {
  const e = new Error(message || '请求失败')
  e.code = code
  return e
}

// 调用云函数；云函数返回 { ok, data } 或 { ok:false, code, message }
function call(name, data) {
  return new Promise((resolve, reject) => {
    wx.cloud.callFunction({
      name: name,
      data: data,
      success(res) {
        const r = res.result || {}
        if (r.ok) resolve(r.data)
        else reject(apiError(r.code, r.message))
      },
      fail(err) {
        reject(apiError('CALL_FAILED', '云函数调用失败，请确认已部署（' + ((err && err.errMsg) || '未知错误') + '）'))
      }
    })
  })
}

const fam = (action, extra) => call('family', Object.assign({ action: action }, extra))
const itm = (action, extra) => call('items', Object.assign({ action: action }, extra))

// ---------- 家庭 ----------
const getMyFamily = () => fam('getMyFamily')
const createFamily = name => fam('createFamily', { name: name })
const joinFamily = inviteCode => fam('joinFamily', { inviteCode: inviteCode })
const leaveFamily = () => fam('leaveFamily')

// ---------- 物品 ----------
const list = () => itm('list')
const get = id => itm('get', { id: id })
const add = item => itm('add', { item: item })
const update = (id, item) => itm('update', { id: id, item: item })
const remove = id => itm('remove', { id: id })
const adjustQuantity = (id, delta) => itm('adjustQuantity', { id: id, delta: delta })

// ---------- 照片 ----------

// 云存储路径：familyId/时间戳-随机串.扩展名（云函数据此校验照片属于本家庭）
function buildPhotoPath(familyId, now, rand, filePath) {
  const m = /\.([A-Za-z0-9]{2,5})$/.exec(filePath || '')
  return familyId + '/' + now + '-' + rand + '.' + (m ? m[1].toLowerCase() : 'jpg')
}

// 选图（压缩），返回临时路径；用户取消返回 null。上传在保存物品时才做。
function pickPhoto() {
  return new Promise((resolve, reject) => {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: res => resolve(res.tempFiles[0].tempFilePath),
      fail(err) {
        if (/cancel/.test((err && err.errMsg) || '')) resolve(null)
        else reject(err)
      }
    })
  })
}

// 上传到云存储，返回 fileID
function uploadPhoto(familyId, filePath) {
  const rand = Math.random().toString(36).slice(2, 8)
  return new Promise((resolve, reject) => {
    wx.cloud.uploadFile({
      cloudPath: buildPhotoPath(familyId, Date.now(), rand, filePath),
      filePath: filePath,
      success: res => resolve(res.fileID),
      fail: err => reject(apiError('UPLOAD_FAILED', '照片上传失败：' + ((err && err.errMsg) || '')))
    })
  })
}

// 尽力删除云端文件，失败忽略（用于保存失败后清理刚上传的照片）
function deleteFile(fileID) {
  if (fileID) wx.cloud.deleteFile({ fileList: [fileID], fail() {} })
}

module.exports = {
  call, buildPhotoPath,
  getMyFamily, createFamily, joinFamily, leaveFamily,
  list, get, add, update, remove, adjustQuantity,
  pickPhoto, uploadPhoto, deleteFile
}
