// 运行：node tests/locations.test.js
// 存放位置（增删改、校验、被占用拒绝、跨家庭越权、未审核拒绝）、旧数据迁移幂等、新字段与照片清理。
// 用内存假 wx-server-sdk，不代表真实云数据库行为。
const assert = require('assert')
const fake = require('./fake-sdk.js')
const famLib = require('../cloudfunctions/family/lib.js')
const itmLib = require('../cloudfunctions/items/lib.js')

// ---------- 纯逻辑 ----------
const L = [{ id: 'l00000001', name: '厨房' }, { id: 'l00000002', name: 'Fridge' }]
assert.strictEqual(famLib.validateLocationName('  书房 ', L).value, '书房')
assert.strictEqual(famLib.validateLocationName('', L).ok, false)
assert.strictEqual(famLib.validateLocationName('   ', L).ok, false)
assert.strictEqual(famLib.validateLocationName(5, L).ok, false)
assert.strictEqual(famLib.validateLocationName('x'.repeat(10), L).ok, true)
assert.strictEqual(famLib.validateLocationName('x'.repeat(11), L).ok, false)
assert.strictEqual(famLib.validateLocationName('厨房', L).ok, false)                       // 重复
assert.strictEqual(famLib.validateLocationName(' fridge ', L).ok, false)                   // 忽略大小写和空格
assert.strictEqual(famLib.validateLocationName('厨房', L, 'l00000001').ok, true)           // 重命名成自己的名字不算重复
assert.strictEqual(famLib.validateLocationName('a\nb', L).ok, false)
assert.strictEqual(famLib.validateLocationId('l0123abcd'), true)
assert.strictEqual(famLib.validateLocationId('l123'), false)
assert.strictEqual(famLib.validateLocationId({ $ne: 1 }), false)
const planned = famLib.planLocations([' 冰箱 ', '冰箱', '厨房', '', null, 'x'.repeat(15), 'X'.repeat(10)])
assert.deepStrictEqual(planned.map(l => l.name), ['厨房', '卧室', '客厅', '卫生间', '阳台', '储物间', '冰箱', 'xxxxxxxxxx'])
assert.strictEqual(new Set(planned.map(l => l.id)).size, planned.length)
assert.ok(planned.every(l => famLib.validateLocationId(l.id)))
assert.strictEqual(famLib.matchLegacyLocation(' 冰箱 ', planned), planned.find(l => l.name === '冰箱').id)
assert.strictEqual(famLib.matchLegacyLocation('x'.repeat(15), planned), planned.find(l => l.name === 'xxxxxxxxxx').id)
assert.strictEqual(famLib.matchLegacyLocation('', planned), '')
assert.strictEqual(famLib.matchLegacyLocation('没有', planned), '')

const PH = id => 'cloud://env/' + id + '/a.jpg'
const base = { name: '牛奶', qty: 1, unit: '盒', expiry: '', expiryMode: 'date' }
let v = itmLib.validateItem(Object.assign({}, base, { locationId: 'l00000001', placePhoto: PH('f1'), lowStock: 2, alertDays: 7 }), 'f1', ['l00000001'])
assert.ok(v.ok && v.value.locationId === 'l00000001' && v.value.placePhoto === PH('f1') && v.value.lowStock === 2 && v.value.alertDays === 7)
v = itmLib.validateItem(base, 'f1', [])
assert.ok(v.ok && v.value.locationId === '' && v.value.placePhoto === '' && v.value.lowStock === null && v.value.alertDays === null)
const badItem = (patch, ids) => itmLib.validateItem(Object.assign({}, base, patch), 'f1', ids || ['l00000001']).ok === false
assert.ok(badItem({ locationId: 'l00000009' }))
assert.ok(badItem({ locationId: { $ne: 1 } }))
assert.ok(badItem({ placePhoto: PH('f2') }))                 // 别的家庭目录
assert.ok(badItem({ placePhoto: 'http://x/f1/a.jpg' }))
assert.ok(badItem({ lowStock: -1 }))
assert.ok(badItem({ lowStock: '2' }))
assert.ok(badItem({ alertDays: -1 }))
assert.ok(badItem({ alertDays: 1.5 }))
assert.ok(badItem({ alertDays: 99999 }))
assert.strictEqual(itmLib.validateItem(Object.assign({}, base, { alertDays: 0, lowStock: 0 }), 'f1', []).ok, true)

