// 云端数据层：封装云函数调用和照片上传。页面只通过本文件和 utils/store.js（纯逻辑）工作。
// wx 只在函数体内引用，模块本身可被 node 加载（见 tests/api.test.js）。

const cache = require('./cache.js')

function apiError(code, message) {
  const e = new Error(message || '请求失败')
  e.code = code
  return e
}

// 登录态不可用（未登录 / 待审核 / 已禁用）的错误码，与 cloudfunctions/*/access.js 的 AUTH_FAIL_CODES 一致
const AUTH_FAIL_CODES = ['UNAUTHORIZED', 'PENDING', 'DISABLED']
const LOGIN_PAGE = 'pages/login/login'

// 统一跳回登录页，已经在登录页则不动
function goLogin() {
  const pages = getCurrentPages()
  const cur = pages[pages.length - 1]
  if (cur && cur.route === LOGIN_PAGE) return
  wx.reLaunch({ url: '/' + LOGIN_PAGE })
}

// 调用云函数；云函数返回 { ok, data } 或 { ok:false, code, message }。
// auth 函数的错误由登录页自己处理，其余函数收到登录态错误码时统一跳回登录页。
function call(name, data) {
  return new Promise((resolve, reject) => {
    wx.cloud.callFunction({
      name: name,
      data: data,
      success(res) {
        const r = res.result || {}
        if (r.ok) resolve(r.data)
        else {
          if (name !== 'auth' && AUTH_FAIL_CODES.indexOf(r.code) !== -1) {
            cache.clearAll(cache.wxStorage()) // 登录态失效：被禁用/未审核的用户不能再看到缓存数据
            goLogin()
          }
          reject(apiError(r.code, r.message))
        }
      },
      fail(err) {
        reject(apiError('CALL_FAILED', '云函数调用失败，请确认已部署（' + ((err && err.errMsg) || '未知错误') + '）'))
      }
    })
  })
}

const fam = (action, extra) => call('family', Object.assign({ action: action }, extra))
const itm = (action, extra) => call('items', Object.assign({ action: action }, extra))

// ---------- 登录与用户管理 ----------
const auth = (action, extra) => call('auth', Object.assign({ action: action }, extra))
const login = () => auth('login')
const getMe = () => auth('getMe')
const updateProfile = profile => auth('updateProfile', profile)
const listUsers = () => call('admin', { action: 'listUsers' })
const setStatus = (id, status) => call('admin', { action: 'setStatus', id: id, status: status })

// ---------- 家庭 ----------
const getMyFamily = () => fam('getMyFamily')
const createFamily = name => fam('createFamily', { name: name })
const joinFamily = inviteCode => fam('joinFamily', { inviteCode: inviteCode })
const leaveFamily = () => fam('leaveFamily').then(r => { cache.clearAll(cache.wxStorage()); return r })
// 存放位置（家庭共用，成员都能改）。返回更新后的家庭信息（含 locations）
const addLocation = name => fam('addLocation', { name: name })
const renameLocation = (id, name) => fam('renameLocation', { id: id, name: name })
const removeLocation = id => fam('removeLocation', { id: id })
// 物品分类（同样家庭共用，成员都能改）。返回更新后的家庭信息（含 categories）
const addCategory = name => fam('addCategory', { name: name })
const renameCategory = (id, name) => fam('renameCategory', { id: id, name: name })
const removeCategory = id => fam('removeCategory', { id: id })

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

function buildAvatarPath(now, rand, filePath) {
  const m = /\.([A-Za-z0-9]{2,5})$/.exec(filePath || '')
  return 'avatars/' + now + '-' + rand + '.' + (m ? m[1].toLowerCase() : 'jpg')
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

// 上传前压缩：JPEG 质量 60，长边超过 1280px 时按宽度等比缩到 1280（本来就小的不放大）。
// 用 wx.compressImage（原生压缩，不占用 canvas 和内存）；quality 只对 jpg 生效，png 等格式可能不变小。
// 压缩失败（旧基础库、格式不支持）退回原图继续上传，不让保存失败。
const PHOTO_MAX_WIDTH = 1280
const PHOTO_QUALITY = 60

function compressOptions(info) {
  const o = { quality: PHOTO_QUALITY }
  if (info && info.width > PHOTO_MAX_WIDTH) o.compressedWidth = PHOTO_MAX_WIDTH
  return o
}

function compressPhoto(filePath) {
  return new Promise(resolve => {
    wx.getImageInfo({
      src: filePath,
      success: info => run(info),
      fail: () => run(null)
    })
    function run(info) {
      wx.compressImage(Object.assign({
        src: filePath,
        success: r => resolve(r.tempFilePath || filePath),
        fail: () => resolve(filePath)
      }, compressOptions(info)))
    }
  })
}

// 压缩后上传到云存储，返回 fileID。物品照片和放置位置照片都走这里。
function uploadPhoto(familyId, filePath) {
  const rand = Math.random().toString(36).slice(2, 8)
  return compressPhoto(filePath).then(path => new Promise((resolve, reject) => {
    wx.cloud.uploadFile({
      cloudPath: buildPhotoPath(familyId, Date.now(), rand, path),
      filePath: path,
      success: res => resolve(res.fileID),
      fail: err => reject(apiError('UPLOAD_FAILED', '照片上传失败：' + ((err && err.errMsg) || '')))
    })
  }))
}

// 头像传到云存储 avatars/ 目录
function uploadAvatar(filePath) {
  const rand = Math.random().toString(36).slice(2, 8)
  return new Promise((resolve, reject) => {
    wx.cloud.uploadFile({
      cloudPath: buildAvatarPath(Date.now(), rand, filePath),
      filePath: filePath,
      success: res => resolve(res.fileID),
      fail: err => reject(apiError('UPLOAD_FAILED', '头像上传失败：' + ((err && err.errMsg) || '')))
    })
  })
}

// 尽力删除云端文件，失败忽略（用于保存失败后清理刚上传的照片）
function deleteFile(fileID) {
  if (fileID) wx.cloud.deleteFile({ fileList: [fileID], fail() {} })
}

module.exports = {
  call, buildPhotoPath, buildAvatarPath, compressOptions, PHOTO_MAX_WIDTH, PHOTO_QUALITY, AUTH_FAIL_CODES,
  login, getMe, updateProfile, listUsers, setStatus, uploadAvatar,
  getMyFamily, createFamily, joinFamily, leaveFamily, addLocation, renameLocation, removeLocation, addCategory, renameCategory, removeCategory,
  list, get, add, update, remove, adjustQuantity,
  pickPhoto, uploadPhoto, deleteFile
}
