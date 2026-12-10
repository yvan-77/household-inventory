const api = require('../../utils/api.js')
const cache = require('../../utils/cache.js')

// 状态：loading 检查中 / guest 未登录 / pending 待审核 / disabled 已禁用 / error 出错
Page({
  data: { state: 'loading', error: '', openid: '', avatar: '', nickname: '', busy: false },

  onShow() { this.check() },

  // 已有账号：approved 直接进首页；pending/disabled 再调一次 login 与管理员名单同步（幂等），再显示对应页面
  // 第一次进来 state 是 loading（居中小转圈）；之后的「刷新 / 重试」留在当前页面，只在按钮里转圈
  check() {
    this.setData({ busy: true })
    return api.getMe()
      .then(me => {
        if (me && me.status !== 'approved') return api.login()
        return me
      })
      .then(me => this.route(me))
      .catch(e => this.setData({ state: 'error', error: e.message }))
      .then(() => this.setData({ busy: false }))
  },

  route(me) {
    if (!me) { cache.clearAll(cache.wxStorage()); return this.setData({ state: 'guest' }) }
    if (me.status === 'approved') {
      getApp().globalData.me = me // 首页据此知道「刚确认过已通过」，可以先用该用户的缓存渲染
      return wx.reLaunch({ url: '/pages/index/index' })
    }
    cache.clearAll(cache.wxStorage()) // 未通过/已禁用的用户不能看到缓存数据
    this.setData({ state: me.status === 'disabled' ? 'disabled' : 'pending', openid: me.openid })
  },

  // ---------- 可选资料：头像、昵称，可跳过 ----------

  onChooseAvatar(e) { this.setData({ avatar: e.detail.avatarUrl }) },

  onNickname(e) { this.setData({ nickname: e.detail.value }) },

  login() {
    if (this.busy) return
    this.busy = true
    this.setData({ busy: true })
    api.login()
      .then(me => this.saveProfile().then(() => me))
      .then(me => this.route(me))
      .catch(e => wx.showToast({ title: e.message || '登录失败', icon: 'none' }))
      .then(() => { this.busy = false; this.setData({ busy: false }) })
  },

  // 资料保存失败不影响登录
  saveProfile() {
    const nickname = this.data.nickname.trim()
    if (!this.data.avatar && !nickname) return Promise.resolve()
    const upload = this.data.avatar ? api.uploadAvatar(this.data.avatar) : Promise.resolve(undefined)
    return upload.then(fileID => {
      const p = {}
      if (nickname) p.nickname = nickname
      if (fileID) p.avatarFileId = fileID
      return api.updateProfile(p)
    }).catch(() => wx.showToast({ title: '头像或昵称未保存', icon: 'none' }))
  },

  copyId() { wx.setClipboardData({ data: this.data.openid }) }
})
