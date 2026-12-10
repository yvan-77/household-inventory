const store = require('../../utils/store.js')
const api = require('../../utils/api.js')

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
      wx.setNavigationBarTitle({ title: '编辑物品' })
      api.get(q.id).then(it => {
        const form = Object.assign({}, this.data.form, it, {
          qty: String(it.qty), price: it.price === '' || it.price == null ? '' : String(it.price),
          shelfDays: it.shelfDays == null ? '' : String(it.shelfDays)
        })
        this.setData({ id: it.id, form: form }, this.updatePreview)
      }).catch(e => {
        this.saving = true // 加载失败时禁止保存，避免把空表单当成新物品提交
        wx.showToast({ title: e.code === 'NOT_FOUND' ? '物品不存在' : e.message, icon: 'none' })
      })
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
    api.pickPhoto().then(p => {
      if (p) this.setData({ 'form.photo': p })
    }).catch(() => wx.showToast({ title: '选择照片失败', icon: 'none' }))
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
      name: name, location: f.location.trim(), qty: qty, unit: f.unit.trim() || '个',
      buyDate: f.buyDate, price: price, platform: f.platform.trim(), note: f.note.trim(),
      expiry: expiry, expiryMode: f.expiryMode, produceDate: f.produceDate, shelfDays: f.shelfDays === '' ? null : Number(f.shelfDays)
    }
    const family = getApp().globalData.family
    if (!family) return wx.showToast({ title: '请先创建或加入家庭', icon: 'none' })
    if (this.saving) return
    this.saving = true
    wx.showLoading({ title: '保存中', mask: true })

    // 新选的照片是本地临时路径，保存时上传；已有照片是 cloud:// fileID，原样提交。
    // 旧照片由云函数在更新/删除时清理；保存失败则清掉刚上传的这张。
    const isNew = f.photo && f.photo.indexOf('cloud://') !== 0
    const uploading = isNew ? api.uploadPhoto(family.id, f.photo) : Promise.resolve(f.photo)
    let uploaded = ''
    uploading.then(fileID => {
      if (isNew) uploaded = fileID
      item.photo = fileID
      return this.data.id ? api.update(this.data.id, item) : api.add(item)
    }).then(() => {
      wx.hideLoading()
      wx.navigateBack()
    }).catch(e => {
      wx.hideLoading()
      api.deleteFile(uploaded)
      wx.showToast({ title: e.message || '保存失败', icon: 'none' })
    }).then(() => { this.saving = false })
  }
})
