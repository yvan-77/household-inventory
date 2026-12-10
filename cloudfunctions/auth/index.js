// 登录云函数：login / getMe / updateProfile
// 登录不需要用户授权弹窗：OPENID 由云函数通过 cloud.getWXContext() 取得，客户端无法伪造。
//
// 管理员来自环境变量 ADMIN_OPENIDS（见 access.js）。每次 login 都重新对照名单：
//   在名单里  -> role=admin, status=approved（即使之前被禁用或还是 pending）
//   不在名单  -> 新用户 pending；老用户若曾是 admin 则降为 member，status 不动（不自动禁用）
// 名单为空时所有人都是 pending，不报错。
// 用户记录的 _id 就是 OPENID，同一个人并发重复登录也只会有一条。
const cloud = require('wx-server-sdk')
const lib = require('./lib.js')
const access = require('./access.js')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const { AppError } = lib

async function login(openid) {
  const isAdmin = access.isAdminId(openid)
  const now = Date.now()
  const existing = await access.getUser(db, openid)
  if (existing) {
    let patch = null
    if (isAdmin && (existing.role !== 'admin' || existing.status !== 'approved')) {
      patch = { role: 'admin', status: 'approved', approvedAt: now, approvedBy: 'ADMIN_OPENIDS' }
    } else if (!isAdmin && existing.role === 'admin') {
      patch = { role: 'member' }
    }
    if (!patch) return lib.view(existing, openid)
    await db.collection('users').doc(openid).update({ data: patch })
    return lib.view(Object.assign({}, existing, patch), openid)
  }

  const user = Object.assign({ _id: openid, nickname: '', avatarFileId: '', createdAt: now },
    isAdmin
      ? { role: 'admin', status: 'approved', approvedAt: now, approvedBy: 'ADMIN_OPENIDS' }
      : { role: 'member', status: 'pending', approvedAt: 0, approvedBy: '' })
  try {
    await db.collection('users').add({ data: user })
  } catch (e) {
    const again = await access.getUser(db, openid) // 同一个人并发登录，另一次已经建好
    if (!again) throw e
    return lib.view(again, openid)
  }
  return lib.view(user, openid)
}

async function getMe(openid) {
  const u = await access.getUser(db, openid)
  return u ? lib.view(u, openid) : null
}

// pending / disabled 的用户也可以改自己的资料，方便管理员认出是谁；但必须已经登录过
async function updateProfile(openid, event) {
  const u = await access.getUser(db, openid)
  if (!u) throw new AppError('UNAUTHORIZED', '请先登录')
  const r = lib.validateProfile(event)
  if (!r.ok) throw new AppError('INVALID_INPUT', r.message)
  await db.collection('users').doc(openid).update({ data: r.value })
  if (r.value.avatarFileId !== undefined && u.avatarFileId && u.avatarFileId !== r.value.avatarFileId) {
    await cloud.deleteFile({ fileList: [u.avatarFileId] }).catch(() => {})
  }
  return lib.view(Object.assign({}, u, r.value), openid)
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID
  try {
    if (!openid) throw new AppError('UNAUTHORIZED', '无法识别用户身份')
    event = event || {}
    let data
    switch (event.action) {
      case 'login': data = await login(openid); break
      case 'getMe': data = await getMe(openid); break
      case 'updateProfile': data = await updateProfile(openid, event); break
      default: throw new AppError('INVALID_INPUT', '未知操作')
    }
    return { ok: true, data: data }
  } catch (e) {
    if (e instanceof AppError) return { ok: false, code: e.code, message: e.message }
    console.error('auth error', event && event.action, e)
    return { ok: false, code: 'INTERNAL', message: '服务器错误，请稍后重试' }
  }
}
