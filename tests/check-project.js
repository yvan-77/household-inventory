// 运行：node tests/check-project.js
// 检查：所有 .json 语法；app.json 里每个页面都有 wxml/wxss/js/json 四个文件。
const fs = require('fs')
const path = require('path')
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

process.exit(bad ? 1 : 0)
