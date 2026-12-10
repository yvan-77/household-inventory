// 运行：node tests/auth.test.js
// 白名单：ADMIN_OPENIDS 解析、名单内外用户的状态、名单为空、pending/disabled 被业务函数拒绝、管理员审核流程。
// 用内存假 wx-server-sdk，不代表真实云数据库行为。测试里的 OPENID 全是假值。
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const fake = require('./fake-sdk.js')
const authLib = require('../cloudfunctions/auth/lib.js')
const adminLib = require('../cloudfunctions/admin/lib.js')
const access = require('../cloudfunctions/family/access.js')

// ---------- access.js 四份拷贝必须一致 ----------
const cf = path.join(__dirname, '..', 'cloudfunctions')
const sums = ['family', 'items', 'auth', 'admin'].map(n =>
  crypto.createHash('sha1').update(fs.readFileSync(path.join(cf, n, 'access.js'))).digest('hex'))
assert.strictEqual(new Set(sums).size, 1, 'access.js 四份拷贝不一致，请从 family/access.js 复制到其余目录')

// ---------- 环境变量解析 ----------
assert.deepStrictEqual(access.parseAdminIds('a1,b2'), ['a1', 'b2'])
assert.deepStrictEqual(access.parseAdminIds(' a1 , ,b2,, '), ['a1', 'b2'])
assert.deepStrictEqual(access.parseAdminIds(''), [])
assert.deepStrictEqual(access.parseAdminIds(undefined), [])
assert.deepStrictEqual(access.parseAdminIds(null), [])
assert.deepStrictEqual(access.parseAdminIds(' , '), [])
assert.strictEqual(access.isAdminId('a1', 'a1,b2'), true)
assert.strictEqual(access.isAdminId('a', 'a1,b2'), false)     // 不是子串匹配
assert.strictEqual(access.isAdminId('', ',a1'), false)
assert.strictEqual(access.isAdminId('a1', ''), false)
delete process.env.ADMIN_OPENIDS
assert.strictEqual(access.isAdminId('a1'), false)             // 未配置：不报错，没有管理员
process.env.ADMIN_OPENIDS = ' fake_admin_1 , fake_admin_2 ,'
assert.strictEqual(access.isAdminId('fake_admin_2'), true)

// ---------- 纯逻辑 ----------
assert.strictEqual(authLib.validateProfile({ nickname: ' 小明 ' }).value.nickname, '小明')
assert.strictEqual(authLib.validateProfile({ nickname: '' }).ok, true)
assert.strictEqual(authLib.validateProfile({ nickname: 'x'.repeat(21) }).ok, false)
assert.strictEqual(authLib.validateProfile({ nickname: 'x'.repeat(20) }).ok, true)
assert.strictEqual(authLib.validateProfile({ nickname: 5 }).ok, false)
assert.strictEqual(authLib.validateProfile({ nickname: 'a\nb' }).ok, false)
assert.strictEqual(authLib.validateProfile({}).ok, false)
assert.strictEqual(authLib.validateProfile(null).ok, false)
assert.strictEqual(authLib.validateProfile({ avatarFileId: 'cloud://e/avatars/1.jpg' }).ok, true)
assert.strictEqual(authLib.validateProfile({ avatarFileId: '' }).ok, true)
assert.strictEqual(authLib.validateProfile({ avatarFileId: 'cloud://e/other/1.jpg' }).ok, false)
assert.strictEqual(authLib.validateProfile({ avatarFileId: 'http://x/avatars/1.jpg' }).ok, false)

assert.throws(() => access.checkApproved(null), e => e.code === 'UNAUTHORIZED')
assert.throws(() => access.checkApproved({ status: 'pending' }), e => e.code === 'PENDING')
assert.throws(() => access.checkApproved({ status: 'disabled' }), e => e.code === 'DISABLED')
assert.throws(() => access.checkApproved({ status: 'weird' }), e => e.code === 'UNAUTHORIZED')
assert.strictEqual(access.checkApproved({ status: 'approved' }).status, 'approved')

const U = (id, status, createdAt) => ({ _id: id, status, createdAt })
assert.deepStrictEqual(adminLib.sortUsers([U('a', 'disabled', 1), U('b', 'approved', 2), U('c', 'pending', 9), U('d', 'pending', 3)]).map(u => u._id), ['d', 'c', 'b', 'a'])
assert.strictEqual(adminLib.validateTargetId('oAbC_-12'), true)
assert.strictEqual(adminLib.validateTargetId('__x'), false)
assert.strictEqual(adminLib.validateTargetId(''), false)
assert.strictEqual(adminLib.validateTargetId({ $ne: 1 }), false)

