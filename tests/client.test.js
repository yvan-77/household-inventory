// 运行：node tests/client.test.js
// 小程序端新增的纯逻辑与用假 wx 对象驱动的流程：api.js、migrate.js、store.buildBackup。
const assert = require('assert')
const store = require('../utils/store.js')
const api = require('../utils/api.js')
const migrate = require('../utils/migrate.js')
const itemsLib = require('../cloudfunctions/items/lib.js')

// 照片路径：familyId/时间戳-随机串.扩展名
assert.strictEqual(api.buildPhotoPath('f1', 1700000000000, 'ab12cd', 'wxfile://tmp_x.JPG'), 'f1/1700000000000-ab12cd.jpg')
assert.strictEqual(api.buildPhotoPath('f1', 1, 'r', 'http://tmp/abc'), 'f1/1-r.jpg')
assert.strictEqual(api.buildPhotoPath('f1', 1, 'r', ''), 'f1/1-r.jpg')

assert.strictEqual(api.buildAvatarPath(1700000000000, 'ab12cd', 'wxfile://tmp.PNG'), 'avatars/1700000000000-ab12cd.png')
assert.strictEqual(api.buildAvatarPath(1, 'r', ''), 'avatars/1-r.jpg')
assert.strictEqual(store.formatTime(new Date(2025, 0, 2, 3, 4).getTime()), '2025-01-02 03:04')
assert.strictEqual(store.formatTime(0), '')

// 备份格式
const b = store.buildBackup({ name: '张家' }, [{ id: 'a', name: '牛奶' }], Date.UTC(2025, 0, 2, 3, 4, 5))
assert.strictEqual(b.version, 4)
assert.strictEqual(b.exportedAt, '2025-01-02T03:04:05.000Z')
assert.strictEqual(b.family.name, '张家')
assert.strictEqual(b.items.length, 1)
assert.strictEqual(JSON.parse(JSON.stringify(b)).items[0].name, '牛奶')

// 上传前压缩参数：质量 60；宽度超过 1280 才指定缩放宽度，小图不放大
assert.deepStrictEqual(api.compressOptions({ width: 4000, height: 3000 }), { quality: 60, compressedWidth: 1280 })
assert.deepStrictEqual(api.compressOptions({ width: 1280 }), { quality: 60 })
assert.deepStrictEqual(api.compressOptions({ width: 800 }), { quality: 60 })
assert.deepStrictEqual(api.compressOptions(null), { quality: 60 })

// v1 数据 -> 云端字段：结果必须通过云函数的校验
const v1 = { id: 'i1', createdAt: 1, updatedAt: 2, photo: 'wxfile://x.jpg', name: ' 酱油 ', location: '厨房柜', qty: 2, unit: '瓶',
  buyDate: '2025-01-01', price: 12.5, platform: '盒马', note: '', expiry: '2026-01-01', expiryMode: 'date', produceDate: '', shelfDays: null }
const c = migrate.toCloudItem(v1, 'l0000abcd')
assert.strictEqual('id' in c, false)
assert.strictEqual('photo' in c, false)
assert.strictEqual(c.name, '酱油')
assert.strictEqual('location' in c, false)
assert.deepStrictEqual([c.locationId, c.placePhoto, c.lowStock, c.alertDays], ['l0000abcd', '', null, null])
assert.strictEqual(itemsLib.validateItem(c, 'f1', ['l0000abcd']).ok, true)
const odd = migrate.toCloudItem({ name: 'x', qty: '3', price: '', shelfDays: '30', expiryMode: 'produce', produceDate: '2025-01-01' })
assert.strictEqual(odd.qty, 3)
assert.strictEqual(odd.price, '')
assert.strictEqual(odd.shelfDays, 30)
assert.strictEqual(itemsLib.validateItem(odd, 'f1').ok, true)
assert.strictEqual(migrate.toCloudItem({ name: 'x', price: null, shelfDays: 1.5 }).shelfDays, null)
assert.deepStrictEqual(migrate.pendingItems([{ id: 'a' }, { id: 'b' }, {}], ['a']).map(x => x.id), ['b'])

