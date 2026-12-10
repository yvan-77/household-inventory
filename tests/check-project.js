// 运行：node tests/check-project.js
// 检查：所有 .json 语法；所有 .js 语法（node --check）；app.json 里每个页面都有 wxml/wxss/js/json 四个文件；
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

process.exit(bad ? 1 : 0)
