const store = require('../../utils/store.js')
const api = require('../../utils/api.js')

Page({
  data: { item: null },

  onLoad(q) { this.id = q.id },

  onShow() { this.load() },

  load() {
    return api.get(this.id).then(it => {
      this.setData({ item: store.decorate(it, store.today()) })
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
      .then(it => this.setData({ item: store.decorate(it, store.today()) }))
      .catch(e => wx.showToast({ title: e.message, icon: 'none' }))
      .then(() => { this.busy = false })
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
        api.remove(this.id)
          .then(() => wx.navigateBack())
          .catch(e => wx.showToast({ title: e.message, icon: 'none' }))
      }
    })
  }
})
