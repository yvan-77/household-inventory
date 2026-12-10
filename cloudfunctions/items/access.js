// 访问控制（白名单）共用逻辑。
// 云函数目录之间不能互相 require，所以 family / items / auth / admin 四个目录各放一份内容完全相同的拷贝；
// tests/auth.test.js 和 tests/check-project.js 会比对四份是否一致。修改时请用 cp 同步到其余三处。
//
// users 集合：_id = 用户 OPENID（所以一个人只会有一条记录，重复插入会被数据库拒绝），
// 字段 nickname / avatarFileId / role(admin|member) / status(pending|approved|disabled) /
// createdAt / approvedAt / approvedBy。
//
// 管理员由云函数环境变量 ADMIN_OPENIDS（英文逗号分隔的 OPENID）决定，不存数据库、不写进代码。
// 只有 auth（登录时同步 role/status）和 admin（权限校验）两个函数需要配置它；
// family / items 只检查 users 表里的 status === 'approved'，不读环境变量。

class AppError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

// 这几个错误码表示「当前登录态不可用」，小程序端 api.js 收到后统一跳回登录页
const AUTH_FAIL_CODES = ['UNAUTHORIZED', 'PENDING', 'DISABLED']

// 解析 ADMIN_OPENIDS：按逗号分隔，去空格，忽略空项。未配置时返回空数组（所有人都是普通用户，不报错）。
function parseAdminIds(raw) {
  return String(raw == null ? '' : raw).split(',').map(s => s.trim()).filter(Boolean)
}

// 每次调用都重新读环境变量，名单变化在函数实例重启/配置更新后生效
function isAdminId(openid, raw) {
  return !!openid && parseAdminIds(raw === undefined ? process.env.ADMIN_OPENIDS : raw).indexOf(openid) !== -1
}

async function getUser(db, id) {
  const r = await db.collection('users').where({ _id: id }).limit(1).get()
  return r.data[0] || null
}

// 纯逻辑：用户记录是否放行
function checkApproved(user) {
  if (!user) throw new AppError('UNAUTHORIZED', '请先登录')
  if (user.status === 'approved') return user
  if (user.status === 'pending') throw new AppError('PENDING', '等待管理员审核')
  if (user.status === 'disabled') throw new AppError('DISABLED', '账号已被禁用，请联系管理员')
  throw new AppError('UNAUTHORIZED', '账号状态异常')
}

// 业务云函数入口调用：调用者必须是已登录且 approved 的用户。
async function requireApproved(db, openid) {
  if (!openid) throw new AppError('UNAUTHORIZED', '无法识别用户身份')
  return checkApproved(await getUser(db, openid))
}

// 管理员：必须已登录且 approved，并且 OPENID 在环境变量名单里（不信数据库里的 role 字段）
async function requireAdmin(db, openid) {
  const user = await requireApproved(db, openid)
  if (!isAdminId(openid)) throw new AppError('FORBIDDEN', '需要管理员权限')
  return user
}

module.exports = { AppError, AUTH_FAIL_CODES, parseAdminIds, isAdminId, getUser, checkApproved, requireApproved, requireAdmin }
