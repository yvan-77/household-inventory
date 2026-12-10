// 运行：node tests/cache.test.js
// 首页缓存的读写、容量限制、损坏数据、用户隔离和各种清理。
const assert = require('assert')
const cache = require('../utils/cache.js')

function memStorage(opt) {
  const m = {}
  return {
    m: m,
    get: k => { if (opt && opt.failGet) throw new Error('get fail'); return m[k] },
    set: (k, v) => { if (opt && opt.failSet) throw new Error('quota'); m[k] = JSON.parse(JSON.stringify(v)) },
    remove: k => { delete m[k] },
    keys: () => Object.keys(m)
  }
}
const fam = id => ({ id: id, name: '甲', inviteCode: 'ABC234', memberCount: 2, locations: [{ id: 'l1', name: '厨房' }], categories: [{ id: 'c1', name: '药品', key: 'medicine' }] })
const item = i => ({ id: 'i' + i, name: '物品' + i, qty: 1, unit: '个', note: 'x'.repeat(100) })

// 读写往返；键带用户标识，内容带家庭 id
let st = memStorage()
assert.strictEqual(cache.read(st, 'u1'), null)
assert.strictEqual(cache.write(st, 'u1', fam('f1'), [item(1), item(2)], 123), true)
assert.deepStrictEqual(Object.keys(st.m), [cache.PREFIX + 'u1'])
let c = cache.read(st, 'u1')
assert.strictEqual(c.family.id, 'f1')
assert.strictEqual(c.items.length, 2)
assert.strictEqual(c.family.locations[0].name, '厨房')       // 位置、分类列表一起缓存
assert.strictEqual(c.family.categories[0].key, 'medicine')
assert.strictEqual(c.savedAt, 123)

// 用户隔离：别的用户读不到
assert.strictEqual(cache.read(st, 'u2'), null)
assert.strictEqual(cache.read(st, ''), null)
assert.strictEqual(cache.read(st, undefined), null)
assert.strictEqual(cache.read(st, { $ne: 1 }), null)
// 键被篡改成别人的内容（uid 对不上）也不读
st.m[cache.PREFIX + 'u3'] = st.m[cache.PREFIX + 'u1']
assert.strictEqual(cache.read(st, 'u3'), null)

// 损坏 / 旧版本数据：当作没有缓存并清掉
st.m[cache.PREFIX + 'u4'] = { v: 0, uid: 'u4', family: fam('f'), items: [] }
assert.strictEqual(cache.read(st, 'u4'), null)
assert.strictEqual(cache.PREFIX + 'u4' in st.m, false)
st.m[cache.PREFIX + 'u5'] = 'garbage'
assert.strictEqual(cache.read(st, 'u5'), null)
st.m[cache.PREFIX + 'u6'] = { v: 1, uid: 'u6', family: null, items: 'x' }
assert.strictEqual(cache.read(st, 'u6'), null)

// 容量：最多 1000 件
st = memStorage()
const many = Array.from({ length: 1500 }, (_, i) => Object.assign(item(i), { note: '' }))
assert.strictEqual(cache.write(st, 'u1', fam('f1'), many, 1), true)
assert.strictEqual(cache.read(st, 'u1').items.length, 1000)
assert.strictEqual(cache.read(st, 'u1').items[0].id, 'i0')
// 超过字节上限：减少条数而不是失败
st = memStorage()
const fat = Array.from({ length: 1000 }, (_, i) => Object.assign(item(i), { note: 'y'.repeat(2000) }))
assert.ok(JSON.stringify(fat).length > cache.MAX_BYTES)
assert.strictEqual(cache.write(st, 'u1', fam('f1'), fat, 1), true)
const kept = cache.read(st, 'u1').items.length
assert.ok(kept > 0 && kept < 1000)
assert.ok(JSON.stringify(st.m[cache.PREFIX + 'u1']).length <= cache.MAX_BYTES)

// 写失败不抛错，返回 false
assert.strictEqual(cache.write(memStorage({ failSet: true }), 'u1', fam('f1'), [item(1)], 1), false)
assert.strictEqual(cache.read(memStorage({ failGet: true }), 'u1'), null)
assert.strictEqual(cache.write(st, '', fam('f1'), [], 1), false)
assert.strictEqual(cache.write(st, 'u1', fam('f1'), 'not-array', 1), false)
// 没有家庭：不缓存，并清掉该用户旧缓存
st = memStorage()
cache.write(st, 'u1', fam('f1'), [item(1)], 1)
assert.strictEqual(cache.write(st, 'u1', null, [], 2), false)
assert.strictEqual(cache.read(st, 'u1'), null)

// 清理
st = memStorage()
cache.write(st, 'u1', fam('f1'), [item(1)], 1)
cache.write(st, 'u2', fam('f2'), [item(2)], 1)
st.m['items'] = [{ id: 'v1' }]                       // 别的键不能被误删（比如 v1 本地数据）
st.m['items_v1_backup'] = [{ id: 'v1' }]
cache.clear(st, 'u1')
assert.strictEqual(cache.read(st, 'u1'), null)
assert.ok(cache.read(st, 'u2'))
cache.write(st, 'u1', fam('f1'), [item(1)], 1)
cache.clearOthers(st, 'u1')                           // 换了用户：只留当前用户
assert.ok(cache.read(st, 'u1'))
assert.strictEqual(cache.read(st, 'u2'), null)
cache.write(st, 'u2', fam('f2'), [item(2)], 1)
cache.clearAll(st)                                    // 登录态失效 / 退出家庭
assert.strictEqual(cache.read(st, 'u1'), null)
assert.strictEqual(cache.read(st, 'u2'), null)
assert.deepStrictEqual(Object.keys(st.m).sort(), ['items', 'items_v1_backup'])
assert.doesNotThrow(() => cache.clearAll(memStorage({ failGet: true })))
assert.doesNotThrow(() => cache.clearAll({ keys() { throw new Error('x') } }))
assert.doesNotThrow(() => cache.clear({ remove() { throw new Error('x') } }, 'u1'))

console.log('cache.test.js: all assertions passed')
