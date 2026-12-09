const store = require('../../utils/store.js')

Page({
  data: {
    id: '',
    form: {
      photo: '', name: '', location: '', qty: '1', unit: '个',
      buyDate: '', expiryMode: 'date', expiryDate: '', produceDate: '', shelfDays: '',
      price: '', platform: '', note: ''
    },
    expiryPreview: ''
  },

  onLoad(q) {
    if (q.id) {
      const it = store.get(q.id)
      if (!it) { wx.showToast({ title: '物品不存在', icon: 'none' }); return }
      this.origPhoto = it.photo || ''
      const form = Object.assign({}, this.data.form, it, {
        qty: String(it.qty), price: it.price === '' || it.price == null ? '' : String(it.price),
        shelfDays: it.shelfDays == null ? '' : String(it.shelfDays)
      })
      this.setData({ id: it.id, form: form }, this.updatePreview)
      wx.setNavigationBarTitle({ title: '编辑物品' })
    } else {
      this.setData({ 'form.buyDate': store.today() })
      wx.setNavigationBarTitle({ title: '新增物品' })
    }
  },

  onInput(e) {
    this.setData({ ['form.' + e.currentTarget.dataset.f]: e.detail.value }, this.updatePreview)
  },

  onModeChange(e) {
    this.setData({ 'form.expiryMode': e.detail.value }, this.updatePreview)
  },

  updatePreview() {
    this.setData({ expiryPreview: store.calcExpiry(this.data.form) })
  },

  choosePhoto() {
    store.pickPhoto().then(p => {
      if (p) this.setData({ 'form.photo': p })
    }).catch(() => wx.showToast({ title: '保存照片失败', icon: 'none' }))
  },

  clearPhoto() { this.setData({ 'form.photo': '' }) },

  save() {
    const f = this.data.form
    const name = f.name.trim()
    if (!name) return wx.showToast({ title: '请填写名称', icon: 'none' })
    const qty = Number(f.qty)
    if (f.qty === '' || isNaN(qty) || qty < 0) return wx.showToast({ title: '剩余数量不正确', icon: 'none' })
    const price = f.price === '' ? '' : Number(f.price)
    if (price !== '' && (isNaN(price) || price < 0)) return wx.showToast({ title: '价格不正确', icon: 'none' })

    // 保质期：整组留空 = 不记录；填了就必须能算出到期日
    const filled = f.expiryMode === 'produce' ? (f.produceDate || f.shelfDays) : f.expiryDate
    const expiry = store.calcExpiry(f)
    if (filled && !expiry) return wx.showToast({ title: '保质期信息不完整或不正确', icon: 'none' })

    const item = {
      photo: f.photo, name: name, location: f.location.trim(), qty: qty, unit: f.unit.trim() || '个',
      buyDate: f.buyDate, price: price, platform: f.platform.trim(), note: f.note.trim(),
      expiry: expiry, expiryMode: f.expiryMode, produceDate: f.produceDate, shelfDays: f.shelfDays === '' ? null : Number(f.shelfDays)
    }
    if (this.data.id) item.id = this.data.id
    store.save(item)
    // shortcut: 选了新照片但没保存就退出时，该文件会残留在本地，第二版再做清理
    if (this.origPhoto && this.origPhoto !== f.photo) store.removePhoto(this.origPhoto)
    wx.navigateBack()
  }
})
