const store = require('../../utils/store.js')

Page({
  data: { list: [], total: 0, keyword: '', location: '', locations: [] },

  onShow() { this.refresh() },

  refresh() {
    const all = store.list()
    let location = this.data.location
    const locations = store.locationsOf(all)
    if (location && locations.indexOf(location) === -1) location = '' // 该位置已无物品
    const t = store.today()
    const list = store.sortByExpiry(store.filterItems(all, { keyword: this.data.keyword, location: location }))
      .map(it => store.decorate(it, t))
    this.setData({ list: list, total: all.length, locations: locations, location: location })
  },

  onSearch(e) { this.setData({ keyword: e.detail.value }, () => this.refresh()) },

  onPickLocation(e) {
    this.setData({ location: e.currentTarget.dataset.loc }, () => this.refresh())
  },

  openDetail(e) { wx.navigateTo({ url: '/pages/detail/detail?id=' + e.currentTarget.dataset.id }) },

  add() { wx.navigateTo({ url: '/pages/edit/edit' }) }
})
