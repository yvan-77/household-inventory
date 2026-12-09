# 家庭库存

记录家里物品的存放位置、剩余数量、购买价格/平台、保质期，避免囤货过期。原生微信小程序，无 npm 依赖。

## 导入开发者工具

1. 安装并打开[微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)，扫码登录。
2. 「导入项目」，目录选 `/Users/apple/WeChatProjects/household-inventory`。
3. AppID 目前是 `touristappid`（游客模式，可在模拟器预览，无法真机预览/上传）。换成自己的 AppID：改 `project.config.json` 的 `appid`，或在工具「详情」里修改。

## 数据存在哪里

- 物品数据：`wx.setStorageSync('items')`，仅存在本机小程序本地存储，卸载/清缓存会丢失；总容量上限约 10MB。
- 照片：`wx.chooseMedia`（压缩）后用 `wx.saveFile` 存到小程序本地文件目录，数据里只存路径。
- 所有读写集中在 `utils/store.js`，以后换云开发只改该文件的「存储层」。

## 自检

```
node tests/store.test.js      # 到期日换算、排序、状态、筛选
node tests/check-project.js   # json 语法、app.json 页面文件齐全
```

## 暂未做（第二版）

云开发、登录、订阅消息（到期提醒）。
