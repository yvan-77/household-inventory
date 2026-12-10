# 家庭库存

记录家里物品的存放位置、剩余数量、购买价格/平台、保质期，避免囤货过期。原生微信小程序，数据存微信云开发，家人用邀请码共享同一份库存。

- AppID：`wxd630fbf336766386`（`project.config.json`）
- 云开发环境 ID：`cloud1-d9g0jrg4n93e063c5`，只写在 `config.js`；云函数里用 `cloud.DYNAMIC_CURRENT_ENV`，不写死。

## 第一次使用：你需要手动做的步骤

代码已就绪，但云函数、数据库和管理员名单需要你在开发者工具和控制台里操作。按顺序：

1. **部署四个云函数。** 开发者工具里对 `cloudfunctions/auth`、`admin`、`family`、`items` 各右键，选「上传并部署：云端安装依赖」。右键菜单里没有这一项时，先在「云开发」面板确认当前环境是 `cloud1-d9g0jrg4n93e063c5`。
2. **创建三个集合并设置权限。** 云开发控制台 → 数据库，创建 `users`、`families`、`items`。每个集合的「权限设置」都选「**仅云函数可读写**」。这一步必须做：小程序端不直接读写数据库，白名单和成员校验全在云函数里，权限放开会绕过校验。
   - 可选：给 `families` 的 `inviteCode` 字段建唯一索引，彻底杜绝并发下邀请码重复（云函数已做查重，这是兜底）。
3. **先登录一次，拿到自己的标识（OPENID）。** 在模拟器或真机打开小程序，点「微信登录」。此时还没有管理员，你会停在「等待管理员审核」页，页面上的「我的标识」就是你的 OPENID，点「复制」。
4. **把自己设为管理员。** 云开发控制台 → 云函数 → `auth` → 配置 → 环境变量，新增 `ADMIN_OPENIDS`，值是刚才复制的标识；多个管理员用英文逗号分隔（空格和空项会被忽略）。对 `admin` 函数做同样的设置，值保持一致。保存后环境变量对新启动的函数实例生效，通常几秒到一分钟。回到小程序点「刷新」，你就是管理员并直接进首页了。
   - 只有 `auth` 和 `admin` 两个函数需要设置。`family` 和 `items` 只检查 `users` 表里的 `status === approved`，不读环境变量：`auth` 在每次登录时按名单把管理员写成 approved，`admin` 校验权限时直接读名单。这样改名单只要动两处，不会漏。
   - 两处的值不一致时：`auth` 里有而 `admin` 里没有的人能进应用但进不了用户管理；反过来，`admin` 里有而 `auth` 里没有的人，要等他在 `auth` 名单里才会被自动放行。改名单时两处一起改。
   - 名单不会写进仓库，OPENID 只存在云函数环境变量里。
5. **自测业务流程。** 模拟器里点「创建家庭」，新增一件带照片的物品，回首页和详情页检查显示、加减数量。
6. **让家人加入。** 家人打开小程序点「微信登录」，会停在等待页；你在首页右上角「邀请码 / 更多」→「用户管理」里点「通过」，家人点「刷新」进入；然后把「查看邀请码」里的 6 位邀请码发给家人，在「加入已有家庭」里输入。真机预览/体验需要在小程序后台把家人加为体验成员。

### 建议的分步部署与验证

不用一次部署全部，每一步都能单独验证：

1. 先部署 `auth`、建 `users` 集合。登录一次，应该看到「等待管理员审核」和「我的标识」（此时 `ADMIN_OPENIDS` 还没设置，所有人都是待审核，这是预期行为）。
2. 部署 `admin`，两个函数都设好 `ADMIN_OPENIDS`。点「刷新」应进入首页；菜单里出现「用户管理」。
3. 部署 `family`、`items`、建 `families`/`items` 集合，验证创建家庭和物品。
4. 找一个微信号登录，确认它停在等待页；在用户管理里通过后它能进入，禁用后再刷新回到「没有使用权限」。

云存储权限保持默认（所有人可读、仅创建者可写）即可：照片路径是 `familyId/时间戳-随机串.jpg`，fileID 不可猜测，但持有链接的人能看到图片。

## 登录与白名单