// ---------- 云函数流程 ----------
const authFn = fake.loadFn('auth')
const adminFn = fake.loadFn('admin')
const familyFn = fake.loadFn('family')
const itemsFn = fake.loadFn('items')
const as = fake.as
const T = fake.tables
const row = id => T.users.find(u => u._id === id)

;(async () => {
  // 未登录调用业务/管理函数 -> UNAUTHORIZED
  for (const [fn, ev] of [[familyFn, { action: 'getMyFamily' }], [itemsFn, { action: 'list' }], [adminFn, { action: 'listUsers' }]]) {
    assert.strictEqual((await as('nobody', fn, ev)).code, 'UNAUTHORIZED')
  }
  assert.deepStrictEqual(await as('nobody', authFn, { action: 'getMe' }), { ok: true, data: null })
  assert.strictEqual((await as('nobody', authFn, { action: 'updateProfile', nickname: 'x' })).code, 'UNAUTHORIZED')

  // 名单为空：所有人 pending，不报错，业务函数全拒绝，管理函数也拒绝
  process.env.ADMIN_OPENIDS = ''
  let r = await as('fake_u0', authFn, { action: 'login' })
  assert.ok(r.ok && r.data.role === 'member' && r.data.status === 'pending')
  assert.strictEqual((await as('fake_u0', adminFn, { action: 'listUsers' })).code, 'PENDING')
  delete process.env.ADMIN_OPENIDS
  r = await as('fake_u0', authFn, { action: 'login' })
  assert.strictEqual(r.data.status, 'pending')
  T.users.length = 0

  process.env.ADMIN_OPENIDS = ' fake_admin_1 , fake_admin_2 ,'

  // 名单内用户登录：admin + approved，自己的 openid 会返回；重复登录不重复建记录
  r = await as('fake_admin_1', authFn, { action: 'login' })
  assert.ok(r.ok && r.data.role === 'admin' && r.data.status === 'approved' && r.data.openid === 'fake_admin_1')
  await as('fake_admin_1', authFn, { action: 'login' })
  assert.strictEqual(T.users.length, 1)
  assert.strictEqual(row('fake_admin_1').approvedBy, 'ADMIN_OPENIDS')
  // 同一个人并发登录只会有一条记录
  await Promise.all([as('fake_admin_2', authFn, { action: 'login' }), as('fake_admin_2', authFn, { action: 'login' })])
  assert.strictEqual(T.users.filter(u => u._id === 'fake_admin_2').length, 1)

  // 名单外用户：pending，业务函数全部拒绝
  r = await as('fake_B', authFn, { action: 'login' })
  assert.ok(r.data.role === 'member' && r.data.status === 'pending' && r.data.openid === 'fake_B')
  for (const ev of [{ action: 'getMyFamily' }, { action: 'createFamily' }, { action: 'joinFamily', inviteCode: 'ABC234' }, { action: 'leaveFamily' }]) {
    assert.strictEqual((await as('fake_B', familyFn, ev)).code, 'PENDING', ev.action)
  }
  for (const ev of [{ action: 'list' }, { action: 'add', item: {} }, { action: 'get', id: 'x' }, { action: 'remove', id: 'x' }]) {
    assert.strictEqual((await as('fake_B', itemsFn, ev)).code, 'PENDING', ev.action)
  }
  // pending 能改资料，但不能用管理函数、也不能自批；库里伪造 role=admin 也不行（以环境变量为准）
  r = await as('fake_B', authFn, { action: 'updateProfile', nickname: '小B', avatarFileId: 'cloud://e/avatars/b.jpg' })
  assert.ok(r.ok && r.data.nickname === '小B')
  assert.strictEqual((await as('fake_B', authFn, { action: 'updateProfile', nickname: 'x'.repeat(30) })).code, 'INVALID_INPUT')
  assert.strictEqual((await as('fake_B', adminFn, { action: 'setStatus', id: 'fake_B', status: 'approved' })).code, 'PENDING')

  await as('fake_C', authFn, { action: 'login' })

  // 管理员看列表：pending 在前，isAdmin/isSelf 标记
  r = await as('fake_admin_1', adminFn, { action: 'listUsers' })
  assert.deepStrictEqual(r.data.map(u => u.id), ['fake_B', 'fake_C', 'fake_admin_1', 'fake_admin_2'])
  assert.strictEqual(r.data[2].isSelf, true)
  assert.strictEqual(r.data[2].isAdmin, true)
  assert.strictEqual(r.data[0].isAdmin, false)
  assert.ok(!('role' in r.data[0]) && !('approvedBy' in r.data[0]))

  // 通过 B 后 B 可用业务函数；B 不在名单，调管理函数被拒
  r = await as('fake_admin_1', adminFn, { action: 'setStatus', id: 'fake_B', status: 'approved' })
  assert.ok(r.ok && r.data.status === 'approved')
  assert.strictEqual(row('fake_B').approvedBy, 'fake_admin_1')
  assert.ok((await as('fake_B', familyFn, { action: 'createFamily', name: 'B家' })).ok)
  assert.ok((await as('fake_B', itemsFn, { action: 'list' })).ok)
  for (const ev of [{ action: 'listUsers' }, { action: 'setStatus', id: 'fake_C', status: 'approved' }]) {
    assert.strictEqual((await as('fake_B', adminFn, ev)).code, 'FORBIDDEN', ev.action)
  }
  assert.strictEqual(row('fake_C').status, 'pending')
  row('fake_B').role = 'admin' // 库里的 role 字段被改成 admin 也不起作用
  assert.strictEqual((await as('fake_B', adminFn, { action: 'listUsers' })).code, 'FORBIDDEN')

  // 拒绝 C（disabled）后被业务函数拒绝；恢复后可用
  assert.ok((await as('fake_admin_1', adminFn, { action: 'setStatus', id: 'fake_C', status: 'disabled' })).ok)
  assert.strictEqual((await as('fake_C', familyFn, { action: 'getMyFamily' })).code, 'DISABLED')
  assert.strictEqual((await as('fake_C', itemsFn, { action: 'list' })).code, 'DISABLED')
  assert.strictEqual((await as('fake_C', authFn, { action: 'login' })).data.status, 'disabled') // 登录不会自动恢复
  assert.ok((await as('fake_admin_1', adminFn, { action: 'setStatus', id: 'fake_C', status: 'approved' })).ok)
  assert.ok((await as('fake_C', familyFn, { action: 'getMyFamily' })).ok)

  // 管理员不能被禁用或拒绝（含自己、含另一位管理员）
  for (const id of ['fake_admin_1', 'fake_admin_2']) {
    r = await as('fake_admin_1', adminFn, { action: 'setStatus', id: id, status: 'disabled' })
    assert.ok(!r.ok && r.code === 'INVALID_INPUT' && /管理员/.test(r.message), id)
  }
  assert.strictEqual(row('fake_admin_2').status, 'approved')

  // 输入校验；setRole 已不存在
  for (const ev of [
    { action: 'setStatus', id: 'fake_B', status: 'pending' }, { action: 'setStatus', id: 'fake_B', status: 'admin' },
    { action: 'setStatus', id: '__bootstrap__', status: 'disabled' }, { action: 'setStatus', id: { $ne: 1 }, status: 'disabled' },
    { action: 'setRole', id: 'fake_B', role: 'admin' }, { action: 'bogus' }]) {
    assert.strictEqual((await as('fake_admin_1', adminFn, ev)).code, 'INVALID_INPUT', JSON.stringify(ev))
  }
  assert.strictEqual((await as('fake_admin_1', adminFn, { action: 'setStatus', id: 'fake_nobody', status: 'approved' })).code, 'NOT_FOUND')

  // 从名单移除：不再是 admin（管理函数立刻拒绝、getMe/login 的 role 变 member），但状态不自动禁用
  process.env.ADMIN_OPENIDS = 'fake_admin_1'
  assert.strictEqual((await as('fake_admin_2', adminFn, { action: 'listUsers' })).code, 'FORBIDDEN')
  assert.strictEqual((await as('fake_admin_2', authFn, { action: 'getMe' })).data.role, 'member')
  assert.strictEqual((await as('fake_admin_2', familyFn, { action: 'getMyFamily' })).ok, true)
  r = await as('fake_admin_2', authFn, { action: 'login' })
  assert.ok(r.data.role === 'member' && r.data.status === 'approved')
  assert.strictEqual(row('fake_admin_2').role, 'member')
  // 现在 admin_2 可以被禁用了
  assert.ok((await as('fake_admin_1', adminFn, { action: 'setStatus', id: 'fake_admin_2', status: 'disabled' })).ok)

  // 加入名单：已存在的 pending/disabled 用户下次登录直接 approved + admin
  process.env.ADMIN_OPENIDS = 'fake_admin_1,fake_admin_2'
  r = await as('fake_admin_2', authFn, { action: 'login' })
  assert.ok(r.data.role === 'admin' && r.data.status === 'approved')
  assert.ok((await as('fake_admin_2', adminFn, { action: 'listUsers' })).ok)

  // 名单整个清空后：原管理员的管理函数被拒，不崩溃
  process.env.ADMIN_OPENIDS = ''
  assert.strictEqual((await as('fake_admin_1', adminFn, { action: 'listUsers' })).code, 'FORBIDDEN')

  console.log('auth.test.js: all assertions passed')
})().catch(e => { console.error(e); process.exit(1) })
