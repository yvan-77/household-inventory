const api = require('../../utils/api.js')

// 物品分类的增删改。校验（长度、重复、被占用）都在 family 云函数里，这里只负责交互和提示。
Page({
  data: { categories: [], loaded: false },

  onShow() { this.load() },

  load() {
    return api.getMyFamily().then(family => this.apply(family))
      .catch(e => wx.showToast({ title: e.message, icon: 'none' }))
  },

  // 云函数返回更新后的家庭信息；同步首页缓存，编辑页的分类选择也用它
  apply(family) {
    getApp().globalData.family = family
    this.setData({ categories: (family && family.categories) || [], loaded: true })
  },

  run(promise) {
    return promise.then(f => this.apply(f)).catch(e => wx.showToast({ title: e.message, icon: 'none' }))
  },

  add() {
    wx.showModal({
      title: '新增分类', editable: true, placeholderText: '分类名称，最长 10 个字',
      success: r => { if (r.confirm) this.run(api.addCategory((r.content || '').trim())) }
    })
  },

  rename(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '重命名「' + e.currentTarget.dataset.name + '」', editable: true, placeholderText: '新名称，最长 10 个字',
      success: r => { if (r.confirm) this.run(api.renameCategory(id, (r.content || '').trim())) }
    })
  },

  remove(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '删除分类',
      content: '确定删除「' + e.currentTarget.dataset.name + '」吗？',
      confirmColor: '#FF3B30',
      success: r => { if (r.confirm) this.run(api.removeCategory(id)) }
    })
  }
})
