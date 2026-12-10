// 管理员云函数：listUsers / setStatus
// 每次调用都先校验调用者 approved 且 OPENID 在环境变量 ADMIN_OPENIDS 名单里（access.requireAdmin）；前端隐藏入口只是体验。
const cloud = require('wx-server-sdk')
const lib = require('./lib.js')
const access = require('./access.js')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const { AppError } = lib
const BATCH = 100
const MAX_USERS = 1000

// shortcut: 最多取 1000 个用户，家庭用途够用；更多时改成分页接口。
async function allUsers() {
  const out = []
  while (out.length < MAX_USERS) {
    const r = await db.collection('users').skip(out.length).limit(BATCH).get()
    out.push.apply(out, r.data)
    if (r.data.length < BATCH) break
  }
  return out
}

async function listUsers(caller) {
  return lib.sortUsers(await allUsers()).map(u => lib.view(u, caller._id, access.isAdminId))
}

async function findTarget(users, id) {
  if (!lib.validateTargetId(id)) throw new AppError('INVALID_INPUT', '用户不正确')
  const t = users.find(u => u._id === id)
  if (!t) throw new AppError('NOT_FOUND', '用户不存在')
  return t
}

async function setStatus(caller, event) {
  const users = await allUsers()
  const target = await findTarget(users, event.id)
  lib.checkStatusChange(target, event.status, id => access.isAdminId(id))
  const patch = event.status === 'approved'
    ? { status: 'approved', approvedAt: Date.now(), approvedBy: caller._id }
    : { status: 'disabled' }
  await db.collection('users').doc(target._id).update({ data: patch })
  return lib.view(Object.assign({}, target, patch), caller._id, access.isAdminId)
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID
  try {
    const caller = await access.requireAdmin(db, openid)
    event = event || {}
    let data
    switch (event.action) {
      case 'listUsers': data = await listUsers(caller); break
      case 'setStatus': data = await setStatus(caller, event); break
      default: throw new AppError('INVALID_INPUT', '未知操作')
    }
    return { ok: true, data: data }
  } catch (e) {
    if (e instanceof AppError) return { ok: false, code: e.code, message: e.message }
    console.error('admin error', event && event.action, e)
    return { ok: false, code: 'INTERNAL', message: '服务器错误，请稍后重试' }
  }
}
