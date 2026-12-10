const store = require('../../utils/store.js')
const api = require('../../utils/api.js')
const rules = require('../../utils/category-rules.js')

const ALERT_PRESETS = ['3', '7', '30', '90']
const NEW_LOCATION = '＋ 新建位置'

Page({
  data: {
    id: '',
    form: {
      photo: '', placePhoto: '', name: '', categoryId: '', locationId: '', qty: '1', unit: '个',
      buyDate: '', expiryMode: 'date', expiryDate: '', produceDate: '', shelfDays: '',
      lowStock: '', alertChoice: 'default', alertCustom: '',
      price: '', platform: '', note: ''
    },
    expiryPreview: '', defaultAlert: '',
    locNames: [], locIndex: 0, creatingLoc: false, newLocName: '',
    catChips: [], catAuto: false, creatingCat: false, newCatName: ''
  },

  onLoad(q) {
    this.catTouched = false // 用户手动选过分类后，自动识别不再覆盖
    this.buildLocations('')
    this.buildCategories()
    if (q.id) {
      wx.setNavigationBarTitle({ title: '编辑物品' })
      api.get(q.id).then(it => {
        this.createdAt = it.createdAt
        this.catTouched = !!it.categoryId // 已有分类的老物品不改它；没分类的仍可预填
        const preset = ALERT_PRESETS.indexOf(String(it.alertDays)) !== -1
        const form = Object.assign({}, this.data.form, it, {
          qty: String(it.qty), price: it.price === '' || it.price == null ? '' : String(it.price),
          shelfDays: it.shelfDays == null ? '' : String(it.shelfDays),
          lowStock: it.lowStock == null ? '' : String(it.lowStock),
          alertChoice: it.alertDays == null ? 'default' : (preset ? String(it.alertDays) : 'custom'),
          alertCustom: it.alertDays == null || preset ? '' : String(it.alertDays)
        })
        this.setData({ id: it.id, form: form }, () => { this.buildLocations(form.locationId); this.updatePreview() })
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
    const f = e.currentTarget.dataset.f
    this.setData({ ['form.' + f]: e.detail.value }, () => {
      this.updatePreview()
      if (f === 'name') this.autoCategory()
    })
  },

  onModeChange(e) {
    this.setData({ 'form.expiryMode': e.detail.value }, this.updatePreview)
  },

  updatePreview() {
    const f = this.data.form
    const expiry = store.calcExpiry(f)
    // 「默认」选项旁显示按总保质期算出的天数（没有到期日时不显示）
    const defaultAlert = expiry ? store.alertDaysOf({ buyDate: f.buyDate, expiry: expiry, createdAt: this.createdAt }, store.today()) : ''
    this.setData({ expiryPreview: expiry, defaultAlert: defaultAlert })
  },

  // ---------- 提前提醒天数 ----------

  onAlertChoice(e) { this.setData({ 'form.alertChoice': e.currentTarget.dataset.v }) },

  // ---------- 分类：单选，可不选；输入名称后自动预填 ----------

  categories() {
    const family = getApp().globalData.family
    return (family && family.categories) || []
  },

  buildCategories() {
    this.setData({ catChips: [{ id: '', text: '不选' }].concat(this.categories().map(c => ({ id: c.id, text: c.name }))) })
  },

  // 只在用户还没手动选过分类时（catTouched）：历史（同名物品最近的分类）优先，其次本地关键词词典，都没有就留空。
  // 物品列表来自首页缓存（globalData.items），不调用云函数。
  autoCategory() {
    const pick = rules.autoPick(this.catTouched, this.data.form.name, getApp().globalData.items || [], this.categories(), this.data.id)
    if (pick) this.setData({ 'form.categoryId': pick.categoryId, catAuto: pick.auto })
  },

  onPickCategory(e) {
    this.catTouched = true
    this.setData({ 'form.categoryId': e.currentTarget.dataset.id, catAuto: false })
  },

  showNewCat() { this.setData({ creatingCat: true }) },
  onNewCatName(e) { this.setData({ newCatName: e.detail.value }) },
  cancelNewCat() { this.setData({ creatingCat: false, newCatName: '' }) },

  addCategory() {
    const name = this.data.newCatName.trim()
    if (!name) return wx.showToast({ title: '请填写分类名称', icon: 'none' })
    api.addCategory(name).then(family => {
      getApp().globalData.family = family
      const made = family.categories.find(c => c.name === name)
      this.catTouched = true
      this.buildCategories()
      this.setData({ creatingCat: false, newCatName: '', catAuto: false, 'form.categoryId': made ? made.id : '' })
    }).catch(e => wx.showToast({ title: e.message, icon: 'none' }))
  },

  // ---------- 存放位置：可直接新建，不用跳页 ----------

  locations() {
    const family = getApp().globalData.family
    return (family && family.locations) || []
  },

  buildLocations(selectedId) {
    const locs = this.locations()
    const i = locs.findIndex(l => l.id === selectedId)
    this.setData({ locNames: ['未设置'].concat(locs.map(l => l.name), NEW_LOCATION), locIndex: i + 1 })
  },

  onPickLocation(e) {
    const idx = Number(e.detail.value)
    const locs = this.locations()
    if (idx === locs.length + 1) return this.setData({ creatingLoc: true })
    this.setData({ locIndex: idx, creatingLoc: false, 'form.locationId': idx === 0 ? '' : locs[idx - 1].id })
  },

  onNewLocName(e) { this.setData({ newLocName: e.detail.value }) },

  cancelNewLoc() { this.setData({ creatingLoc: false, newLocName: '' }) },

  addLocation() {
    const name = this.data.newLocName.trim()
    if (!name) return wx.showToast({ title: '请填写位置名称', icon: 'none' })
    api.addLocation(name).then(family => {
      getApp().globalData.family = family
      const made = family.locations.find(l => l.name === name)
      this.setData({ creatingLoc: false, newLocName: '', 'form.locationId': made ? made.id : '' })
      this.buildLocations(made ? made.id : '')
    }).catch(e => wx.showToast({ title: e.message, icon: 'none' }))
  },

  // ---------- 照片：物品照片 / 放置位置照片 ----------

  choosePhoto(e) {
    const f = e.currentTarget.dataset.f
    api.pickPhoto().then(p => {
      if (p) this.setData({ ['form.' + f]: p })
    }).catch(() => wx.showToast({ title: '选择照片失败', icon: 'none' }))
  },

  clearPhoto(e) { this.setData({ ['form.' + e.currentTarget.dataset.f]: '' }) },

  save() {
    const f = this.data.form
    const name = f.name.trim()
    if (!name) return wx.showToast({ title: '请填写名称', icon: 'none' })
    const qty = Number(f.qty)
    if (f.qty === '' || isNaN(qty) || qty < 0) return wx.showToast({ title: '剩余数量不正确', icon: 'none' })
    const price = f.price === '' ? '' : Number(f.price)
    if (price !== '' && (isNaN(price) || price < 0)) return wx.showToast({ title: '价格不正确', icon: 'none' })
    const lowStock = f.lowStock === '' ? null : Number(f.lowStock)
    if (lowStock !== null && (isNaN(lowStock) || lowStock < 0)) return wx.showToast({ title: '低库存阈值不正确', icon: 'none' })
    let alertDays = null // 「默认」
    if (f.alertChoice === 'custom') {
      alertDays = Number(f.alertCustom)
      if (f.alertCustom === '' || !Number.isInteger(alertDays) || alertDays < 0 || alertDays > 3650) {
        return wx.showToast({ title: '提前提醒天数请填 0-3650 的整数', icon: 'none' })
      }
    } else if (f.alertChoice !== 'default') alertDays = Number(f.alertChoice)

    // 保质期：整组留空 = 不记录；填了就必须能算出到期日
    const filled = f.expiryMode === 'produce' ? (f.produceDate || f.shelfDays) : f.expiryDate
    const expiry = store.calcExpiry(f)
    if (filled && !expiry) return wx.showToast({ title: '保质期信息不完整或不正确', icon: 'none' })

    const item = {
      name: name, categoryId: f.categoryId, locationId: f.locationId, qty: qty, unit: f.unit.trim() || '个',
      lowStock: lowStock, alertDays: alertDays,
      buyDate: f.buyDate, price: price, platform: f.platform.trim(), note: f.note.trim(),
      expiry: expiry, expiryMode: f.expiryMode, produceDate: f.produceDate, shelfDays: f.shelfDays === '' ? null : Number(f.shelfDays)
    }
    const family = getApp().globalData.family
    if (!family) return wx.showToast({ title: '请先创建或加入家庭', icon: 'none' })
    if (this.saving) return
    this.saving = true
    wx.showLoading({ title: '保存中', mask: true })

    // 新选的照片是本地临时路径，保存时压缩并上传；已有照片是 cloud:// fileID，原样提交。
    // 旧照片由云函数在更新/删除时清理；保存失败则清掉刚上传的新照片。
    const uploaded = []
    const prepare = key => {
      const p = f[key]
      if (!p || p.indexOf('cloud://') === 0) return Promise.resolve(p)
      return api.uploadPhoto(family.id, p).then(fileID => { uploaded.push(fileID); return fileID })
    }
    prepare('photo').then(photo => prepare('placePhoto').then(placePhoto => {
      item.photo = photo
      item.placePhoto = placePhoto
      return this.data.id ? api.update(this.data.id, item) : api.add(item)
    })).then(() => {
      wx.hideLoading()
      wx.navigateBack()
    }).catch(e => {
      wx.hideLoading()
      uploaded.forEach(api.deleteFile)
      wx.showToast({ title: e.message || '保存失败', icon: 'none' })
    }).then(() => { this.saving = false })
  }
})
