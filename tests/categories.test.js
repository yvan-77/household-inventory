// 运行：node tests/categories.test.js
// 物品分类：预置、增删改与非法输入、重名与上限、被占用拒绝、跨家庭越权、未审核拒绝、老家庭补预置分类（幂等、并发）、物品读写。
// 用内存假 wx-server-sdk，不代表真实云数据库行为。
const assert = require('assert')
const fake = require('./fake-sdk.js')
const famLib = require('../cloudfunctions/family/lib.js')
const itmLib = require('../cloudfunctions/items/lib.js')

// ---------- 纯逻辑 ----------
const C = [{ id: 'c00000001', name: '药品', key: 'medicine' }]
assert.strictEqual(famLib.validateCategoryName(' 零食 ', C).value, '零食')
assert.strictEqual(famLib.validateCategoryName('', C).message, '请填写分类名称')
assert.strictEqual(famLib.validateCategoryName('x'.repeat(11), C).ok, false)
assert.strictEqual(famLib.validateCategoryName('x'.repeat(10), C).ok, true)
assert.strictEqual(famLib.validateCategoryName(' 药品 ', C).ok, false)            // 重名
assert.strictEqual(famLib.validateCategoryName('药品', C, 'c00000001').ok, true)
assert.strictEqual(famLib.validateCategoryName({}, C).ok, false)
assert.strictEqual(famLib.validateCategoryId('c0123abcd'), true)
assert.strictEqual(famLib.validateCategoryId('l0123abcd'), false)                // 不能拿位置 id 当分类 id
assert.strictEqual(famLib.validateCategoryId({ $ne: 1 }), false)
const presets = famLib.presetCategories()
assert.deepStrictEqual(presets.map(c => c.name), ['食物饮品', '厨房用品', '药品', '日用品', '护肤', '宠物', '其他'])
assert.deepStrictEqual(presets.map(c => c.key), ['food', 'kitchen', 'medicine', 'daily', 'skincare', 'pet', 'other'])
assert.ok(presets.every(c => famLib.validateCategoryId(c.id)) && new Set(presets.map(c => c.id)).size === 7)
assert.strictEqual(famLib.MAX_CATEGORIES, 20)

const base = { name: '牛奶', qty: 1, unit: '盒', expiry: '', expiryMode: 'date' }
const okItem = (cid, ids) => itmLib.validateItem(Object.assign({}, base, { categoryId: cid }), 'f1', [], ids)
assert.strictEqual(okItem('cabcdef01', ['cabcdef01']).value.categoryId, 'cabcdef01')
assert.strictEqual(okItem('', []).value.categoryId, '')
assert.strictEqual(okItem(undefined, []).value.categoryId, '')
assert.strictEqual(okItem('cabcdef01', ['cother001']).ok, false)
assert.strictEqual(okItem('cabcdef01', undefined).ok, false)
assert.strictEqual(okItem({ $ne: 1 }, ['cabcdef01']).ok, false)

// ---------- 云函数流程 ----------
const T = fake.tables
const as = fake.as
const familyFn = fake.loadFn('family')
const itemsFn = fake.loadFn('items')
;['u1', 'u2', 'u3', 'u4', 'u5'].forEach(id => T.users.push({ _id: id, role: 'member', status: 'approved' }))
T.users.push({ _id: 'p1', role: 'member', status: 'pending' }, { _id: 'd1', role: 'member', status: 'disabled' })
const names = f => f.categories.map(c => c.name)

