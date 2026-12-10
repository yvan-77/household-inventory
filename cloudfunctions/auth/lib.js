// auth 云函数的纯逻辑（不依赖 wx-server-sdk，可用 node 测试）。
const access = require('./access.js')

const { AppError } = access

const NICKNAME_MAX = 20

// 资料更新：只处理 event 里出现的字段；昵称可清空，头像 fileID 必须在云存储 avatars/ 目录下。
// 成功：{ ok:true, value:{ nickname?, avatarFileId? } }；失败：{ ok:false, message }
function validateProfile(input) {
  if (!input || typeof input !== 'object') return { ok: false, message: '资料不正确' }
  const value = {}
  if (input.nickname !== undefined) {
    if (typeof input.nickname !== 'string') return { ok: false, message: '昵称不正确' }
    const n = input.nickname.trim()
    if (n.length > NICKNAME_MAX) return { ok: false, message: '昵称最长 ' + NICKNAME_MAX + ' 个字' }
    if (/[\u0000-\u001f\u007f]/.test(n)) return { ok: false, message: '昵称含有非法字符' }
    value.nickname = n
  }
  if (input.avatarFileId !== undefined) {
    const a = input.avatarFileId
    if (a !== '' && !(typeof a === 'string' && a.indexOf('cloud://') === 0 && a.length <= 300 && a.indexOf('/avatars/') !== -1)) {
      return { ok: false, message: '头像不正确' }
    }
    value.avatarFileId = a
  }
  if (!Object.keys(value).length) return { ok: false, message: '没有要更新的内容' }
  return { ok: true, value: value }
}

// 返回给客户端的自己的信息。openid 是用户自己的标识，等待页展示它，方便复制给管理员配置名单。
// role 以环境变量名单为准（名单移除后立即不再显示为管理员），不直接信库里的字段。
function view(u, openid) {
  return {
    openid: openid, nickname: u.nickname || '', avatarFileId: u.avatarFileId || '',
    role: access.isAdminId(openid) ? 'admin' : 'member', status: u.status, createdAt: u.createdAt, approvedAt: u.approvedAt || 0
  }
}

module.exports = { AppError, NICKNAME_MAX, validateProfile, view }
