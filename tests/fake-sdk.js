// 内存版假 wx-server-sdk，供云函数测试使用。只实现云函数用到的那几个数据库调用，
// 不代表真实云数据库行为。add 带 _id 时重复会抛错，这是「引导记录」并发测试依赖的语义。
const Module = require('module')
const path = require('path')

const tables = { families: [], items: [], users: [] }
const deleted = []
const state = { openid: 'u1', seq: 0 }
const clone = d => JSON.parse(JSON.stringify(d))
const matches = (doc, where) => Object.keys(where).every(k => {
  const w = where[k]
  if (w && w.op === 'exists') return (doc[k] !== undefined) === w.v
  return Array.isArray(doc[k]) ? doc[k].indexOf(w) !== -1 : doc[k] === w
})
function applyPatch(d, data) {
  Object.keys(data).forEach(k => {
    const val = data[k]
    if (val && val.op === 'addToSet') { if (d[k].indexOf(val.v) === -1) d[k].push(val.v) }
    else if (val && val.op === 'pull') d[k] = d[k].filter(x => x !== val.v)
    else if (val && val.op === 'remove') delete d[k]
    else d[k] = clone(val)
  })
}

const db = {
  command: {
    addToSet: v => ({ op: 'addToSet', v }),
    pull: v => ({ op: 'pull', v }),
    exists: v => ({ op: 'exists', v }),
    remove: () => ({ op: 'remove' })
  },
  collection(name) {
    const rows = () => tables[name]
    const query = (where, skip, lim) => ({
      skip: n => query(where, n, lim),
      limit: n => query(where, skip, n),
      get: async () => ({ data: rows().filter(d => matches(d, where)).slice(skip, lim == null ? undefined : skip + lim).map(clone) }),
      remove: async () => { tables[name] = rows().filter(d => !matches(d, where)) },
      update: async ({ data }) => { rows().filter(d => matches(d, where)).forEach(d => applyPatch(d, data)) }
    })
    return Object.assign(query({}, 0, null), {
      where: w => query(w, 0, null),
      add: async ({ data }) => {
        const _id = data._id || ('id' + (++state.seq))
        if (rows().some(d => d._id === _id)) throw new Error('duplicate key: _id ' + _id)
        rows().push(Object.assign({ _openid: state.openid }, clone(data), { _id }))
        return { _id }
      },
      doc: id => ({
        get: async () => { const d = rows().find(x => x._id === id); if (!d) throw new Error('document does not exist'); return { data: clone(d) } },
        update: async ({ data }) => {
          const d = rows().find(x => x._id === id)
          if (!d) throw new Error('document does not exist')
          applyPatch(d, data)
        },
        remove: async () => { const i = rows().findIndex(x => x._id === id); if (i >= 0) rows().splice(i, 1) }
      })
    })
  }
}

const sdk = {
  DYNAMIC_CURRENT_ENV: 'DYNAMIC',
  init: opt => { sdk.initOpt = opt },
  database: () => db,
  getWXContext: () => ({ OPENID: state.openid }),
  deleteFile: async ({ fileList }) => { deleted.push.apply(deleted, fileList) }
}

// 加载云函数入口，期间把 require('wx-server-sdk') 指向假 SDK
function loadFn(name) {
  const orig = Module._load
  Module._load = function (req) { return req === 'wx-server-sdk' ? sdk : orig.apply(this, arguments) }
  try { return require(path.join(__dirname, '..', 'cloudfunctions', name, 'index.js')).main }
  finally { Module._load = orig }
}

// 以某个 OPENID 的身份调用
const as = (who, fn, ev) => { state.openid = who; return fn(ev) }

module.exports = { tables, deleted, sdk, loadFn, as }
