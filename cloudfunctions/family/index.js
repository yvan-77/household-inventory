// 家庭云函数：createFamily / joinFamily / getMyFamily / leaveFamily / addLocation / renameLocation / removeLocation / addCategory / renameCategory / removeCategory
// 身份只信任 cloud.getWXContext().OPENID，不读 event 里的任何用户标识。
const cloud = require('wx-server-sdk')
const lib = require('./lib.js')
const access = require('./access.js')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const { AppError } = lib

async function findMyFamily(openid) {
  const r = await db.collection('families').where({ members: openid }).limit(1).get()
  return r.data[0] || null
}

function view(f) {
  return {
    id: f._id, name: f.name, inviteCode: f.inviteCode, memberCount: f.members.length, createdAt: f.createdAt,
    locations: (f.locations || []).map(l => ({ id: l.id, name: l.name })),
    categories: (f.categories || []).map(c => ({ id: c.id, name: c.name, key: c.key || '' }))
  }
}

const presetLocations = () => lib.planLocations([])

// 旧家庭（没有 locations 字段）首次读取时迁移，幂等：
//  1. 用「预置位置 + 旧物品里出现过的不重复位置文本」写入 families.locations。
//     条件更新 where locations 不存在，并发时只有一个写入成功，之后都以库里实际写入的列表为准。
//  2. 把带旧 location 文本的物品改为指向 locationId，并删掉旧文本字段。已有 locationId 的物品跳过。
//  3. 最后打上 locationsMigrated 标记。中途失败时标记不会写入，下次读取从断点继续，不会产生重复位置。
// shortcut: 一次最多处理 1000 件物品，每 20 件并发更新一批；家庭库存规模下够用，云函数默认超时较短时会分多次读取才迁完。
async function migrateLocations(family) {
  if (family.locationsMigrated === true) return family
  const col = db.collection('families')
  const items = (await db.collection('items').where({ familyId: family._id }).limit(1000).get()).data
  if (!Array.isArray(family.locations)) {
    const locations = lib.planLocations(items.map(i => i.location))
    await col.where({ _id: family._id, locations: _.exists(false) }).update({ data: { locations: locations } })
    family = (await col.doc(family._id).get()).data
  }
  const todo = items.filter(i => i.locationId === undefined && 'location' in i)
  for (let i = 0; i < todo.length; i += 20) {
    await Promise.all(todo.slice(i, i + 20).map(it => db.collection('items').doc(it._id).update({
      data: { locationId: lib.matchLegacyLocation(it.location, family.locations), location: _.remove() }
    })))
  }
  await col.doc(family._id).update({ data: { locationsMigrated: true } })
  family.locationsMigrated = true
  return family
}

// 老家庭没有 categories 字段时补上预置分类（不动老物品，物品没有 categoryId 就是「未分类」）。
// 条件写入只在字段不存在时生效，并发时只有一个写入成功，之后以库里实际写入的为准；已有字段时不产生任何数据库调用。
async function ensureCategories(family) {
  if (Array.isArray(family.categories)) return family
  const col = db.collection('families')
  await col.where({ _id: family._id, categories: _.exists(false) }).update({ data: { categories: lib.presetCategories() } })
  return (await col.doc(family._id).get()).data
}

const ensureMigrated = async family => ensureCategories(await migrateLocations(family))

// 邀请码防重复：先查再写。并发撞码概率极低；要彻底杜绝，在控制台给 families.inviteCode 建唯一索引（见 README）。
async function uniqueInviteCode() {
  for (let i = 0; i < 10; i++) {
    const code = lib.genInviteCode()
    const r = await db.collection('families').where({ inviteCode: code }).limit(1).get()
    if (r.data.length === 0) return code
  }
  throw new AppError('INTERNAL', '生成邀请码失败，请重试')
}

async function createFamily(openid, event) {
  if (await findMyFamily(openid)) throw new AppError('ALREADY_IN_FAMILY', '你已经在一个家庭里了')
  const name = lib.validateFamilyName(event.name)
  if (!name.ok) throw new AppError('INVALID_INPUT', name.message)
  const doc = { name: name.value, inviteCode: await uniqueInviteCode(), members: [openid], createdAt: Date.now(), locations: presetLocations(), locationsMigrated: true, categories: lib.presetCategories() }
  const r = await db.collection('families').add({ data: doc })
  return view(Object.assign({ _id: r._id }, doc))
}

async function joinFamily(openid, event) {
  if (await findMyFamily(openid)) throw new AppError('ALREADY_IN_FAMILY', '你已经在一个家庭里了')
  const code = lib.normalizeInviteCode(event.inviteCode)
  if (!code) throw new AppError('INVALID_INPUT', '邀请码是 6 位字母和数字')
  const r = await db.collection('families').where({ inviteCode: code }).limit(1).get()
  const family = r.data[0]
  if (!family) throw new AppError('NOT_FOUND', '邀请码不存在')
  if (family.members.length >= lib.MAX_MEMBERS) throw new AppError('FAMILY_FULL', '家庭成员已满')
  await db.collection('families').doc(family._id).update({ data: { members: _.addToSet(openid) } })
  if (!lib.isMember(family, openid)) family.members = family.members.concat(openid)
  return view(await ensureMigrated(family))
}

async function getMyFamily(openid) {
  const f = await findMyFamily(openid)
  return f ? view(await ensureMigrated(f)) : null
}

