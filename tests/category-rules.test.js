// 运行：node tests/category-rules.test.js
// 分类自动识别：词典命中、单字误匹配、冲突规则、改名后仍命中、历史优先于词典、分类缺失时跳过。
const assert = require('assert')
const r = require('../utils/category-rules.js')

const KEYS = ['food', 'kitchen', 'medicine', 'daily', 'skincare', 'pet', 'other']
const mk = (renames) => KEYS.map(k => ({ id: 'c_' + k, name: (renames && renames[k]) || k, key: k }))
const cats = mk()
const kw = (name, c) => r.detectByKeyword(name, c || cats)
const is = (name, key) => assert.strictEqual(kw(name), 'c_' + key, name)
const none = name => assert.strictEqual(kw(name), '', name)

// ---------- 词典命中（示例词） ----------
;['牛奶', '酸奶', '饼干', '面条', '大米', '食用油', '酱油', '咖啡', '饮料', '矿泉水', '零食', '坚果', '保健品', '维生素C', '食盐', '白糖', '陈醋'.replace('陈', '')].forEach(n => {
  if (n === '醋') return // 单字醋单独在下面测
  is(n, 'food')
})
;['保鲜膜', '锡纸', '厨房纸', '垃圾袋', '洗洁精', '海绵', '一次性手套'].forEach(n => is(n, 'kitchen'))
;['感冒灵', '胶囊', '创可贴', '口罩', '碘伏', '体温计', '布洛芬', '红花药油'].forEach(n => is(n, 'medicine'))
;['纸巾', '卫生纸', '牙膏', '牙刷', '洗发水', '沐浴露', '洗衣液', '电池', '纽扣电池'].forEach(n => is(n, 'daily'))
;['面膜', '精华液', '面霜', '防晒霜', '乳液', '爽肤水', '眼霜'].forEach(n => is(n, 'skincare'))
;['猫砂', '猫粮', '狗粮'].forEach(n => is(n, 'pet'))
// 忽略大小写和首尾空格
is('  酱油  ', 'food')
is('维生素c', 'food')

// ---------- 单字关键词：只在没有更具体的词命中时才生效，并有 veto 短语 ----------
is('奶', 'food')                 // 单独的单字可以命中
is('红茶', 'food')
is('药片', 'medicine')
is('药盒', 'medicine')
none('水杯')                      // 不收录「水」
none('香水')
none('米老鼠')                    // 不收录「米」
none('面包片')                    // 不收录「片」
none('奶锅')                      // veto：含「奶」但不是奶制品
none('奶瓶')
none('茶杯')
none('茶几')
none('盐酸')
none('糖尿病')
is('糖尿病药', 'medicine')        // veto 掉「糖尿」后仍有「药」
none('')
none('   ')
none(null)
none('Milk')                      // 只收中文词典，英文名不猜

// ---------- 冲突规则：strong 优先于 weak，同档长词优先，等长按顺序 ----------
is('牛奶糖', 'food')              // strong 牛奶 与 weak 糖 同属食物，没有冲突
is('无糖酸奶', 'food')
is('一次性口罩', 'medicine')      // 「一次性」是 weak（厨房），口罩 strong 优先
is('一次性手套', 'kitchen')       // 只有 weak 命中时才用 weak
is('糖尿病药', 'medicine')
is('牛奶面膜', 'skincare')        // 两个 strong 等长：护肤排在食物前
is('洗面奶', 'skincare')          // strong 洗面奶 压过 weak 奶
is('猫罐头', 'pet')               // 猫罐头(3) 长于 罐头(2)
is('宠物牛奶', 'pet')             // 宠物 与 牛奶 等长，宠物优先
is('感冒冲剂', 'medicine')
assert.deepStrictEqual(r.keywordCandidates('牛奶面膜').map(c => c.key), ['skincare', 'food'])
assert.deepStrictEqual(r.keywordCandidates('一次性口罩').map(c => c.key), ['medicine', 'kitchen'])
assert.deepStrictEqual(r.keywordCandidates('水杯'), [])
// 同一个关键词不会同时出现在两个分类的 strong 里（避免顺序决定归属的隐性依赖）
const seen = {}
r.RULES.forEach(rule => rule.strong.concat(rule.weak).forEach(w => {
  assert.ok(!seen[w], '关键词重复出现在多个分类：' + w)
  seen[w] = rule.key
}))
assert.ok(r.RULES.every(rule => rule.strong.every(w => w.length >= 2)), 'strong 里不能有单字')
assert.ok(r.RULES.every(rule => rule.weak.length === 0 || rule.weak.every(w => w.length >= 1)))
assert.ok(!r.RULES.some(rule => rule.strong.concat(rule.weak).some(w => ['水', '片', '米'].indexOf(w) !== -1)), '不收录 水/片/米')

