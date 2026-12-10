const store = require('../../utils/store.js')
const api = require('../../utils/api.js')
const migrate = require('../../utils/migrate.js')

Page({
  data: {
    ready: false, error: '', family: null, isAdmin: false,
    list: [], total: 0, keyword: '', location: '', locations: [], tag: 'all', tags: [], categoryId: '', categoryChips: [],
    legacyCount: 0, familyName: '', joinCode: ''
  },

  onShow() { this.init() },

  // 先确认有没有家庭，有则拉物品
  init() {
    wx.showLoading({ title: '加载中', mask: true })
    // 先确认登录态；不是已通过的用户就回登录页（业务云函数本身也会拒绝，这里只是少一次无谓调用）
    return api.getMe().then(me => {
      if (!me || me.status !== 'approved') { wx.reLaunch({ url: '/pages/login/login' }); return null }
      this.setData({ isAdmin: me.role === 'admin' })
      return api.getMyFamily().then(family => {
        getApp().globalData.family = family
        this.setData({ ready: true, error: '', family: family, legacyCount: migrate.pendingCount() })
        return family ? this.load() : null
      })
    }).catch(e => this.setData({ ready: true, error: e.message }))
      .then(() => wx.hideLoading(), () => wx.hideLoading())
  },

  load() {
    return api.list().then(items => {
      this.all = items
      getApp().globalData.items = items // 编辑页按「同名物品最近的分类」预填分类时用，不再额外调用云函数
      this.refresh()
    })
  },

  // 顺序：搜索 + 位置 + 分类先筛，标签上的数量按这个结果统计（所以「厨房里快过期」的数量是对的），再按标签筛出列表
  refresh() {
    const family = this.data.family
    const cats = (family && family.categories) || []
    const all = store.attachCategoryNames(store.attachLocationNames(this.all || [], family && family.locations), cats)
    this.named = all
    let location = this.data.location
    const locations = store.locationsOf(all)
    if (location && locations.indexOf(location) === -1) location = '' // 该位置已无物品
    const t = store.today()
    let categoryId = this.data.categoryId
    if (categoryId && categoryId !== store.NO_CATEGORY && !cats.some(c => c.id === categoryId)) categoryId = '' // 该分类已被删除
    const categoryChips = [{ id: '', text: '全部分类' }].concat(cats.map(c => ({ id: c.id, text: c.name })), [{ id: store.NO_CATEGORY, text: '未分类' }])
    const base = store.filterItems(all.map(it => store.decorate(it, t)), { keyword: this.data.keyword, location: location, categoryId: categoryId })
    const counts = store.tagCounts(base)
    const tags = store.TAGS.map(x => ({ key: x[0], text: x[1], count: counts[x[0]] }))
    const list = store.sortByExpiry(base.filter(it => store.matchesTag(it, this.data.tag)))
    this.setData({ list: list, total: all.length, locations: locations, location: location, tags: tags, categoryId: categoryId, categoryChips: categoryChips })
  },

  onTag(e) { this.setData({ tag: e.currentTarget.dataset.tag }, () => this.refresh()) },

  onSearch(e) { this.setData({ keyword: e.detail.value }, () => this.refresh()) },

  onPickCategory(e) {
    this.setData({ categoryId: e.currentTarget.dataset.cat }, () => this.refresh())
  },

  onPickLocation(e) {
    this.setData({ location: e.currentTarget.dataset.loc }, () => this.refresh())
  },

  openDetail(e) { wx.navigateTo({ url: '/pages/detail/detail?id=' + e.currentTarget.dataset.id }) },

  add() { wx.navigateTo({ url: '/pages/edit/edit' }) },

  // ---------- 创建 / 加入家庭 ----------

  onFamilyName(e) { this.setData({ familyName: e.detail.value }) },
  onJoinCode(e) { this.setData({ joinCode: e.detail.value }) },

  createFamily() {
    this.run(api.createFamily(this.data.familyName.trim()), '创建失败')
  },

  joinFamily() {
    const code = this.data.joinCode.trim()
    if (!code) return wx.showToast({ title: '请输入邀请码', icon: 'none' })
    this.run(api.joinFamily(code), '加入失败')
  },

  run(promise, failTitle) {
    wx.showLoading({ title: '请稍候', mask: true })
    promise.then(() => { wx.hideLoading(); return this.init() })
      .catch(e => { wx.hideLoading(); wx.showToast({ title: e.message || failTitle, icon: 'none' }) })
  },

  // ---------- 菜单：邀请码 / 导出备份 / 离开家庭 ----------

  openMenu() {
    // 「用户管理」只对管理员显示；真正的权限校验在 admin 云函数里
    const menu = [['查看邀请码', this.showInvite], ['管理存放位置', () => wx.navigateTo({ url: '/pages/locations/locations' })],
      ['管理分类', () => wx.navigateTo({ url: '/pages/categories/categories' })],
      ['导出备份', this.exportBackup], ['离开家庭', this.leave]]
    if (this.data.isAdmin) menu.push(['用户管理', () => wx.navigateTo({ url: '/pages/admin/admin' })])
    wx.showActionSheet({
      itemList: menu.map(m => m[0]),
      success: r => menu[r.tapIndex][1].call(this)
    })
  },

  showInvite() {
    const code = this.data.family.inviteCode
    wx.showModal({
      title: '家庭邀请码',
      content: code + '\n\n把邀请码发给家人，对方在小程序里选择「输入邀请码加入」即可。',
      confirmText: '复制',
      success: r => { if (r.confirm) wx.setClipboardData({ data: code }) }
    })
  },

  // 导出方式选「复制到剪贴板」：开发者工具里不支持 shareFileMessage，且它只能发给微信聊天；
  // 剪贴板在模拟器和真机都可用，用户可粘贴到备忘录/文件传输助手。
  exportBackup() {
    const backup = store.buildBackup(this.data.family, this.named || [], Date.now())
    wx.setClipboardData({ data: JSON.stringify(backup, null, 2) })
  },

  leave() {
    wx.showModal({
      title: '离开家庭',
      content: '离开后将看不到这个家庭的物品。如果你是最后一位成员，家庭和所有物品会被永久删除。',
      confirmColor: '#fa5151',
      success: r => {
        if (r.confirm) this.run(api.leaveFamily().then(() => { this.all = [] }), '操作失败')
      }
    })
  },

  // ---------- v1 本地数据导入 ----------

  importLegacy() {
    wx.showModal({
      title: '导入本机数据',
      content: '把 v1 保存在本机的 ' + this.data.legacyCount + ' 件物品上传到当前家庭。成功后本机保留一份备份。',
      success: r => {
        if (!r.confirm) return
        wx.showLoading({ title: '导入中', mask: true })
        migrate.importAll(api, this.data.family, (done, total) => wx.showLoading({ title: '导入 ' + done + '/' + total, mask: true }))
          .then(res => {
            wx.hideLoading()
            let msg = '已导入 ' + res.imported + ' 件'
            if (res.photoFailed) msg += '，' + res.photoFailed + ' 张照片未能上传'
            if (res.failed) msg += '；' + res.failed + ' 件失败，可再次点击导入重试'
            wx.showModal({ title: '导入完成', content: msg, showCancel: false })
            return this.init()
          })
          .catch(e => { wx.hideLoading(); wx.showToast({ title: e.message || '导入失败', icon: 'none' }) })
      }
    })
  }
})