// ---------- 存放位置 / 物品分类：家庭成员都能增删改，机制相同，用 cfg 区分 ----------
// shortcut: 列表整体读后写，两位成员同一瞬间改同一个列表时后写覆盖先写；家庭场景可接受。
const LOCATIONS = {
  field: 'locations', itemField: 'locationId', label: '位置', max: lib.MAX_LOCATIONS, inUse: 'LOCATION_IN_USE',
  validateName: lib.validateLocationName, validateId: lib.validateLocationId, newId: lib.newLocationId
}
const CATEGORIES = {
  field: 'categories', itemField: 'categoryId', label: '分类', max: lib.MAX_CATEGORIES, inUse: 'CATEGORY_IN_USE',
  validateName: lib.validateCategoryName, validateId: lib.validateCategoryId, newId: lib.newCategoryId
}

async function myMigratedFamily(openid) {
  const f = await findMyFamily(openid)
  if (!f) throw new AppError('NOT_IN_FAMILY', '你还没有加入家庭')
  return ensureMigrated(f)
}

async function saveList(family, cfg, list) {
  await db.collection('families').doc(family._id).update({ data: { [cfg.field]: list } })
  return view(Object.assign({}, family, { [cfg.field]: list }))
}

function findEntry(family, cfg, id) {
  if (!cfg.validateId(id)) throw new AppError('INVALID_INPUT', cfg.label + '不正确')
  const entry = family[cfg.field].find(l => l.id === id)
  if (!entry) throw new AppError('NOT_FOUND', cfg.label + '不存在')
  return entry
}

async function addEntry(cfg, openid, event) {
  const family = await myMigratedFamily(openid)
  const name = cfg.validateName(event.name, family[cfg.field])
  if (!name.ok) throw new AppError('INVALID_INPUT', name.message)
  if (family[cfg.field].length >= cfg.max) throw new AppError('INVALID_INPUT', cfg.label + '数量已达上限')
  return saveList(family, cfg, family[cfg.field].concat({ id: cfg.newId(), name: name.value }))
}

// 重命名只改 name，id 和预置分类的 key 保持不变
async function renameEntry(cfg, openid, event) {
  const family = await myMigratedFamily(openid)
  const entry = findEntry(family, cfg, event.id)
  const name = cfg.validateName(event.name, family[cfg.field], entry.id)
  if (!name.ok) throw new AppError('INVALID_INPUT', name.message)
  return saveList(family, cfg, family[cfg.field].map(l => l.id === entry.id ? Object.assign({}, l, { name: name.value }) : l))
}

// 还有物品在用就拒绝。shortcut: 检查和删除之间有人给物品选了它的话，该物品会指向不存在的项，
// 客户端按「未设置/未分类」显示；窗口极小，接受。
async function removeEntry(cfg, openid, event) {
  const family = await myMigratedFamily(openid)
  const entry = findEntry(family, cfg, event.id)
  const used = await db.collection('items').where({ familyId: family._id, [cfg.itemField]: entry.id }).limit(1).get()
  if (used.data.length) throw new AppError(cfg.inUse, '还有物品在用「' + entry.name + '」，请先把物品挪到别的' + cfg.label)
  return saveList(family, cfg, family[cfg.field].filter(l => l.id !== entry.id))
}

// 最后一个成员退出时删除家庭、物品与照片。
// shortcut: 一次最多处理 1000 件物品，超出的需手动清理；有需要再分批。
async function leaveFamily(openid) {
  const family = await findMyFamily(openid)
  if (!family) throw new AppError('NOT_IN_FAMILY', '你还没有加入家庭')
  if (family.members.length > 1) {
    await db.collection('families').doc(family._id).update({ data: { members: _.pull(openid) } })
    return { deleted: false }
  }
  const items = await db.collection('items').where({ familyId: family._id }).limit(1000).get()
  const files = items.data.reduce((a, i) => a.concat(i.photo, i.placePhoto), []).filter(Boolean)
  for (let i = 0; i < files.length; i += 50) {
    await cloud.deleteFile({ fileList: files.slice(i, i + 50) }).catch(() => {})
  }
  await db.collection('items').where({ familyId: family._id }).remove()
  await db.collection('families').doc(family._id).remove()
  return { deleted: true }
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID
  try {
    if (!openid) throw new AppError('UNAUTHORIZED', '无法识别用户身份')
    await access.requireApproved(db, openid) // 白名单：只有 approved 用户能用业务接口
    event = event || {}
    let data
    switch (event.action) {
      case 'createFamily': data = await createFamily(openid, event); break
      case 'joinFamily': data = await joinFamily(openid, event); break
      case 'getMyFamily': data = await getMyFamily(openid); break
      case 'leaveFamily': data = await leaveFamily(openid); break
      case 'addLocation': data = await addEntry(LOCATIONS, openid, event); break
      case 'renameLocation': data = await renameEntry(LOCATIONS, openid, event); break
      case 'removeLocation': data = await removeEntry(LOCATIONS, openid, event); break
      case 'addCategory': data = await addEntry(CATEGORIES, openid, event); break
      case 'renameCategory': data = await renameEntry(CATEGORIES, openid, event); break
      case 'removeCategory': data = await removeEntry(CATEGORIES, openid, event); break
      default: throw new AppError('INVALID_INPUT', '未知操作')
    }
    return { ok: true, data: data }
  } catch (e) {
    if (e instanceof AppError) return { ok: false, code: e.code, message: e.message }
    console.error('family error', event && event.action, e)
    return { ok: false, code: 'INTERNAL', message: '服务器错误，请稍后重试' }
  }
}
