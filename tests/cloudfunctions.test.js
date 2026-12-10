// 运行：node tests/cloudfunctions.test.js
// 1) 纯逻辑：邀请码、成员校验、字段校验；2) 用内存假 wx-server-sdk 跑一遍云函数入口的流程。
// 假 SDK 只实现云函数用到的那几个数据库调用，不代表真实云数据库行为。
const assert = require('assert')
const Module = require('module')
const path = require('path')
const store = require('../utils/store.js')
const fam = require('../cloudfunctions/family/lib.js')
const itm = require('../cloudfunctions/items/lib.js')

// ---------- 邀请码 ----------
assert.ok(!/[01OIL]/.test(fam.ALPHABET), '字母表不含易混淆字符')
assert.strictEqual(new Set(fam.ALPHABET).size, fam.ALPHABET.length)
for (let i = 0; i < 500; i++) assert.ok(/^[A-HJKMNP-Z2-9]{6}$/.test(fam.genInviteCode()))
assert.strictEqual(fam.genInviteCode(() => 0), 'AAAAAA')
assert.strictEqual(fam.genInviteCode(n => n - 1), '999999')
assert.strictEqual(fam.normalizeInviteCode(' abc234 '), 'ABC234')
assert.strictEqual(fam.normalizeInviteCode('ABC23'), '')     // 太短
assert.strictEqual(fam.normalizeInviteCode('ABC2345'), '')   // 太长
assert.strictEqual(fam.normalizeInviteCode('ABC23O'), '')    // 含易混淆字符
assert.strictEqual(fam.normalizeInviteCode(null), '')
assert.strictEqual(fam.normalizeInviteCode({}), '')

// ---------- 成员校验 / 家庭名 ----------
const family = { _id: 'f1', members: ['u1', 'u2'] }
assert.strictEqual(fam.isMember(family, 'u1'), true)
assert.strictEqual(fam.isMember(family, 'u3'), false)
assert.strictEqual(fam.isMember(family, ''), false)
assert.strictEqual(fam.isMember(null, 'u1'), false)
assert.strictEqual(itm.isMember({ members: 'u1' }, 'u1'), false)
assert.strictEqual(fam.validateFamilyName(undefined).value, '我的家庭')
assert.strictEqual(fam.validateFamilyName(' 张家 ').value, '张家')
assert.strictEqual(fam.validateFamilyName('x'.repeat(21)).ok, false)
assert.strictEqual(fam.validateFamilyName(5).ok, false)

// ---------- 物品字段校验 ----------
const PHOTO = 'cloud://env-1.abcd/f1/1700000000-ab12.jpg'
const good = { name: ' 牛奶 ', location: '冰箱', qty: 2, unit: '', buyDate: '2025-01-02', price: 9.9, platform: '盒马',
  note: '', expiry: '2025-03-01', expiryMode: 'date', produceDate: '', shelfDays: null, photo: PHOTO, evil: 'x', familyId: 'other' }
const v = itm.validateItem(good, 'f1')
assert.strictEqual(v.ok, true)
assert.strictEqual(v.value.name, '牛奶')
assert.strictEqual(v.value.unit, '个')
assert.strictEqual('evil' in v.value, false)       // 白名单
assert.strictEqual('familyId' in v.value, false)   // 不能由客户端指定
const bad = (patch, fid) => itm.validateItem(Object.assign({}, good, patch), fid || 'f1').ok === false
assert.ok(bad({ name: '  ' }))
assert.ok(bad({ name: 5 }))
assert.ok(bad({ qty: '2' }))
assert.ok(bad({ qty: -1 }))
assert.ok(bad({ qty: NaN }))
assert.ok(bad({ price: -1 }))
assert.ok(bad({ price: 'abc' }))
assert.ok(bad({ expiry: '2025-02-30' }))
assert.ok(bad({ buyDate: '2025/01/02' }))
assert.ok(bad({ shelfDays: 1.5 }))
assert.ok(bad({ shelfDays: 0 }))
assert.ok(bad({ note: 'x'.repeat(501) }))
assert.ok(bad({ photo: 'http://x/f1/a.jpg' }))
assert.ok(bad({ photo: PHOTO }, 'f2'))             // 别的家庭的照片
assert.ok(itm.validateItem(null, 'f1').ok === false)
assert.strictEqual(itm.validateItem(Object.assign({}, good, { price: '', photo: '', shelfDays: 30, expiryMode: 'produce', produceDate: '2025-01-01' }), 'f1').ok, true)
assert.strictEqual(itm.validateDelta(1), true)
assert.strictEqual(itm.validateDelta(0), false)
assert.strictEqual(itm.validateDelta('1'), false)
assert.strictEqual(itm.validateDelta(1001), false)