// importAll：用假 wx 存储和假 api 跑流程
const storage = {}
global.wx = {
  getStorageSync: k => storage[k],
  setStorageSync: (k, v) => { storage[k] = JSON.parse(JSON.stringify(v)) },
  removeStorageSync: k => { delete storage[k] }
}
const legacy = [
  { id: 'a', name: 'A', qty: 1, photo: 'wxfile://a.jpg', location: '厨房' },          // 已有同名位置
  { id: 'b', name: 'B', qty: 1, photo: '', location: ' 冰箱 ' },                       // 新位置
  { id: 'c', name: 'C', qty: 1, photo: 'wxfile://missing.jpg', location: '冰箱' }     // 复用刚建的
]
let failName = 'B'
const added = [], deletedFiles = [], addedLocations = []
const family = { id: 'f1', locations: [{ id: 'l0000aaaa', name: '厨房' }] }
const fakeApi = {
  addLocation: name => { addedLocations.push(name); family.locations = family.locations.concat({ id: 'l0000bbbb', name: name }); return Promise.resolve(family) },
  uploadPhoto: (fid, p) => p.indexOf('missing') !== -1 ? Promise.reject(new Error('no file')) : Promise.resolve('cloud://env/' + fid + '/up.jpg'),
  add: item => item.name === failName ? Promise.reject(new Error('boom')) : (added.push(item), Promise.resolve(item)),
  deleteFile: f => deletedFiles.push(f)
}
storage.items = legacy
assert.strictEqual(migrate.pendingCount(), 3)

