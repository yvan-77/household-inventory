const config = require('./config.js')

App({
  // family 在首页加载后缓存，供编辑页上传照片时取 familyId
  globalData: { family: null },

  onLaunch() {
    if (!wx.cloud) {
      console.error('当前基础库不支持云能力，请使用 2.2.3 以上版本')
      return
    }
    wx.cloud.init({ env: config.ENV, traceUser: true })
  }
})