// 与小程序端 store.js 的一致性
;['2024-02-29', '2023-02-29', '2024-13-01', '2024-2-3', ''].forEach(s =>
  assert.strictEqual(itm.isValidDate(s), store.parseDate(s) !== null, s))
;[[1, -1], [0.1, 0.2], [0, -1], [2, 1]].forEach(a => assert.strictEqual(itm.clampQty(a[0], a[1]), store.clampQty(a[0], a[1])))

// ---------- 内存假 SDK + 云函数入口流程 ----------
const tables = { families: [], items: [] }
let seq = 0
let openid = 'u1'
const deleted = []
const matches = (doc, where) => Object.keys(where).every(k =>
  Array.isArray(doc[k]) ? doc[k].indexOf(where[k]) !== -1 : doc[k] === where[k])
const fakeDb = {
  command: {
    addToSet: v => ({ op: 'addToSet', v }),
    pull: v => ({ op: 'pull', v })
  },
  collection(name) {
    const rows = tables[name]
    const query = (where, skip, lim) => ({
      skip: n => query(where, n, lim),
      limit: n => query(where, skip, n),
      get: async () => ({ data: rows.filter(d => matches(d, where)).slice(skip, lim == null ? undefined : skip + lim).map(d => JSON.parse(JSON.stringify(d))) }),
      remove: async () => { tables[name] = tables[name].filter(d => !matches(d, where)) }
    })
    return Object.assign(query({}, 0, null), {
      where: w => query(w, 0, null),
      add: async ({ data }) => { const _id = 'id' + (++seq); rows.push(Object.assign({ _id, _openid: openid }, JSON.parse(JSON.stringify(data)))); return { _id } },
      doc: id => ({
        get: async () => { const d = rows.find(x => x._id === id); if (!d) throw new Error('document does not exist'); return { data: JSON.parse(JSON.stringify(d)) } },
        update: async ({ data }) => {
          const d = rows.find(x => x._id === id)
          Object.keys(data).forEach(k => {
            const val = data[k]
            if (val && val.op === 'addToSet') { if (d[k].indexOf(val.v) === -1) d[k].push(val.v) }
            else if (val && val.op === 'pull') d[k] = d[k].filter(x => x !== val.v)
            else d[k] = val
          })
        },
        remove: async () => { const i = rows.findIndex(x => x._id === id); if (i >= 0) rows.splice(i, 1) }
      })
    })
  }
}
const fakeSdk = {
  DYNAMIC_CURRENT_ENV: 'DYNAMIC',
  init: opt => { fakeSdk.initOpt = opt },
  database: () => fakeDb,
  getWXContext: () => ({ OPENID: openid }),
  deleteFile: async ({ fileList }) => { deleted.push.apply(deleted, fileList) }
}
const origLoad = Module._load
Module._load = function (req) { return req === 'wx-server-sdk' ? fakeSdk : origLoad.apply(this, arguments) }
const familyFn = require('../cloudfunctions/family/index.js').main
const itemsFn = require('../cloudfunctions/items/index.js').main
Module._load = origLoad
assert.strictEqual(fakeSdk.initOpt.env, 'DYNAMIC', '云函数使用 DYNAMIC_CURRENT_ENV')

const as = (who, fn, ev) => { openid = who; return fn(ev) }

