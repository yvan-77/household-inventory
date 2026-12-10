// 运行：node tests/check-project.js
// 检查：所有 .json 语法；所有 .js 语法（node --check）；app.json 里每个页面都有 wxml/wxss/js/json 四个文件；
// wxss：花括号匹配、禁用选择器（* 通配、属性选择器、+ > ~ 组合符）、颜色只能在 app.wxss 的 page 变量块里定义（其余一律 var(--x)）、var 引用都有定义；
// wxml：标签闭合、事件处理函数在页面 js 里存在、花括号表达式里的变量在页面 js 里出现过；
// 云函数目录结构（含 access.js 四份拷贝一致；cloudfunctionRoot、index.js、package.json 依赖 wx-server-sdk、DYNAMIC_CURRENT_ENV）；环境 ID 只出现在 config.js。
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const root = path.join(__dirname, '..')
let bad = 0

function walk(dir, out) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
    if (e.name === '.git' || e.name === 'node_modules') return
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else out.push(p)
  })
  return out
}

walk(root, []).filter(f => f.endsWith('.json')).forEach(f => {
  try { JSON.parse(fs.readFileSync(f, 'utf8')); console.log('ok   json  ' + path.relative(root, f)) }
  catch (e) { bad++; console.log('FAIL json  ' + path.relative(root, f) + ': ' + e.message) }
})

const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
app.pages.forEach(p => {
  ;['wxml', 'wxss', 'js', 'json'].forEach(ext => {
    const f = path.join(root, p + '.' + ext)
    if (fs.existsSync(f)) console.log('ok   page  ' + p + '.' + ext)
    else { bad++; console.log('FAIL page  missing ' + p + '.' + ext) }
  })
})

const files = walk(root, [])
const rel = f => path.relative(root, f)
const ok = (kind, msg) => console.log('ok   ' + kind + ' ' + msg)
const no = (kind, msg) => { bad++; console.log('FAIL ' + kind + ' ' + msg) }

// 所有 js 语法
files.filter(f => f.endsWith('.js')).forEach(f => {
  try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); ok('js   ', rel(f)) }
  catch (e) { no('js   ', rel(f) + ': ' + String(e.stderr || e.message).split('\n')[0]) }
})

// 云函数目录
const CLOUD_FNS = ['family', 'items', 'auth', 'admin']
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'))
const cfRoot = cfg.cloudfunctionRoot
if (!cfRoot || !fs.existsSync(path.join(root, cfRoot))) no('cloud', 'project.config.json 的 cloudfunctionRoot 缺失或目录不存在')
else {
  ok('cloud', 'cloudfunctionRoot = ' + cfRoot)
  ;CLOUD_FNS.forEach(name => {
    const dir = path.join(root, cfRoot, name)
    const idx = path.join(dir, 'index.js')
    let pkg = null
    try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch (e) { /* 下面报错 */ }
    if (!fs.existsSync(idx)) return no('cloud', name + '/index.js 缺失')
    if (!pkg || !pkg.dependencies || !pkg.dependencies['wx-server-sdk']) return no('cloud', name + '/package.json 缺少 wx-server-sdk 依赖')
    if (!/DYNAMIC_CURRENT_ENV/.test(fs.readFileSync(idx, 'utf8'))) return no('cloud', name + '/index.js 未使用 DYNAMIC_CURRENT_ENV')
    ok('cloud', name + ' (index.js, package.json, DYNAMIC_CURRENT_ENV)')
  })
}

// access.js 在四个云函数目录各有一份，内容必须完全一致（云函数目录之间不能互相 require）
const crypto = require('crypto')
const sums = CLOUD_FNS.map(n => {
  const f = path.join(root, cfRoot || 'cloudfunctions', n, 'access.js')
  return fs.existsSync(f) ? crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex') : n
})
if (new Set(sums).size === 1) ok('cloud', 'access.js 四份拷贝一致')
else no('cloud', 'access.js 四份拷贝不一致或缺失，请从 family/access.js 复制到其余目录')

// 环境 ID 只能写在 config.js（README 和 tests 除外）
const envId = require(path.join(root, 'config.js')).ENV
files.filter(f => /\.(js|json|wxml|wxss)$/.test(f) && rel(f) !== 'config.js' && !rel(f).startsWith('tests' + path.sep) && rel(f) !== 'project.private.config.json')
  .forEach(f => { if (fs.readFileSync(f, 'utf8').indexOf(envId) !== -1) no('env  ', '环境 ID 出现在 ' + rel(f)) })
ok('env  ', '环境 ID 只在 config.js')