;(async () => {
  const progress = []
  // 第一轮：B 失败 -> 不删除本地数据，A、C 记为已迁移
  let r = await migrate.importAll(fakeApi, family, (d, t) => progress.push([d, t]))
  assert.deepStrictEqual([r.total, r.imported, r.failed, r.photoFailed], [3, 2, 1, 1])
  assert.deepStrictEqual(addedLocations, ['冰箱'])                     // 只新建一次
  assert.strictEqual(added[0].locationId, 'l0000aaaa')
  assert.strictEqual(r.locations.length, 2)
  assert.deepStrictEqual(progress, [[1, 3], [2, 3], [3, 3]])
  assert.ok(storage.items && !storage.items_v1_backup)
  assert.deepStrictEqual(storage.items_v1_migrated, ['a', 'c'])
  assert.strictEqual(migrate.pendingCount(), 1)
  assert.strictEqual(added.length, 2)
  assert.strictEqual(added[0].photo, 'cloud://env/f1/up.jpg')
  assert.strictEqual(added[1].photo, '')                       // 本地照片丢失：物品仍导入
  assert.deepStrictEqual(deletedFiles, [''])                    // 失败项没有已上传照片可清理

  // 第二轮：只重试 B；成功后留备份并移除原数据，且不重复导入 A、C
  failName = ''
  r = await migrate.importAll(fakeApi, family)
  assert.deepStrictEqual([r.total, r.imported, r.failed, r.photoFailed], [1, 1, 0, 0])
  assert.strictEqual(added[2].locationId, 'l0000bbbb')                 // 第二轮复用已建的位置
  assert.strictEqual(added.length, 3)
  assert.strictEqual(storage.items, undefined)
  assert.strictEqual(storage.items_v1_migrated, undefined)
  assert.strictEqual(storage.items_v1_backup.length, 3)
  assert.strictEqual(migrate.pendingCount(), 0)

  // 上传前压缩：大图指定宽度，压缩后的临时路径才上传；压缩失败退回原图
  const calls = []
  global.wx.getImageInfo = o => o.success({ width: 3000, height: 2000 })
  global.wx.compressImage = o => { calls.push(o); o.success({ tempFilePath: 'wxfile://small.jpg' }) }
  global.wx.cloud = { uploadFile: o => { calls.push({ uploaded: o.filePath, cloudPath: o.cloudPath }); o.success({ fileID: 'cloud://e/' + o.cloudPath }) } }
  assert.ok((await api.uploadPhoto('f1', 'wxfile://big.jpg')).indexOf('cloud://e/f1/') === 0)
  assert.deepStrictEqual([calls[0].quality, calls[0].compressedWidth, calls[0].src], [60, 1280, 'wxfile://big.jpg'])
  assert.strictEqual(calls[1].uploaded, 'wxfile://small.jpg')
  global.wx.compressImage = o => o.fail({ errMsg: 'fail' })
  await api.uploadPhoto('f1', 'wxfile://orig.jpg')
  assert.strictEqual(calls[calls.length - 1].uploaded, 'wxfile://orig.jpg')
  global.wx.getImageInfo = o => o.fail({})
  global.wx.compressImage = o => { calls.push(o); o.success({ tempFilePath: 'wxfile://s2.jpg' }) }
  await api.uploadPhoto('f1', 'wxfile://x.jpg')
  assert.strictEqual(calls[calls.length - 2].compressedWidth, undefined)   // 取不到尺寸只压质量

  // api.call：ok / 业务错误 / 调用失败
  global.wx.cloud = { uploadFile: global.wx.cloud.uploadFile, callFunction: o => o.name === 'down' ? o.fail({ errMsg: 'cloud.callFunction:fail' }) : o.success({ result: o.data.ok ? { ok: true, data: 7 } : { ok: false, code: 'X', message: '不行' } }) }
  assert.strictEqual(await api.call('items', { ok: true }), 7)
  await assert.rejects(api.call('items', { ok: false }), e => e.code === 'X' && e.message === '不行')
  await assert.rejects(api.call('down', {}), e => e.code === 'CALL_FAILED' && /已部署/.test(e.message))

  // 登录态错误码：非 auth 函数统一跳登录页，auth 函数不跳；已在登录页不重复跳；业务错误不跳
  const jumps = []
  let route = 'pages/index/index'
  global.getCurrentPages = () => [{ route: route }]
  global.wx.reLaunch = o => jumps.push(o.url)
  global.wx.cloud.callFunction = o => o.success({ result: { ok: false, code: o.data.code, message: 'm' } })
  for (const code of ['UNAUTHORIZED', 'PENDING', 'DISABLED']) {
    await assert.rejects(api.call('items', { code: code }), e => e.code === code)
  }
  assert.deepStrictEqual(jumps, ['/pages/login/login', '/pages/login/login', '/pages/login/login'])
  await assert.rejects(api.call('auth', { code: 'PENDING' }))
  await assert.rejects(api.call('admin', { code: 'FORBIDDEN' }))
  await assert.rejects(api.call('family', { code: 'INVALID_INPUT' }))
  assert.strictEqual(jumps.length, 3)
  route = 'pages/login/login'
  await assert.rejects(api.call('items', { code: 'PENDING' }))
  assert.strictEqual(jumps.length, 3)

  // 登录态错误码会清掉首页缓存；退出家庭成功后也清；其他错误码不清
  const store2 = { 'inv_cache_v1:u1': { x: 1 }, items: [1] }
  global.wx.getStorageInfoSync = () => ({ keys: Object.keys(store2) })
  global.wx.removeStorageSync = k => { delete store2[k] }
  global.wx.cloud.callFunction = o => o.success({ result: o.data.code ? { ok: false, code: o.data.code, message: 'm' } : { ok: true, data: 1 } })
  await assert.rejects(api.call('items', { code: 'INVALID_INPUT' }))
  assert.ok('inv_cache_v1:u1' in store2)
  await assert.rejects(api.call('items', { code: 'DISABLED' }))
  assert.deepStrictEqual(Object.keys(store2), ['items'])                 // v1 本地数据不受影响
  store2['inv_cache_v1:u1'] = { x: 1 }
  assert.strictEqual(await api.leaveFamily(), 1)
  assert.deepStrictEqual(Object.keys(store2), ['items'])

  console.log('client.test.js: all assertions passed')
})().catch(e => { console.error(e); process.exit(1) })