// ---------- 云函数流程 ----------
const T = fake.tables
const as = fake.as
const familyFn = fake.loadFn('family')
const itemsFn = fake.loadFn('items')
;['u1', 'u2', 'u3', 'u4'].forEach(id => T.users.push({ _id: id, role: 'member', status: 'approved' }))
T.users.push({ _id: 'p1', role: 'member', status: 'pending' })
const names = f => f.locations.map(l => l.name)

;(async () => {
  // 未审核用户被拒
  for (const ev of [{ action: 'addLocation', name: 'x' }, { action: 'renameLocation', id: 'l00000001', name: 'x' }, { action: 'removeLocation', id: 'l00000001' }]) {
    assert.strictEqual((await as('p1', familyFn, ev)).code, 'PENDING', ev.action)
  }
  assert.strictEqual((await as('nobody', familyFn, { action: 'addLocation', name: 'x' })).code, 'UNAUTHORIZED')
  assert.strictEqual((await as('u1', familyFn, { action: 'addLocation', name: 'x' })).code, 'NOT_IN_FAMILY')

  // 新建家庭自带预置位置
  let r = await as('u1', familyFn, { action: 'createFamily', name: '甲' })
  assert.deepStrictEqual(names(r.data), famLib.PRESET_LOCATIONS)
  const fidA = r.data.id
  const codeA = r.data.inviteCode
  r = await as('u2', familyFn, { action: 'joinFamily', inviteCode: codeA })
  assert.deepStrictEqual(names(r.data), famLib.PRESET_LOCATIONS)
  r = await as('u3', familyFn, { action: 'createFamily', name: '乙' })
  const fidB = r.data.id
  const locB = r.data.locations[0].id

  // 成员都能增改；校验长度和重复
  r = await as('u2', familyFn, { action: 'addLocation', name: ' 书房 ' })
  assert.ok(r.ok && names(r.data).slice(-1)[0] === '书房' && r.data.locations.length === 7)
  const study = r.data.locations.find(l => l.name === '书房').id
  for (const name of ['', '   ', '厨房', ' 书房', 'x'.repeat(11), 5, undefined]) {
    r = await as('u1', familyFn, { action: 'addLocation', name: name })
    assert.strictEqual(r.code, 'INVALID_INPUT', String(name))
  }
  r = await as('u1', familyFn, { action: 'renameLocation', id: study, name: '工作间' })
  assert.ok(r.ok && names(r.data).indexOf('工作间') !== -1 && names(r.data).indexOf('书房') === -1)
  assert.strictEqual((await as('u1', familyFn, { action: 'renameLocation', id: study, name: '厨房' })).code, 'INVALID_INPUT')
  assert.strictEqual((await as('u1', familyFn, { action: 'renameLocation', id: study, name: '工作间' })).ok, true)
  assert.strictEqual((await as('u1', familyFn, { action: 'renameLocation', id: 'bad', name: 'x' })).code, 'INVALID_INPUT')
  assert.strictEqual((await as('u1', familyFn, { action: 'renameLocation', id: 'l0000dead', name: 'x' })).code, 'NOT_FOUND')

  // 跨家庭：拿乙家的位置 id 来改/删/用都不行
  assert.strictEqual((await as('u1', familyFn, { action: 'renameLocation', id: locB, name: '偷改' })).code, 'NOT_FOUND')
  assert.strictEqual((await as('u1', familyFn, { action: 'removeLocation', id: locB })).code, 'NOT_FOUND')
  r = await as('u1', itemsFn, { action: 'add', item: Object.assign({}, base, { locationId: locB }) })
  assert.strictEqual(r.code, 'INVALID_INPUT')
  assert.strictEqual(T.families.find(f => f._id === fidB).locations[0].name, famLib.PRESET_LOCATIONS[0])

  // 物品使用位置；重命名不影响物品（存的是 id）；被占用的位置不能删
  r = await as('u1', itemsFn, { action: 'add', item: Object.assign({}, base, { locationId: study, lowStock: 1, alertDays: 5 }) })
  assert.ok(r.ok && r.data.locationId === study && r.data.lowStock === 1 && r.data.alertDays === 5)
  const itemId = r.data.id
  r = await as('u2', familyFn, { action: 'renameLocation', id: study, name: '书房' })
  assert.ok(r.ok)
  r = await as('u2', itemsFn, { action: 'get', id: itemId })
  assert.strictEqual(r.data.locationId, study)
  r = await as('u2', familyFn, { action: 'removeLocation', id: study })
  assert.ok(!r.ok && r.code === 'LOCATION_IN_USE' && /先把物品挪/.test(r.message))
  assert.ok(T.families.find(f => f._id === fidA).locations.some(l => l.id === study))
  // 挪走后可以删
  r = await as('u1', itemsFn, { action: 'update', id: itemId, item: Object.assign({}, base, { locationId: '' }) })
  assert.ok(r.ok && r.data.locationId === '')
  r = await as('u2', familyFn, { action: 'removeLocation', id: study })
  assert.ok(r.ok && r.data.locations.length === 6)
  // 已删位置不能再用
  assert.strictEqual((await as('u1', itemsFn, { action: 'add', item: Object.assign({}, base, { locationId: study }) })).code, 'INVALID_INPUT')
  // 位置上限
  const fullFam = T.families.find(f => f._id === fidA)
  while (fullFam.locations.length < famLib.MAX_LOCATIONS) fullFam.locations.push({ id: famLib.newLocationId(), name: 'p' + fullFam.locations.length })
  assert.strictEqual((await as('u1', familyFn, { action: 'addLocation', name: '再来一个' })).code, 'INVALID_INPUT')
  fullFam.locations.length = 6

  // 照片清理：两张照片分别更换/删除时旧文件被清理；删除物品两张都清理
  fake.deleted.length = 0
  const P1 = PH(fidA).replace('a.jpg', 'p1.jpg'), P2 = PH(fidA).replace('a.jpg', 'p2.jpg'), P3 = PH(fidA).replace('a.jpg', 'p3.jpg')
  r = await as('u1', itemsFn, { action: 'add', item: Object.assign({}, base, { photo: P1, placePhoto: P2 }) })
  const pid = r.data.id
  assert.strictEqual(r.data.placePhoto, P2)
  r = await as('u1', itemsFn, { action: 'update', id: pid, item: Object.assign({}, base, { photo: P1, placePhoto: P3 }) })
  assert.deepStrictEqual(fake.deleted, [P2])                       // 只清理换掉的位置照片
  r = await as('u1', itemsFn, { action: 'update', id: pid, item: Object.assign({}, base, { photo: P1, placePhoto: '' }) })
  assert.deepStrictEqual(fake.deleted, [P2, P3])                   // 删除位置照片
  r = await as('u1', itemsFn, { action: 'update', id: pid, item: Object.assign({}, base, { photo: P1, placePhoto: P2 }) })
  fake.deleted.length = 0
  assert.ok((await as('u1', itemsFn, { action: 'remove', id: pid })).ok)
  assert.deepStrictEqual(fake.deleted.sort(), [P1, P2].sort())
  assert.strictEqual((await as('u1', itemsFn, { action: 'add', item: Object.assign({}, base, { placePhoto: PH(fidB) }) })).code, 'INVALID_INPUT')
  // 最后一个成员退出时两种照片都清理
  r = await as('u1', itemsFn, { action: 'add', item: Object.assign({}, base, { photo: P1, placePhoto: P2 }) })
  fake.deleted.length = 0
  await as('u1', familyFn, { action: 'leaveFamily' })
  await as('u2', familyFn, { action: 'leaveFamily' })
  assert.deepStrictEqual(fake.deleted.sort(), [P1, P2].sort())

  // ---------- 旧数据迁移：老家庭没有 locations，物品带自由文本 location ----------
  T.families.push({ _id: 'fOld', name: '老家庭', inviteCode: 'OLDOLD', members: ['u1'], createdAt: 1 })
  const legacy = ['冰箱', ' 冰箱 ', '厨房', '', '客厅', 'x'.repeat(15)]
  legacy.forEach((loc, i) => T.items.push({ _id: 'old' + i, familyId: 'fOld', name: 'n' + i, qty: 1, unit: '个', location: loc, photo: '', createdAt: 5 }))
  T.items.push({ _id: 'oldNoLoc', familyId: 'fOld', name: '无位置字段', qty: 1, unit: '个' })
  r = await as('u1', familyFn, { action: 'getMyFamily' })
  assert.ok(r.ok)
  const loc = r.data.locations
  const nameOf = id => (loc.find(l => l.id === id) || {}).name
  assert.deepStrictEqual(loc.map(l => l.name), ['厨房', '卧室', '客厅', '卫生间', '阳台', '储物间', '冰箱', 'xxxxxxxxxx'])   // 预置 + 不重复的旧文本
  assert.strictEqual(T.families.find(f => f._id === 'fOld').locationsMigrated, true)
  r = await as('u1', itemsFn, { action: 'list' })
  const byName = {}
  r.data.forEach(i => { byName[i.name] = i })
  assert.strictEqual(nameOf(byName.n0.locationId), '冰箱')
  assert.strictEqual(nameOf(byName.n1.locationId), '冰箱')       // 带空格的同一个位置
  assert.strictEqual(nameOf(byName.n2.locationId), '厨房')       // 与预置位置合并，不重复
  assert.strictEqual(byName.n3.locationId, '')                    // 空文本 -> 未设置
  assert.strictEqual(nameOf(byName.n4.locationId), '客厅')
  assert.strictEqual(nameOf(byName.n5.locationId), 'xxxxxxxxxx')  // 超长被截断
  // 旧物品没有新字段：读取时给安全默认值，且不返回旧 location 文本
  const nb = byName['无位置字段']
  assert.deepStrictEqual([nb.locationId, nb.placePhoto, nb.lowStock, nb.alertDays], ['', '', null, null])
  assert.ok(r.data.every(i => !('location' in i)))
  assert.ok(T.items.filter(i => i.familyId === 'fOld').every(i => !('location' in i)))      // 旧文本字段已移除
  // 幂等：再次读取、再次强制迁移都不产生重复位置，物品指向不变
  const snapshot = JSON.stringify([T.families.find(f => f._id === 'fOld').locations, T.items.filter(i => i.familyId === 'fOld')])
  await as('u1', familyFn, { action: 'getMyFamily' })
  T.families.find(f => f._id === 'fOld').locationsMigrated = false    // 模拟「标记没写成功」的中断
  await as('u1', familyFn, { action: 'getMyFamily' })
  assert.strictEqual(JSON.stringify([T.families.find(f => f._id === 'fOld').locations, T.items.filter(i => i.familyId === 'fOld')]), snapshot)
  assert.strictEqual(T.families.find(f => f._id === 'fOld').locationsMigrated, true)

  // 中断恢复：locations 已写入、物品只迁了一部分
  T.families.push({ _id: 'fMid', name: '半途', inviteCode: 'MIDMID', members: ['u2'], createdAt: 1 })
  T.items.push({ _id: 'm0', familyId: 'fMid', name: 'a', qty: 1, unit: '个', location: '冰箱' })
  T.items.push({ _id: 'm1', familyId: 'fMid', name: 'b', qty: 1, unit: '个', location: '冰箱' })
  const midLocs = famLib.planLocations(['冰箱'])
  T.families.find(f => f._id === 'fMid').locations = midLocs
  const fridge = midLocs.find(l => l.name === '冰箱').id
  delete T.items.find(i => i._id === 'm0').location
  T.items.find(i => i._id === 'm0').locationId = fridge             // m0 已迁移
  r = await as('u2', familyFn, { action: 'getMyFamily' })
  assert.strictEqual(r.data.locations.length, midLocs.length)       // 没有重复位置
  assert.strictEqual(T.items.find(i => i._id === 'm1').locationId, fridge)

  // 并发首次读取同一个老家庭：只有一份位置列表
  T.families.push({ _id: 'fRace', name: '并发', inviteCode: 'RACERA', members: ['u4'], createdAt: 1 })
  T.items.push({ _id: 'r0', familyId: 'fRace', name: 'a', qty: 1, unit: '个', location: '阳台2' })
  await Promise.all([as('u4', familyFn, { action: 'getMyFamily' }), as('u4', familyFn, { action: 'getMyFamily' })])
  const raceFam = T.families.find(f => f._id === 'fRace')
  assert.strictEqual(raceFam.locations.filter(l => l.name === '阳台2').length, 1)
  assert.strictEqual(raceFam.locations.find(l => l.id === T.items.find(i => i._id === 'r0').locationId).name, '阳台2')

  console.log('locations.test.js: all assertions passed')
})().catch(e => { console.error(e); process.exit(1) })
