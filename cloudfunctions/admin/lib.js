// admin 云函数的纯逻辑（不依赖 wx-server-sdk，可用 node 测试）。
const { AppError } = require('./access.js')

const STATUS_ORDER = { pending: 0, approved: 1, disabled: 2 }

// 待审核排最前，其次已通过、已禁用；同状态按注册时间（先注册的在前）
function sortUsers(users) {
  return users.slice().sort((a, b) =>
    (STATUS_ORDER[a.status] - STATUS_ORDER[b.status]) || (a.createdAt - b.createdAt))
}

// 目标用户 id 校验。OPENID 只含字母数字、下划线、连字符
function validateTargetId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id) && id.indexOf('__') !== 0
}

// 改状态的规则。newStatus 只能是 approved / disabled；名单里的管理员不能被禁用或拒绝（也就包括不能禁用自己）。
// 管理员由环境变量管理，小程序里不提供任命/降级。通过则返回 undefined，否则抛 AppError。
function checkStatusChange(target, newStatus, isAdminId) {
  if (newStatus !== 'approved' && newStatus !== 'disabled') throw new AppError('INVALID_INPUT', '状态不正确')
  if (newStatus === 'disabled' && isAdminId(target._id)) throw new AppError('INVALID_INPUT', '管理员不能被禁用或拒绝')
}

function view(u, callerId, isAdminId) {
  return {
    id: u._id, nickname: u.nickname || '', avatarFileId: u.avatarFileId || '',
    status: u.status, isAdmin: !!isAdminId && isAdminId(u._id), createdAt: u.createdAt, approvedAt: u.approvedAt || 0,
    isSelf: u._id === callerId
  }
}

module.exports = { AppError, sortUsers, validateTargetId, checkStatusChange, view }
