// 物品云函数：list / get / add / update / remove / adjustQuantity
// 每次调用先按 OPENID 查出调用者所在家庭，所有读写都限定在该家庭内；
// event 里不接受 familyId，避免越权。
const cloud = require('wx-server-sdk')
const lib = require('./lib.js')
const access = require('./access.js')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const { AppError } = lib
const BATCH = 100
const MAX_ITEMS = 1000

async function requireFamily(openid) {
  const r = await db.collection('families').where({ members: openid }).limit(1).get()
  const family = r.data[0]
  if (!family || !lib.isMember(family, openid)) throw new AppError('NO_FAMILY', '请先创建或加入家庭')
  return family
}

// 老数据没有的新字段给安全默认值；迁移前的旧 location 文本不返回（位置以 locationId 为准）
function toClient(doc) {
  const o = Object.assign({ locationId: '', categoryId: '', placePhoto: '', lowStock: null, alertDays: null }, doc, { id: doc._id })
  delete o._id
  delete o._openid
  delete o.familyId
  delete o.location
  return o
}

// 取本家庭的物品；不存在或属于别的家庭一律按「不存在」处理，不暴露别家数据是否存在
async function getOwned(family, id) {
  if (typeof id !== 'string' || !id) throw new AppError('INVALID_INPUT', '缺少物品 id')
  let doc = null
  try { doc = (await db.collection('items').doc(id).get()).data } catch (e) { /* 文档不存在 */ }
  if (!doc || doc.familyId !== family._id) throw new AppError('NOT_FOUND', '物品不存在')
  return doc
}

function checked(input, family) {
  const r = lib.validateItem(input, family._id, (family.locations || []).map(l => l.id), (family.categories || []).map(c => c.id))
  if (!r.ok) throw new AppError('INVALID_INPUT', r.message)
  return r.value
}

function dropFile(fileID) {
  if (fileID) return cloud.deleteFile({ fileList: [fileID] }).catch(() => {})
}

// shortcut: 单个家庭最多取 1000 件，超出的看不到；家庭库存规模下够用，需要时改成分页接口。
async function list(family) {
  const out = []
  while (out.length < MAX_ITEMS) {
    const r = await db.collection('items').where({ familyId: family._id }).skip(out.length).limit(BATCH).get()
    out.push.apply(out, r.data)
    if (r.data.length < BATCH) break
  }
  return out.map(toClient)
}

async function add(family, event) {
  const value = checked(event.item, family)
  const now = Date.now()
  const doc = Object.assign({}, value, { familyId: family._id, createdAt: now, updatedAt: now })
  const r = await db.collection('items').add({ data: doc })
  return toClient(Object.assign({ _id: r._id }, doc))
}

async function update(family, event) {
  const old = await getOwned(family, event.id)
  const value = checked(event.item, family)
  const patch = Object.assign({}, value, { updatedAt: Date.now() })
  await db.collection('items').doc(old._id).update({ data: patch })
  // 换掉或删除的照片（物品照片、放置位置照片）清理云端旧文件
  if (old.photo && old.photo !== value.photo) await dropFile(old.photo)
  if (old.placePhoto && old.placePhoto !== value.placePhoto) await dropFile(old.placePhoto)
  return toClient(Object.assign({}, old, patch))
}

async function remove(family, event) {
  const old = await getOwned(family, event.id)
  await db.collection('items').doc(old._id).remove()
  await dropFile(old.photo)
  await dropFile(old.placePhoto)
  return { removed: true }
}

// shortcut: 读后写，两人同一瞬间加减同一物品时后写覆盖先写；家庭场景可接受，需要精确再改用 _.inc + 事务。
async function adjustQuantity(family, event) {
  if (!lib.validateDelta(event.delta)) throw new AppError('INVALID_INPUT', '数量变化不正确')
  const old = await getOwned(family, event.id)
  const patch = { qty: lib.clampQty(old.qty, event.delta), updatedAt: Date.now() }
  await db.collection('items').doc(old._id).update({ data: patch })
  return toClient(Object.assign({}, old, patch))
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID
  try {
    if (!openid) throw new AppError('UNAUTHORIZED', '无法识别用户身份')
    await access.requireApproved(db, openid) // 白名单：只有 approved 用户能用业务接口
    event = event || {}
    const family = await requireFamily(openid)
    let data
    switch (event.action) {
      case 'list': data = await list(family); break
      case 'get': data = toClient(await getOwned(family, event.id)); break
      case 'add': data = await add(family, event); break
      case 'update': data = await update(family, event); break
      case 'remove': data = await remove(family, event); break
      case 'adjustQuantity': data = await adjustQuantity(family, event); break
      default: throw new AppError('INVALID_INPUT', '未知操作')
    }
    return { ok: true, data: data }
  } catch (e) {
    if (e instanceof AppError) return { ok: false, code: e.code, message: e.message }
    console.error('items error', event && event.action, e)
    return { ok: false, code: 'INTERNAL', message: '服务器错误，请稍后重试' }
  }
}
