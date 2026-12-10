const store = require('../../utils/store.js')
const api = require('../../utils/api.js')
const migrate = require('../../utils/migrate.js')
const cache = require('../../utils/cache.js')

Page({
  data: {
    ready: false, error: '', family: null, isAdmin: false,
    list: [], total: 0, keyword: '', location: '', locations: [], tag: 'all', categoryId: '', categoryChips: [],
    tags: store.TAGS.map(x => ({ key: x[0], text: x[1], count: '' })), // 数据回来前先显示分段控件（没有数字）
    skeleton: [0, 1, 2, 3, 4], // 骨架屏占位行数
    legacyCount: 0, familyName: '', joinCode: ''
  },

  onShow() { this.init() },

  // 启动链路：
  //  1. 登录页（app 第一个页面）getMe 确认已通过，把 me 放进 globalData 后才跳到这里。
  //  2. 这里先用缓存立刻渲染（只在第 1 步确认过的用户才读，键带 openid），没有缓存就显示骨架屏。
  //  3. getMe 和 getMyFamily 互不依赖，并行请求（family 云函数自己也校验审核状态）。
  //  4. items.list 必须等 getMyFamily：它会在老家庭首次读取时完成位置/分类迁移，list 的结果依赖迁移完成。
  //     例外：本次有缓存时，说明这个家庭以前读过、迁移早已完成，list 与前两个一起并行，家庭 id 对得上就直接用。
  //  云端结果一律覆盖缓存；任何一步出现登录态错误码，api.js 会清缓存并跳回登录页。
  init() {
    const app = getApp()
    if (this.data.error) this.setData({ ready: false, error: '' }) // 点「重试」后回到骨架屏
    if (!this.data.ready) this.showCache(app.globalData.me && app.globalData.me.openid)
    const prefetch = this.cachedFamilyId ? api.list().catch(() => null) : null
    return Promise.all([api.getMe(), api.getMyFamily()]).then(r => {
      const me = r[0], family = r[1]
      if (!me || me.status !== 'approved') {
        cache.clearAll(cache.wxStorage())
        wx.reLaunch({ url: '/pages/login/login' })
        return null
      }
      app.globalData.me = me
      this.uid = me.openid
      cache.clearOthers(cache.wxStorage(), me.openid) // 换了用户：旧用户的缓存不留
      app.globalData.family = family
      if (this.cachedFamilyId && (!family || family.id !== this.cachedFamilyId)) { // 缓存属于别的家庭：丢弃
        this.all = []
        app.globalData.items = []
      }
      this.setData({ isAdmin: me.role === 'admin', ready: true, error: '', family: family, legacyCount: migrate.pendingCount() })
      if (!family) { cache.clear(cache.wxStorage(), me.openid); return null }
      if (prefetch && family.id === this.cachedFamilyId) return prefetch.then(items => items ? this.apply(items) : this.load())
      return this.load()
    }).catch(e => {
      if (api.AUTH_FAIL_CODES.indexOf(e.code) !== -1) return // api.js 已清缓存并跳登录页
      if (this.data.family && this.all) wx.showToast({ title: e.message, icon: 'none' }) // 已有内容（缓存或上次结果）：保留，只提示
      else this.setData({ ready: true, error: e.message })
    })
  },

  // 先显示缓存。缓存只用于首屏，云端返回后会覆盖。
  showCache(uid) {
    this.cachedFamilyId = ''
    const c = uid && cache.read(cache.wxStorage(), uid)
    if (!c) return
    const app = getApp()
    this.cachedFamilyId = c.family.id
    this.all = c.items
    app.globalData.family = c.family
    app.globalData.items = c.items
    this.setData({ ready: true, family: c.family, legacyCount: migrate.pendingCount() })
    this.refresh()
  },

  load() {
    return api.list().then(items => this.apply(items))
  },

  apply(items) {
    this.all = items
    getApp().globalData.items = items // 编辑页按「同名物品最近的分类」预填分类时用，不再额外调用云函数
    cache.write(cache.wxStorage(), this.uid, this.data.family, items, Date.now())
    this.refresh()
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
      confirmColor: '#FF3B30',
      success: r => {
        if (r.confirm) this.run(api.leaveFamily().then(() => { this.all = []; this.cachedFamilyId = '' }), '操作失败')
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