;(async () => {
  // 未审核 / 被禁用 / 未登录 / 无家庭
  for (const ev of [{ action: 'addCategory', name: 'x' }, { action: 'renameCategory', id: 'c00000001', name: 'x' }, { action: 'removeCategory', id: 'c00000001' }]) {
    assert.strictEqual((await as('p1', familyFn, ev)).code, 'PENDING', ev.action)
    assert.strictEqual((await as('d1', familyFn, ev)).code, 'DISABLED', ev.action)
    assert.strictEqual((await as('nobody', familyFn, ev)).code, 'UNAUTHORIZED', ev.action)
  }
  assert.strictEqual((await as('u1', familyFn, { action: 'addCategory', name: 'x' })).code, 'NOT_IN_FAMILY')

  // 新家庭自带 7 个预置分类（带 key）；加入的成员看到同一份
  let r = await as('u1', familyFn, { action: 'createFamily', name: '甲' })
  assert.deepStrictEqual(names(r.data), ['食物饮品', '厨房用品', '药品', '日用品', '护肤', '宠物', '其他'])
  assert.deepStrictEqual(r.data.categories.map(c => c.key), ['food', 'kitchen', 'medicine', 'daily', 'skincare', 'pet', 'other'])
  const fidA = r.data.id
  const cats = r.data.categories
  const catOf = key => cats.find(c => c.key === key).id
  r = await as('u2', familyFn, { action: 'joinFamily', inviteCode: r.data.inviteCode })
  assert.deepStrictEqual(r.data.categories, cats)
  r = await as('u3', familyFn, { action: 'createFamily', name: '乙' })
  const fidB = r.data.id
  const catB = r.data.categories[0].id

  // 增：成员都能用；校验、重名、上限；用户自建分类没有 key
  r = await as('u2', familyFn, { action: 'addCategory', name: ' 工具 ' })
  assert.ok(r.ok && r.data.categories.length === 8)
  const tool = r.data.categories.find(c => c.name === '工具')
  assert.strictEqual(tool.key, '')
  for (const name of ['', '  ', '药品', ' 药品 ', '工具', 'x'.repeat(11), 5, undefined, null]) {
    assert.strictEqual((await as('u1', familyFn, { action: 'addCategory', name: name })).code, 'INVALID_INPUT', String(name))
  }
  const famA = T.families.find(f => f._id === fidA)
  while (famA.categories.length < famLib.MAX_CATEGORIES) famA.categories.push({ id: famLib.newCategoryId(), name: 'p' + famA.categories.length })
  r = await as('u1', familyFn, { action: 'addCategory', name: '第21个' })
  assert.ok(r.code === 'INVALID_INPUT' && /上限/.test(r.message))
  famA.categories.length = 8

  // 改名：不改 id 和预置 key；重名、非法、不存在、别家的 id
  r = await as('u1', familyFn, { action: 'renameCategory', id: catOf('medicine'), name: '药箱' })
  assert.ok(r.ok && r.data.categories.find(c => c.id === catOf('medicine')).key === 'medicine')
  assert.ok(names(r.data).indexOf('药箱') !== -1 && names(r.data).indexOf('药品') === -1)
  assert.strictEqual((await as('u1', familyFn, { action: 'renameCategory', id: catOf('pet'), name: '药箱' })).code, 'INVALID_INPUT')
  assert.strictEqual((await as('u1', familyFn, { action: 'renameCategory', id: catOf('pet'), name: '宠物' })).ok, true)
  assert.strictEqual((await as('u1', familyFn, { action: 'renameCategory', id: 'bad', name: 'x' })).code, 'INVALID_INPUT')
  assert.strictEqual((await as('u1', familyFn, { action: 'renameCategory', id: 'cdeadbeef', name: 'x' })).code, 'NOT_FOUND')
  assert.strictEqual((await as('u1', familyFn, { action: 'renameCategory', id: catB, name: '偷改' })).code, 'NOT_FOUND')   // 跨家庭
  assert.strictEqual((await as('u1', familyFn, { action: 'removeCategory', id: catB })).code, 'NOT_FOUND')
  assert.strictEqual(T.families.find(f => f._id === fidB).categories[0].name, '食物饮品')
  // 位置 id 不能当分类 id 用
  assert.strictEqual((await as('u1', familyFn, { action: 'removeCategory', id: famA.locations[0].id })).code, 'INVALID_INPUT')

  // 物品：只接受本家庭分类；别家的分类 id 被拒
  r = await as('u1', itemsFn, { action: 'add', item: Object.assign({}, base, { categoryId: catB }) })
  assert.strictEqual(r.code, 'INVALID_INPUT')
  r = await as('u1', itemsFn, { action: 'add', item: Object.assign({}, base, { categoryId: 'cdeadbeef' }) })
  assert.strictEqual(r.code, 'INVALID_INPUT')
  r = await as('u1', itemsFn, { action: 'add', item: Object.assign({}, base, { categoryId: catOf('food') }) })
  assert.ok(r.ok && r.data.categoryId === catOf('food'))
  const itemId = r.data.id
  r = await as('u1', itemsFn, { action: 'update', id: itemId, item: Object.assign({}, base, { categoryId: catB }) })
  assert.strictEqual(r.code, 'INVALID_INPUT')
  assert.strictEqual(T.items.find(i => i._id === itemId).categoryId, catOf('food'))
  // 不选分类也可以
  r = await as('u1', itemsFn, { action: 'add', item: Object.assign({}, base, { name: '杂物' }) })
  assert.ok(r.ok && r.data.categoryId === '')

  // 删除：被占用的拒绝并提示；重命名不影响物品；挪走后可删
  r = await as('u2', familyFn, { action: 'renameCategory', id: catOf('food'), name: '吃喝' })
  assert.ok(r.ok)
  r = await as('u2', itemsFn, { action: 'get', id: itemId })
  assert.strictEqual(r.data.categoryId, catOf('food'))
  r = await as('u2', familyFn, { action: 'removeCategory', id: catOf('food') })
  assert.ok(!r.ok && r.code === 'CATEGORY_IN_USE' && /先把物品挪/.test(r.message))
  assert.ok(T.families.find(f => f._id === fidA).categories.some(c => c.id === catOf('food')))
  r = await as('u1', itemsFn, { action: 'update', id: itemId, item: Object.assign({}, base, { categoryId: tool.id }) })
  assert.ok(r.ok && r.data.categoryId === tool.id)
  r = await as('u2', familyFn, { action: 'removeCategory', id: catOf('food') })
  assert.ok(r.ok && r.data.categories.length === 7)
  r = await as('u1', itemsFn, { action: 'add', item: Object.assign({}, base, { categoryId: catOf('food') }) })
  assert.strictEqual(r.code, 'INVALID_INPUT')                                // 已删分类不能再用
  // 位置里在用与分类无关：位置占用不影响分类删除，反之亦然
  r = await as('u2', familyFn, { action: 'removeCategory', id: catOf('other') })
  assert.ok(r.ok)

  // 老物品没有 categoryId：读取给安全默认值 ''（未分类），不猜分类
  T.items.push({ _id: 'legacy1', familyId: fidA, name: '老物品', qty: 1, unit: '个', locationId: '' })
  r = await as('u1', itemsFn, { action: 'get', id: 'legacy1' })
  assert.strictEqual(r.data.categoryId, '')
  assert.strictEqual(T.items.find(i => i._id === 'legacy1').categoryId, undefined)  // 库里没被改写

  // ---------- 老家庭：没有 categories 字段，getMyFamily 补预置分类 ----------
  T.families.push({ _id: 'fOld', name: '老家庭', inviteCode: 'OLDOLD', members: ['u4'], createdAt: 1,
    locations: famLib.planLocations([]), locationsMigrated: true })
  T.items.push({ _id: 'oldI', familyId: 'fOld', name: '牛奶', qty: 1, unit: '个', locationId: '' })
  r = await as('u4', familyFn, { action: 'getMyFamily' })
  assert.deepStrictEqual(names(r.data), ['食物饮品', '厨房用品', '药品', '日用品', '护肤', '宠物', '其他'])
  const oldCats = JSON.stringify(T.families.find(f => f._id === 'fOld').categories)
  assert.strictEqual(T.items.find(i => i._id === 'oldI').categoryId, undefined)      // 不给老物品猜分类
  await as('u4', familyFn, { action: 'getMyFamily' })
  await as('u4', familyFn, { action: 'getMyFamily' })
  assert.strictEqual(JSON.stringify(T.families.find(f => f._id === 'fOld').categories), oldCats)   // 幂等：id 不变，不重复

  // 老家庭 + 老位置迁移同时发生（既没有 locations 也没有 categories）
  T.families.push({ _id: 'fOld2', name: '更老', inviteCode: 'OLD222', members: ['u5'], createdAt: 1 })
  T.items.push({ _id: 'o2', familyId: 'fOld2', name: 'x', qty: 1, unit: '个', location: '冰箱' })
  r = await as('u5', familyFn, { action: 'getMyFamily' })
  assert.strictEqual(r.data.categories.length, 7)
  assert.ok(r.data.locations.some(l => l.name === '冰箱'))

  // 并发首次读取：只有一份预置分类，所有调用返回同一份
  T.families.push({ _id: 'fRace', name: '并发', inviteCode: 'RACERA', members: ['u3x'], createdAt: 1, locations: [], locationsMigrated: true })
  T.users.push({ _id: 'u3x', role: 'member', status: 'approved' })
  const rs = await Promise.all([1, 2, 3].map(() => as('u3x', familyFn, { action: 'getMyFamily' })))
  const raceFam = T.families.find(f => f._id === 'fRace')
  assert.strictEqual(raceFam.categories.length, 7)
  rs.forEach(x => assert.deepStrictEqual(x.data.categories.map(c => c.id), raceFam.categories.map(c => c.id)))

  // 老家庭直接增删分类（没先 getMyFamily）：先补预置再操作
  T.families.push({ _id: 'fOld3', name: '另一个', inviteCode: 'OLD333', members: ['p9'], createdAt: 1, locations: [], locationsMigrated: true })
  T.users.push({ _id: 'p9', role: 'member', status: 'approved' })
  r = await as('p9', familyFn, { action: 'addCategory', name: '自建' })
  assert.ok(r.ok && r.data.categories.length === 8 && r.data.categories[7].name === '自建')

  // 最后一个成员退出：家庭整体删除，不受分类影响
  await as('u1', familyFn, { action: 'leaveFamily' })
  await as('u2', familyFn, { action: 'leaveFamily' })
  assert.strictEqual(T.families.filter(f => f._id === fidA).length, 0)

  console.log('categories.test.js: all assertions passed')
})().catch(e => { console.error(e); process.exit(1) })