;(async () => {
  // 未加入家庭
  let r = await as('u1', itemsFn, { action: 'list' })
  assert.strictEqual(r.code, 'NO_FAMILY')
  r = await as('u1', familyFn, { action: 'getMyFamily' })
  assert.deepStrictEqual(r, { ok: true, data: null })

  // 创建家庭
  r = await as('u1', familyFn, { action: 'createFamily', name: '张家' })
  assert.ok(r.ok && /^[A-HJKMNP-Z2-9]{6}$/.test(r.data.inviteCode) && r.data.memberCount === 1)
  const fid = r.data.id, code = r.data.inviteCode
  r = await as('u1', familyFn, { action: 'createFamily' })
  assert.strictEqual(r.code, 'ALREADY_IN_FAMILY')

  // 加入家庭
  r = await as('u2', familyFn, { action: 'joinFamily', inviteCode: 'ZZZZZZ' })
  assert.strictEqual(r.code, 'NOT_FOUND')
  r = await as('u2', familyFn, { action: 'joinFamily', inviteCode: 'bad' })
  assert.strictEqual(r.code, 'INVALID_INPUT')
  r = await as('u2', familyFn, { action: 'joinFamily', inviteCode: code.toLowerCase() })
  assert.ok(r.ok && r.data.memberCount === 2 && r.data.id === fid)
  r = await as('u2', familyFn, { action: 'joinFamily', inviteCode: code })
  assert.strictEqual(r.code, 'ALREADY_IN_FAMILY')
  r = await as('u1', familyFn, { action: 'joinFamily', inviteCode: code })
  assert.strictEqual(r.code, 'ALREADY_IN_FAMILY')

  // 物品增删改查（u1 与 u2 共享）
  const item = Object.assign({}, good, { photo: 'cloud://env/' + fid + '/a.jpg' })
  r = await as('u1', itemsFn, { action: 'add', item: item })
  assert.ok(r.ok && r.data.id && r.data.name === '牛奶' && !('familyId' in r.data))
  const iid = r.data.id
  r = await as('u1', itemsFn, { action: 'add', item: Object.assign({}, item, { qty: -3 }) })
  assert.strictEqual(r.code, 'INVALID_INPUT')
  r = await as('u1', itemsFn, { action: 'add', item: Object.assign({}, item, { photo: 'cloud://env/other/a.jpg' }) })
  assert.strictEqual(r.code, 'INVALID_INPUT')
  r = await as('u2', itemsFn, { action: 'list' })
  assert.ok(r.ok && r.data.length === 1)
  r = await as('u2', itemsFn, { action: 'adjustQuantity', id: iid, delta: -5 })
  assert.ok(r.ok && r.data.qty === 0)
  r = await as('u2', itemsFn, { action: 'adjustQuantity', id: iid, delta: 1.5 })
  assert.strictEqual(r.data.qty, 1.5)
  r = await as('u2', itemsFn, { action: 'adjustQuantity', id: iid, delta: 0 })
  assert.strictEqual(r.code, 'INVALID_INPUT')
  r = await as('u2', itemsFn, { action: 'update', id: iid, item: Object.assign({}, item, { name: '酸奶', photo: '' }) })
  assert.ok(r.ok && r.data.name === '酸奶')
  assert.deepStrictEqual(deleted, ['cloud://env/' + fid + '/a.jpg'], '换/删照片时旧文件被清理')
  r = await as('u1', itemsFn, { action: 'get', id: iid })
  assert.ok(r.ok && r.data.name === '酸奶')

  // 非成员不能读写；另一个家庭看不到
  r = await as('u9', itemsFn, { action: 'get', id: iid })
  assert.strictEqual(r.code, 'NO_FAMILY')
  r = await as('u3', familyFn, { action: 'createFamily' })
  assert.ok(r.ok)
  for (const act of ['get', 'update', 'remove', 'adjustQuantity']) {
    r = await as('u3', itemsFn, { action: act, id: iid, item: item, delta: 1 })
    assert.strictEqual(r.code, 'NOT_FOUND', act)
  }
  r = await as('u3', itemsFn, { action: 'list' })
  assert.deepStrictEqual(r.data, [])
  r = await as('u1', itemsFn, { action: 'bogus' })
  assert.strictEqual(r.code, 'INVALID_INPUT')
  assert.strictEqual(tables.items.length, 1)

  // 删除物品
  r = await as('u1', itemsFn, { action: 'remove', id: iid })
  assert.ok(r.ok && tables.items.length === 0)

  // 退出：非最后成员只移除自己；最后成员删除家庭和物品
  await as('u1', itemsFn, { action: 'add', item: Object.assign({}, item, { photo: 'cloud://env/' + fid + '/b.jpg' }) })
  r = await as('u1', familyFn, { action: 'leaveFamily' })
  assert.deepStrictEqual(r.data, { deleted: false })
  r = await as('u1', itemsFn, { action: 'list' })
  assert.strictEqual(r.code, 'NO_FAMILY')
  r = await as('u2', itemsFn, { action: 'list' })
  assert.strictEqual(r.data.length, 1)
  r = await as('u2', familyFn, { action: 'leaveFamily' })
  assert.deepStrictEqual(r.data, { deleted: true })
  assert.strictEqual(tables.items.length, 0)
  assert.ok(deleted.indexOf('cloud://env/' + fid + '/b.jpg') !== -1)
  assert.strictEqual(tables.families.filter(f => f._id === fid).length, 0)
  r = await as('u2', familyFn, { action: 'leaveFamily' })
  assert.strictEqual(r.code, 'NOT_IN_FAMILY')

  // 无 OPENID
  r = await as('', familyFn, { action: 'getMyFamily' })
  assert.strictEqual(r.code, 'UNAUTHORIZED')

  console.log('cloudfunctions.test.js: all assertions passed')
})().catch(e => { console.error(e); process.exit(1) })
