/**
 * 周记：把一周的零碎熬成一页（纯本地，不调模型，不花钱）
 *
 * 用法：node tools/weekly.mjs [--days 7] [--write]
 *   --write  同时往库里记一条 layer=event 的【周记】记忆
 *
 * 它做三件事：
 *   1. 七天的三行时间轴，收成一页；
 *   2. 日记只取头一句（那是最在意的那件事）；
 *   3. 统计这周反复出现的词，和还挂着的悬案。
 */
import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { writeFileSync, mkdirSync, existsSync } from 'node:fs'

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const DB = join(HOME, 'yuhui', 'yuhui.db')
const OUTDIR = join(HOME, 'yuhui', 'weekly')
const args = process.argv.slice(2)
const days = Number((args[args.indexOf('--days') + 1] || 7)) || 7
const doWrite = args.includes('--write')

const tz = 8 * 3600 * 1000
const fmt = (ms) => new Date(ms + tz).toISOString().slice(0, 10)
const now = Date.now()
const from = fmt(now - (days - 1) * 864e5)
const to = fmt(now)

const db = new DatabaseSync(DB, { readOnly: !doWrite })
const dayRows = db.prepare('SELECT date, lines FROM day WHERE date >= ? AND date <= ? ORDER BY date').all(from, to)
const diaries = db.prepare("SELECT id, text, created FROM memory WHERE layer='diary' AND created >= ? ORDER BY created").all(now - days * 864e5)
const loops = db.prepare("SELECT id, what FROM loop WHERE status != 'closed' ORDER BY id DESC LIMIT 6").all()

// 词频：只数两字以上的中文词，去掉常见虚词
const stop = new Set(['今天', '没有', '什么', '一个', '自己', '我们', '时候', '已经', '还是', '这个', '那个', '可以', '因为', '所以'])
const freq = new Map()
for (const d of dayRows) for (const line of JSON.parse(d.lines)) {
  for (const w of String(line).match(/[\u4e00-\u9fa5]{2,4}/g) || []) {
    if (stop.has(w)) continue
    freq.set(w, (freq.get(w) || 0) + 1)
  }
}
const top = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).filter(([, n]) => n > 1)

const out = []
out.push(`# 周记 ${from} → ${to}\n`)
out.push('## 每天一句\n')
for (const d of dayRows) {
  const first = JSON.parse(d.lines)[0] || ''
  out.push(`- **${d.date.slice(5)}** ${first}`)
}
out.push('\n## 这周日记在意的\n')
for (const x of diaries) {
  const head = String(x.text).replace(/^.*的日记：/, '').split(/[。！？]/)[0]
  out.push(`- ${head.slice(0, 60)}`)
}
if (top.length) out.push('\n## 反复出现的词\n\n' + top.map(([w, n]) => `\`${w}\`×${n}`).join('　'))
if (loops.length) out.push('\n## 还挂着的\n' + loops.map((l) => `- #${l.id} ${String(l.what).slice(0, 50)}`).join('\n'))
out.push('\n---\n（本地生成，不调模型）\n')

const text = out.join('\n')
if (!existsSync(OUTDIR)) mkdirSync(OUTDIR, { recursive: true })
const file = join(OUTDIR, `week-${to}.md`)
writeFileSync(file, text)

if (doWrite) {
  const w = new DatabaseSync(DB)
  const stamp = Date.now()
  const summary = `【周记 · ${from} 至 ${to}】` + (dayRows.map((d) => (JSON.parse(d.lines)[0] || '')).filter(Boolean).slice(0, 3).join('；') || '这周没怎么说话')
  w.prepare(`INSERT INTO memory (person_id, layer, kind, text, tags, weight, emotion, source, channel, hash, created, updated)
    VALUES ('self','event','周记',?, '周记,自动', 3, 0, 'weekly', 'ui', ?, ?, ?)`)
    .run(summary.slice(0, 400), 'wk' + stamp, stamp, stamp)
  w.close()
  console.log('已记一条【周记】记忆')
}
console.log('写好：' + file + '（' + dayRows.length + ' 天 / ' + diaries.length + ' 篇日记）')