- 登录不弹授权窗：云函数用 `OPENID` 识别用户。头像和昵称是可选的（`chooseAvatar` 按钮和 `type=nickname` 输入框，可跳过），头像传到云存储 `avatars/`。没有使用 `getUserProfile`。
- `users` 集合：`_id`（就是 OPENID，所以一人一条）、`nickname`、`avatarFileId`、`role`（admin/member）、`status`（pending/approved/disabled）、`createdAt`、`approvedAt`、`approvedBy`。
- 管理员来自云函数环境变量 `ADMIN_OPENIDS`。每次登录都重新对照名单：在名单里就是 admin + approved；不在名单的新用户是 pending。从名单移除的人不再是 admin，但状态不会被自动禁用。名单为空时所有人都是 pending，不会报错。
- `family`、`items`、`admin` 每次调用都先查 `users` 表：未登录返回 `UNAUTHORIZED`，待审核返回 `PENDING`，禁用返回 `DISABLED`。小程序的 `utils/api.js` 收到这三种错误码会统一跳回登录页。
- `admin` 函数的权限以环境变量名单为准，不信数据库里的 `role` 字段。管理员不能被禁用或拒绝；小程序里不提供任命/降级管理员，改名单就是改环境变量。
- 首页菜单里的「用户管理」只对管理员显示，这只是体验；权限在 `admin` 云函数里校验。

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
pages/login                  登录首页（第一个页面）：登录、可选头像昵称、待审核/禁用提示、复制我的标识
pages/index|edit|detail      首页（含创建/加入家庭、菜单）、编辑、详情
pages/admin                  用户管理（管理员）：按状态筛选，通过/拒绝/禁用/恢复
cloudfunctions/auth          login / getMe / updateProfile
cloudfunctions/admin         listUsers / setStatus
cloudfunctions/family        createFamily / joinFamily / getMyFamily / leaveFamily
cloudfunctions/items         list / get / add / update / remove / adjustQuantity
tests/                       自检脚本
```

每个云函数的 `lib.js` 是不依赖 `wx-server-sdk` 的纯逻辑，用 node 直接测试。

`access.js`（白名单校验）在 `auth`、`admin`、`family`、`items` 四个目录各放一份**内容完全相同**的拷贝，因为云函数目录之间不能互相 require。改动时以 `cloudfunctions/family/access.js` 为准，用 `cp` 复制到其余三处；`tests/auth.test.js` 和 `tests/check-project.js` 会比对四份是否一致，不一致就报错。

## 从 v1 迁移本机数据

v1 的数据只存在本机。升级后首页如果检测到本机有 v1 物品，会出现「点此导入到云端」横幅：逐条上传物品和照片，全部成功后把原数据复制到本地存储 `items_v1_backup` 再移除 `items`，不直接删除。部分失败时保留原数据，已成功的不会重复导入，可再次点击重试。某张本地照片丢失时，该物品仍会导入，只是没有照片，结果里会提示。

## 导出备份

首页右上角「邀请码 / 更多」→「导出备份」，把当前家庭的物品导出为 JSON 并**复制到剪贴板**，可粘贴到备忘录或文件传输助手保存。

没选 `wx.shareFileMessage`：它在开发者工具里不能用，只能发到微信聊天，且要先写临时文件；剪贴板在模拟器和真机都稳定。备份里照片只有云存储 fileID，不含图片本身。

## 自检

```
node tests/store.test.js            # 到期日换算、排序、状态、筛选
node tests/auth.test.js             # ADMIN_OPENIDS 解析、名单内外用户状态、名单为空、审核流程、业务函数拒绝未通过用户
node tests/cloudfunctions.test.js   # 邀请码、成员与字段校验；内存假 SDK 跑云函数完整流程
node tests/client.test.js           # 照片路径、备份格式、v1 导入流程、api.call
node tests/check-project.js         # json/js 语法、页面文件、云函数目录、access.js 四份一致、环境 ID 只在 config.js
```

这些自检没有连真实云环境。云函数在真实云数据库上的行为（例如 `where({members: openid})` 对数组字段的匹配）、照片上传、`wx.cloud` 调用，需要按上面第 3 步在模拟器里实测。

## 暂未做

到期提醒推送（订阅消息）、多家庭切换、昵称/头像的内容安全审核（msgSecCheck）。
