// 输入名称后自动预填分类。纯逻辑，本地运行，不联网，可用 node 测试（tests/category-rules.test.js）。
//
// 优先级：
//   (a) 家庭历史：本家庭里同名物品（忽略大小写和首尾空格）最近一次使用的分类。
//   (b) 关键词词典：按预置分类的稳定 key（food/kitchen/...）匹配，再用 key 找到本家庭对应的分类 id。
//       用户改名、重建都不影响；预置分类被删除或用户自建分类（没有 key）就跳过，不报错。
//   (c) 都没匹配返回 ''。
//
// 词典怎么避免误匹配：
//   1. 两档关键词。strong 是两个字以上的具体词（酸奶、洗发水），weak 是单字（奶、盐、糖、茶、醋、药）
//      和过于通用的词（一次性）。只要有 strong 命中，weak 一律不参与；weak 只在没有任何 strong 命中时才用。
//      所以「牛奶糖」「无糖酸奶」按 strong 的牛奶/酸奶归食物，「一次性口罩」按口罩归药品。
//   2. 同一档里命中词更长的优先；一样长时按下面 RULES 的顺序（药品 > 宠物 > 护肤 > 厨房 > 日用 > 食物），
//      食物放最后，因为「牛奶面膜」「猫罐头」这类名称里的食物词通常只是修饰。
//   3. veto 短语：「奶锅、茶杯、盐酸、糖尿」这类含有单字关键词但不是该意思的词，匹配前先整体剔除。
//   4. 不收录「水」「片」「米」这类单字；改用「矿泉水、纯净水」「药片」（已被「药」覆盖）「大米、小米、糯米」。
// 取舍：词典宁可漏判也不乱判——漏了用户手动选一下，判错了用户可能不留意。

const RULES = [
  { key: 'medicine', strong: ['感冒', '胶囊', '创可贴', '口罩', '碘伏', '体温计', '药膏', '退烧', '布洛芬', '棉签'], weak: ['药'] },
  { key: 'pet', strong: ['猫砂', '猫粮', '狗粮', '猫罐头', '猫条', '宠物'], weak: [] },
  { key: 'skincare', strong: ['面膜', '精华', '面霜', '防晒', '乳液', '爽肤水', '眼霜', '洗面奶', '卸妆', '护手霜', '身体乳'], weak: [] },
  { key: 'kitchen', strong: ['保鲜膜', '保鲜袋', '锡纸', '厨房纸', '垃圾袋', '洗洁精', '海绵', '抹布', '洗碗'], weak: ['一次性'] },
  { key: 'daily', strong: ['纸巾', '卫生纸', '抽纸', '卷纸', '湿巾', '牙膏', '牙刷', '洗发水', '护发素', '沐浴露', '洗衣液', '洗衣粉', '洗手液', '香皂', '电池', '毛巾'], weak: [] },
  {
    key: 'food',
    strong: ['酸奶', '牛奶', '饼干', '面条', '挂面', '方便面', '面粉', '大米', '小米', '糯米', '食用油', '橄榄油', '酱油', '生抽', '老抽', '料酒',
      '白糖', '红糖', '冰糖', '食盐', '咖啡', '茶叶', '红茶', '绿茶', '饮料', '矿泉水', '纯净水', '可乐', '果汁', '零食', '坚果', '薯片', '巧克力',
      '鸡蛋', '燕麦', '麦片', '蜂蜜', '罐头', '保健品', '维生素', '蛋白粉'],
    weak: ['奶', '盐', '糖', '茶', '醋']
  }
]

const VETO = ['奶锅', '奶瓶', '奶嘴', '奶罐', '茶杯', '茶壶', '茶几', '茶具', '茶盘', '盐酸', '糖尿']

// 忽略大小写和首尾空格
const normalizeName = name => String(name == null ? '' : name).trim().toLowerCase()

// 名称命中的候选 key，按优先级从高到低：[{ key, score }]。strong 档分数 100+词长，weak 档 词长。
function keywordCandidates(name) {
  let text = normalizeName(name)
  if (!text) return []
  const vetoed = VETO.reduce((t, v) => t.split(v).join(' '), text)
  const out = []
  RULES.forEach((rule, order) => {
    let best = 0
    rule.strong.forEach(w => { if (text.indexOf(w) !== -1) best = Math.max(best, 100 + w.length) })
    rule.weak.forEach(w => { if (vetoed.indexOf(w) !== -1) best = Math.max(best, w.length) })
    if (best) out.push({ key: rule.key, score: best, order: order })
  })
  return out.sort((a, b) => b.score - a.score || a.order - b.order)
}

// (b) 词典：按候选顺序，找到本家庭里该 key 对应的分类；对应不到就试下一个候选。返回分类 id 或 ''
function detectByKeyword(name, categories) {
  for (const c of keywordCandidates(name)) {
    const cat = (categories || []).find(x => x.key === c.key)
    if (cat) return cat.id
  }
  return ''
}

// (a) 历史：同名物品里最近一次（updatedAt，没有则 createdAt）带分类的，且该分类现在仍存在。excludeId 排除正在编辑的物品自己
function detectByHistory(name, items, categories, excludeId) {
  const n = normalizeName(name)
  if (!n) return ''
  const alive = {}
  ;(categories || []).forEach(c => { alive[c.id] = 1 })
  let best = null
  ;(items || []).forEach(it => {
    if (it.id === excludeId || normalizeName(it.name) !== n || !alive[it.categoryId]) return
    const t = it.updatedAt || it.createdAt || 0
    if (!best || t > best.t) best = { t: t, id: it.categoryId }
  })
  return best ? best.id : ''
}

// 入口：历史优先，其次词典，都没有返回 ''。
// 「用户手动选过就不再覆盖」由调用方（编辑页）负责：只在用户没手动选过时才调用并采用结果。
function detectCategory(name, items, categories, excludeId) {
  return detectByHistory(name, items, categories, excludeId) || detectByKeyword(name, categories)
}

// 编辑页每次名称变化时调用。用户手动选过（touched）就返回 null，表示不要动；
// 否则返回 { categoryId, auto }，categoryId 可能为 ''（没匹配，清掉之前自动选的）。
function autoPick(touched, name, items, categories, excludeId) {
  if (touched) return null
  const id = detectCategory(name, items, categories, excludeId)
  return { categoryId: id, auto: !!id }
}

module.exports = { autoPick, RULES, VETO, normalizeName, keywordCandidates, detectByKeyword, detectByHistory, detectCategory }