// ---------- wxss ----------
const wxssFiles = files.filter(f => f.endsWith('.wxss'))
const stripComments = t => t.replace(/\/\*[\s\S]*?\*\//g, '')
const appWxss = stripComments(fs.readFileSync(path.join(root, 'app.wxss'), 'utf8'))
const defined = {}
;(appWxss.match(/--[a-z0-9-]+(?=\s*:)/g) || []).forEach(v => { defined[v] = 1 })
const COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla)\s*\(/

// 解析成 [{ selector, body }]（@keyframes 内部的 from/to/百分比不当选择器）；括号不匹配时返回 null
function parseWxss(text) {
  const rules = []
  let depth = 0, start = 0, kf = 0, sel = '', bodyStart = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '{') {
      if (depth === 0) { sel = text.slice(start, i).trim(); bodyStart = i + 1; if (/^@keyframes/.test(sel)) kf = 1 }
      depth++
    } else if (ch === '}') {
      depth--
      if (depth < 0) return null
      if (depth === 0) { rules.push({ selector: sel, body: text.slice(bodyStart, i), keyframes: !!kf }); kf = 0; start = i + 1 }
    }
  }
  return depth === 0 ? rules : null
}

wxssFiles.forEach(f => {
  const name = rel(f)
  const text = stripComments(fs.readFileSync(f, 'utf8'))
  const rules = parseWxss(text)
  if (!rules) return no('wxss', name + ': 花括号不匹配')
  let problems = []
  rules.forEach((r, idx) => {
    if (!r.keyframes) {
      if (/[*\[>+~]/.test(r.selector)) problems.push('不支持的选择器 ' + r.selector)
      if (/:not\(|:nth|:first-child|:last-child/.test(r.selector)) problems.push('不支持的伪类 ' + r.selector)
    }
    // 颜色只允许出现在 app.wxss 的第一个 page 块（变量定义）
    const isVarBlock = name === 'app.wxss' && idx === 0 && r.selector === 'page'
    if (!isVarBlock && COLOR.test(r.body)) problems.push('写死颜色（请用 var(--x)）：' + r.selector)
    ;(r.body.match(/var\(\s*(--[a-z0-9-]+)/g) || []).forEach(m => {
      const v = m.replace(/var\(\s*/, '')
      if (!defined[v]) problems.push('未定义的变量 ' + v + '：' + r.selector)
    })
  })
  if (problems.length) no('wxss', name + ': ' + problems.join('；'))
  else ok('wxss', name)
})

// ---------- wxml ----------
const VOID = {}
const KEYWORDS = { true: 1, false: 1, null: 1, undefined: 1, item: 1, index: 1 }
files.filter(f => f.endsWith('.wxml')).forEach(f => {
  const name = rel(f)
  const src = fs.readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '')
  const js = fs.existsSync(f.replace(/\.wxml$/, '.js')) ? fs.readFileSync(f.replace(/\.wxml$/, '.js'), 'utf8') : ''
  const problems = []
  // 先把 {{ }} 里的内容换成占位，避免表达式里的 > < 干扰标签解析
  const exprs = []
  const flat = src.replace(/\{\{([\s\S]*?)\}\}/g, (m, e) => { exprs.push(e); return '{{}}' })
  const stack = []
  const tagRe = /<(\/?)([A-Za-z][\w-]*)([^>]*?)(\/?)>/g
  let m
  while ((m = tagRe.exec(flat))) {
    const closing = m[1] === '/', tag = m[2], selfClose = m[4] === '/'
    if (closing) {
      const top = stack.pop()
      if (top !== tag) { problems.push('标签没有正确闭合：期望 </' + top + '>，实际 </' + tag + '>'); break }
    } else if (!selfClose) stack.push(tag)
  }
  if (!problems.length && stack.length) problems.push('标签未闭合：' + stack.join(','))
  // 事件处理函数必须在页面 js 里存在
  const handlers = {}
  ;(flat.match(/\b(?:bind|catch)[a-z:]+="[A-Za-z_]\w*"/g) || []).forEach(h => { handlers[h.split('"')[1]] = 1 })
  Object.keys(handlers).forEach(h => { if (!new RegExp('\\b' + h + '\\s*\\(').test(js)) problems.push('页面 js 里没有处理函数 ' + h) })
  // 表达式里的根变量必须在页面 js 里出现过（data 声明或 setData）
  const loopVars = {}
  ;(flat.match(/wx:for-(?:item|index)="\w+"/g) || []).forEach(x => { loopVars[x.split('"')[1]] = 1 })
  const seenVars = {}
  exprs.forEach(e => {
    e.replace(/'[^']*'|"[^"]*"/g, ' ').replace(/(^|[^.\w])([A-Za-z_]\w*)/g, (all, pre, id) => {
      if (!KEYWORDS[id] && !loopVars[id]) seenVars[id] = 1
      return all
    })
  })
  Object.keys(seenVars).forEach(v => { if (js && !new RegExp('\\b' + v + '\\b').test(js)) problems.push('页面 js 里没有出现变量 ' + v) })
  if (problems.length) no('wxml', name + ': ' + problems.join('；'))
  else ok('wxml', name)
})

process.exit(bad ? 1 : 0)