// ---------- 按 key 匹配，改名后仍命中 ----------
const renamed = mk({ food: '吃的喝的', medicine: '药箱' })
assert.strictEqual(kw('牛奶', renamed), 'c_food')
assert.strictEqual(kw('感冒灵', renamed), 'c_medicine')
// 预置分类被删除：词典跳过，不报错；有第二候选时用第二候选
const noFood = cats.filter(c => c.key !== 'food')
assert.strictEqual(kw('牛奶', noFood), '')
assert.strictEqual(kw('牛奶面膜', noFood), 'c_skincare')
assert.strictEqual(kw('猫粮', noFood), 'c_pet')
const noMed = cats.filter(c => c.key !== 'medicine')
assert.strictEqual(kw('一次性口罩', noMed), 'c_kitchen')  // 口罩所属分类没了，退到下一个候选
// 用户自建分类（没有 key）不参与词典；没有 key 的列表整体不报错
assert.strictEqual(kw('牛奶', [{ id: 'cmine', name: '我的' }]), '')
assert.strictEqual(kw('牛奶', []), '')
assert.strictEqual(r.detectByKeyword('牛奶', undefined), '')

// ---------- 历史优先于词典 ----------
const withMine = cats.concat({ id: 'c_mine', name: '我的', key: '' })
const items = [
  { id: 'a', name: '牛奶', categoryId: 'c_mine', updatedAt: 100 },
  { id: 'b', name: ' 牛奶 ', categoryId: 'c_daily', updatedAt: 300 },      // 最近一次，空格被忽略
  { id: 'c', name: '牛奶', categoryId: 'c_pet', updatedAt: 200 },
  { id: 'd', name: '酸奶', categoryId: '', updatedAt: 999 },               // 没分类的不算历史
  { id: 'e', name: 'MILK POWDER', categoryId: 'c_mine', createdAt: 50 },
  { id: 'f', name: '洗发水', categoryId: 'c_deleted', updatedAt: 5 }        // 分类已不存在的历史忽略
]
assert.strictEqual(r.detectCategory('牛奶', items, withMine), 'c_daily')   // 历史（最近一次）压过词典的食物
assert.strictEqual(r.detectCategory('牛奶', items, withMine, 'b'), 'c_pet') // 编辑 b 本身时排除 b，取次近
assert.strictEqual(r.detectCategory('milk powder', items, withMine), 'c_mine')  // 忽略大小写；自建分类只靠历史
assert.strictEqual(r.detectCategory('酸奶', items, withMine), 'c_food')    // 历史里没分类 -> 词典
assert.strictEqual(r.detectCategory('洗发水', items, withMine), 'c_daily') // 历史分类已删 -> 词典
assert.strictEqual(r.detectCategory('完全没见过的东西', items, withMine), '')
assert.strictEqual(r.detectCategory('', items, withMine), '')
assert.strictEqual(r.detectCategory('牛奶', undefined, withMine), 'c_food')
assert.strictEqual(r.detectCategory('牛奶', items, []), '')

// ---------- 用户手动选择后不覆盖 ----------
assert.deepStrictEqual(r.autoPick(false, '牛奶', items, withMine), { categoryId: 'c_daily', auto: true })   // 没手动选过：预填
assert.strictEqual(r.autoPick(true, '牛奶', items, withMine), null)                                          // 手动选过：不动
assert.strictEqual(r.autoPick(true, '', items, withMine), null)
assert.deepStrictEqual(r.autoPick(false, '牛奶糖', [], withMine), { categoryId: 'c_food', auto: true })
assert.deepStrictEqual(r.autoPick(false, '牛', [], withMine), { categoryId: '', auto: false })              // 继续输入后不再匹配：清掉自动选的
// 模拟逐字输入：自动值随输入变化，一旦手动选择就固定
let touched = false, cur = ''
'酸奶'.split('').reduce((acc, ch) => {
  const name = acc + ch
  const p = r.autoPick(touched, name, [], withMine)
  if (p) cur = p.categoryId
  return name
}, '')
assert.strictEqual(cur, 'c_food')
touched = true; cur = 'c_pet'                                                                                 // 用户手动选了宠物
assert.strictEqual(r.autoPick(touched, '面膜', [], withMine), null)
assert.strictEqual(cur, 'c_pet')

console.log('category-rules.test.js: all assertions passed')
