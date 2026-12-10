const store = require('../../utils/store.js')
const api = require('../../utils/api.js')

// 位置名、分类名来自首页缓存的家庭信息（globalData.family.locations / categories）
function show(it) {
  const family = getApp().globalData.family
  const named = store.attachCategoryNames(store.attachLocationNames([it], family && family.locations), family && family.categories)[0]
  return store.decorate(named, store.today())
}

Page({
  data: { item: null },

  onLoad(q) { this.id = q.id },

  onShow() { this.load() },

  load() {
    return api.get(this.id).then(it => {
      this.setData({ item: show(it) })
    }).catch(e => {
      this.setData({ item: null })
      if (e.code !== 'NOT_FOUND') wx.showToast({ title: e.message, icon: 'none' })
    })
  },

  plus() { this.adjust(1) },
  minus() { this.adjust(-1) },
  adjust(d) {
    if (this.busy) return
    this.busy = true
    api.adjustQuantity(this.id, d)
      .then(it => this.setData({ item: show(it) }))
      .catch(e => wx.showToast({ title: e.message, icon: 'none' }))
      .then(() => { this.busy = false })
  },

  // 点任意一张图都可以左右滑动预览物品照片和放置位置照片
  preview(e) {
    const it = this.data.item
    const urls = [it.photo, it.placePhoto].filter(Boolean)
    if (urls.length) wx.previewImage({ current: e.currentTarget.dataset.src, urls: urls })
  },

  edit() { wx.navigateTo({ url: '/pages/edit/edit?id=' + this.id }) },

  del() {
    wx.showModal({
      title: '删除物品',
      content: '删除后无法恢复，确定吗？',
      confirmColor: '#fa5151',
      success: r => {
        if (!r.confirm) return
        api.remove(this.id)
          .then(() => wx.navigateBack())
          .catch(e => wx.showToast({ title: e.message, icon: 'none' }))
      }
    })
  }
})
