const store = require('../../utils/store.js')

Page({
  data: { item: null },

  onLoad(q) { this.id = q.id },

  onShow() { this.load() },

  load() {
    const it = store.get(this.id)
    this.setData({ item: it ? store.decorate(it, store.today()) : null })
  },

  plus() { this.adjust(1) },
  minus() { this.adjust(-1) },
  adjust(d) {
    store.adjustQty(this.id, d)
    this.load()
  },

  preview() {
    const p = this.data.item.photo
    if (p) wx.previewImage({ urls: [p] })
  },

  edit() { wx.navigateTo({ url: '/pages/edit/edit?id=' + this.id }) },

  del() {
    wx.showModal({
      title: '删除物品',
      content: '删除后无法恢复，确定吗？',
      confirmColor: '#fa5151',
      success: r => {
        if (!r.confirm) return
        store.remove(this.id)
        wx.navigateBack()
      }
    })
  }
})
