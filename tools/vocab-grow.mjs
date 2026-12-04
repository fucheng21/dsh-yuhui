/**
 * 词表自生长：从已有的记忆里，长出「候选同义词」给人看
 *
 * 用法：node tools/vocab-grow.mjs [--min 2]
 *
 * 只做建议，不改代码。它输出两样：
 *   1. 高频词（2–4 字），附出现在哪些层、几次——这些是「这家人常说的是什么」；
 *   2. 共现词：某个已有标签（身体/钱/工作…）的记忆里，最常跟着出现的词——
 *      这些就是该补进那组的候选。
 */
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const DB = join(HOME, 'yuhui', 'yuhui.db')
const SRC = new URL('..', import.meta.url).pathname + 'index.js'
const min = Number(process.argv[process.argv.indexOf('--min') + 1]) || 2

// 现有的词表（从 index.js 里读，别写第二份）
let known = new Set()
try {
  const code = readFileSync(SRC, 'utf8')
  const block = code.slice(code.indexOf('const TAG_HINTS'), code.indexOf('const hitTags'))
  for (const m of block.matchAll(/'([^']{2,8})'/g)) known.add(m[1])
  const groups = code.slice(code.indexOf('const GROUPS'), code.indexOf('const like'))
  for (const m of groups.matchAll(/'([^']{1,8})'/g)) known.add(m[1])
} catch { /* 读不到就认为词表是空的 */ }

const STOP = new Set(['今天', '昨天', '没有', '什么', '自己', '我们', '时候', '已经', '还是', '这个', '那个',
  '可以', '因为', '所以', '一个', '不是', '就是', '如果', '然后', '现在', '还有', '感觉', '觉得', '东西', '事情',
  '的日记', '这天', '最近', '版本'])

// 这些是「句式开头」不是词：主人认为 / 小鱼建议 / 他要求……
const isNoise = (w) => /^(主人|小鱼|他|她|用户|助手)/.test(w) || w.startsWith('的') || w.endsWith('的')

const db = new DatabaseSync(DB, { readOnly: true })
const rows = db.prepare("SELECT layer, text, tags FROM memory WHERE status='active' AND archived_at=0").all()
db.close()

const freq = new Map()      // 词 → { n, layers:Set }
const co = new Map()        // 标签 → Map(词 → n)
const TAGWORD = { 身体: '身体', 钱: '钱', 工作: '工作', 关系: '关系', 规矩: '规矩', 情绪: '情绪' }

for (const r of rows) {
  const text = String(r.text || '')
  const tags = String(r.tags || '')
  const seen = new Set()
  for (const w of text.match(/[\u4e00-\u9fa5]{2,4}/g) || []) {
    if (STOP.has(w) || known.has(w) || isNoise(w)) continue
    if (seen.has(w)) continue
    seen.add(w)
    const f = freq.get(w) || { n: 0, layers: new Set() }
    f.n++; f.layers.add(r.layer); freq.set(w, f)
    for (const [tag, word] of Object.entries(TAGWORD)) {
      if (!tags.includes(word)) continue
      const m = co.get(tag) || new Map()
      m.set(w, (m.get(w) || 0) + 1); co.set(tag, m)
    }
  }
}

const top = [...freq.entries()].filter(([, f]) => f.n >= min).sort((a, b) => b[1].n - a[1].n).slice(0, 40)
const out = []
out.push('# 词表自生长 · 候选\n')
out.push(`扫了 ${rows.length} 条现行记忆，出现 ≥${min} 次、且不在现有词表里的词：\n`)
for (const [w, f] of top) out.push(`- \`${w}\` ×${f.n}（${[...f.layers].join('/')}）`)

out.push('\n## 各标签的共现候选\n')
for (const [tag, m] of co) {
  const cand = [...m.entries()].filter(([w, n]) => n >= 2 && !known.has(w)).sort((a, b) => b[1] - a[1]).slice(0, 8)
  if (!cand.length) continue
  out.push(`- **${tag}**：` + cand.map(([w, n]) => `${w}×${n}`).join('　'))
}

const dir = join(HOME, 'yuhui', 'vocab')
if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
const file = join(dir, `vocab-${new Date().toISOString().slice(0, 10)}.md`)
writeFileSync(file, out.join('\n') + '\n')
console.log(out.join('\n').slice(0, 1200))
console.log('\n写到：' + file)
