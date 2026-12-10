const api = require('../../utils/api.js')
const store = require('../../utils/store.js')

const STATUS_TEXT = { pending: '待审核', approved: '已通过', disabled: '已禁用' }
// op -> [目标状态, 确认文案]。拒绝和禁用在数据上都是 disabled。
const OPS = {
  approve: ['approved', '通过'], reject: ['disabled', '拒绝'],
  disable: ['disabled', '禁用'], restore: ['approved', '恢复']
}

Page({
  data: { filter: 'all', filters: [], shown: [] },

  onShow() { this.load() },

  // 权限由云函数校验；非管理员进来会被云函数拒绝并退回
  load() {
    return api.listUsers().then(users => {
      this.users = users
      this.refresh()
    }).catch(e => {
      wx.showToast({ title: e.message, icon: 'none' })
      if (e.code === 'FORBIDDEN') setTimeout(() => wx.navigateBack(), 1200)
    })
  },

  refresh() {
    const users = (this.users || []).map(u => Object.assign({}, u, {
      statusText: STATUS_TEXT[u.status] || u.status, createdText: store.formatTime(u.createdAt)
    }))
    const count = s => users.filter(u => u.status === s).length
    const filters = [{ key: 'all', text: '全部', count: users.length }, { key: 'pending', text: '待审核', count: count('pending') },
      { key: 'approved', text: '已通过', count: count('approved') }, { key: 'disabled', text: '已禁用', count: count('disabled') }]
    const f = this.data.filter
    this.setData({ filters: filters, shown: f === 'all' ? users : users.filter(u => u.status === f) })
  },

  onFilter(e) { this.setData({ filter: e.currentTarget.dataset.key }, () => this.refresh()) },

  act(e) {
    const id = e.currentTarget.dataset.id
    const op = OPS[e.currentTarget.dataset.op]
    if (!op) return
    wx.showModal({
      title: op[1] + '用户',
      content: '确定要' + op[1] + '这位用户吗？',
      success: r => {
        if (!r.confirm) return
        api.setStatus(id, op[0])
          .then(() => this.load())
          .catch(e2 => wx.showToast({ title: e2.message, icon: 'none' }))
      }
    })
  }
})
