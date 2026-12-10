// 家庭云函数：createFamily / joinFamily / getMyFamily / leaveFamily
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
  return { id: f._id, name: f.name, inviteCode: f.inviteCode, memberCount: f.members.length, createdAt: f.createdAt }
}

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
  const doc = { name: name.value, inviteCode: await uniqueInviteCode(), members: [openid], createdAt: Date.now() }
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
  return view(family)
}

async function getMyFamily(openid) {
  const f = await findMyFamily(openid)
  return f ? view(f) : null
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
  const files = items.data.map(i => i.photo).filter(Boolean)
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
      default: throw new AppError('INVALID_INPUT', '未知操作')
    }
    return { ok: true, data: data }
  } catch (e) {
    if (e instanceof AppError) return { ok: false, code: e.code, message: e.message }
    console.error('family error', event && event.action, e)
    return { ok: false, code: 'INTERNAL', message: '服务器错误，请稍后重试' }
  }
}
