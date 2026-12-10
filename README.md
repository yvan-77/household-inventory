# 家庭库存

记录家里物品的存放位置、剩余数量、购买价格/平台、保质期，避免囤货过期。原生微信小程序，数据存微信云开发，家人用邀请码共享同一份库存。

- AppID：`wxd630fbf336766386`（`project.config.json`）
- 云开发环境 ID：`cloud1-d9g0jrg4n93e063c5`，只写在 `config.js`；云函数里用 `cloud.DYNAMIC_CURRENT_ENV`，不写死。

## 第一次使用：你需要手动做的步骤

代码已就绪，但云函数和数据库需要你在开发者工具和控制台里操作一次。按顺序：

1. **部署云函数。** 开发者工具打开项目，在 `cloudfunctions/family` 上右键，选「上传并部署：云端安装依赖」；对 `cloudfunctions/items` 同样操作。右键菜单里没有这一项时，先在「云开发」面板里确认当前环境是 `cloud1-d9g0jrg4n93e063c5`。
2. **创建集合并设置权限。** 打开云开发控制台 → 数据库，创建两个集合：`families`、`items`。每个集合的「权限设置」选「**仅云函数可读写**」。这一步必须做：小程序端不直接读写数据库，成员校验全在云函数里，权限放开会绕过校验。
   - 可选：给 `families` 的 `inviteCode` 字段建唯一索引，彻底杜绝并发下邀请码重复（云函数已做查重，这是兜底）。
3. **自测。** 在模拟器里点「创建家庭」，新增一件带照片的物品，回到首页和详情页看是否正常显示、加减数量是否生效。
4. **家人加入。** 首页右上角「邀请码 / 更多」→「查看邀请码」，把 6 位邀请码发给家人；家人打开小程序，在「加入已有家庭」里输入即可。真机预览/体验需要在小程序后台把家人加为体验成员。

云存储权限保持默认（所有人可读、仅创建者可写）即可：照片路径是 `familyId/时间戳-随机串.jpg`，fileID 不可猜测，但持有链接的人能看到图片。

## 数据与权限设计

- 小程序端不碰数据库，所有读写走云函数，云函数用 `cloud.getWXContext().OPENID` 识别调用者。
- `families`：`{ name, inviteCode, members: [openid], createdAt }`。一个用户只能在一个家庭里（不做多家庭切换）。最后一个成员退出时，家庭、物品和照片一并删除。
- `items`：`{ familyId, name, photo(fileID), location, qty, unit, buyDate, expiry, expiryMode, produceDate, shelfDays, price, platform, note, createdAt, updatedAt }`。
- 云函数不接受客户端传来的 familyId，而是按 OPENID 查出所在家庭，物品读写只限该家庭；访问别家物品一律返回「物品不存在」。
- 邀请码 6 位，字母表 `ABCDEFGHJKMNPQRSTUVWXYZ23456789`（去掉 0/O/1/I/L），生成时查重，最多 20 位成员。
- 照片 fileID 必须落在本家庭目录下才会被接受。

## 目录结构

```
app.js / config.js           云开发初始化 / 环境 ID
utils/store.js               纯逻辑：到期日换算、状态、排序、筛选、备份格式
utils/api.js                 云函数调用、照片选择与上传
utils/migrate.js             v1 本地数据导入云端
pages/index|edit|detail      首页（含创建/加入家庭、菜单）、编辑、详情
cloudfunctions/family        createFamily / joinFamily / getMyFamily / leaveFamily
cloudfunctions/items         list / get / add / update / remove / adjustQuantity
tests/                       自检脚本
```

每个云函数的 `lib.js` 是不依赖 `wx-server-sdk` 的纯逻辑，用 node 直接测试。

## 从 v1 迁移本机数据

v1 的数据只存在本机。升级后首页如果检测到本机有 v1 物品，会出现「点此导入到云端」横幅：逐条上传物品和照片，全部成功后把原数据复制到本地存储 `items_v1_backup` 再移除 `items`，不直接删除。部分失败时保留原数据，已成功的不会重复导入，可再次点击重试。某张本地照片丢失时，该物品仍会导入，只是没有照片，结果里会提示。

## 导出备份

首页右上角「邀请码 / 更多」→「导出备份」，把当前家庭的物品导出为 JSON 并**复制到剪贴板**，可粘贴到备忘录或文件传输助手保存。

没选 `wx.shareFileMessage`：它在开发者工具里不能用，只能发到微信聊天，且要先写临时文件；剪贴板在模拟器和真机都稳定。备份里照片只有云存储 fileID，不含图片本身。

## 自检

```
node tests/store.test.js            # 到期日换算、排序、状态、筛选
node tests/cloudfunctions.test.js   # 邀请码、成员与字段校验；内存假 SDK 跑云函数完整流程
node tests/client.test.js           # 照片路径、备份格式、v1 导入流程、api.call
node tests/check-project.js         # json/js 语法、页面文件、云函数目录、环境 ID 只在 config.js
```

这些自检没有连真实云环境。云函数在真实云数据库上的行为（例如 `where({members: openid})` 对数组字段的匹配）、照片上传、`wx.cloud` 调用，需要按上面第 3 步在模拟器里实测。

## 暂未做

到期提醒推送（订阅消息）、登录页、多家庭切换。
