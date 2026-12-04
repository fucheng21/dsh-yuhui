/**
 * 风格集蒸馏（第一步：从过去的原文里捞“主人纠正我”的样本）
 *
 * 只读 turns，写 ~/.dsh/yuhui/style.jsonl
 * 用法：node tools/style-distill.mjs [--preview]
 *
 * 不调模型、不花钱。捞出来的只是候选，后面要人工抽检。
 */
import { DatabaseSync } from 'node:sqlite'
import { writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const DB = join(HOME, 'yuhui', 'yuhui.db')
const OUT = join(HOME, 'yuhui', 'style.jsonl')

/** 像“纠正/要求/定规矩”的说法 */
// 只留“明确的纠正/指令”，不要把普通提问也算进来
const CUES = [/不对/, /不许/, /不要/, /别再/, /别总/, /别把/, /别乱/, /又(说|错|忘|来|犯)/,
  /错了/, /该打/, /记住/, /我说过/, /说过/, /下次/, /以后/, /改成/, /重复/, /漏(了|掉)/, /没看/]
const QUESTIONISH = /[?？]\s*$/

const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim()

const db = new DatabaseSync(DB, { readOnly: true })
const rows = db.prepare('SELECT id, role, text, at, session FROM turns ORDER BY at ASC').all()
db.close()

const seen = new Set()
const items = []
for (let i = 0; i < rows.length; i++) {
  const r = rows[i]
  if (r.role !== 'user') continue
  const t = norm(r.text)
  if (!t || t.length > 80) continue            // 太长的是叙事，不像一句纠正
  if (!CUES.some((re) => re.test(t))) continue
  if (QUESTIONISH.test(t)) continue            // 提问不是纠错
  const key = t.slice(0, 30)
  if (seen.has(key)) continue                   // 早期导入有重复，去重
  seen.add(key)

  // 找紧接着的我那条回复（同一会话、时间在后）
  let reply = null
  for (let j = i + 1; j < Math.min(rows.length, i + 6); j++) {
    if (rows[j].role === 'assistant' && (!r.session || rows[j].session === r.session)) { reply = norm(rows[j].text); break }
  }
  items.push({ at: Number(r.at), user: t, reply: reply ? reply.slice(0, 400) : '' })
}

writeFileSync(OUT, items.map((x) => JSON.stringify(x)).join('\n') + '\n')
console.log('候选', items.length, '条 →', OUT)
for (const x of items.slice(-8)) console.log(' ·', x.user.slice(0, 44), '| 回复', x.reply ? x.reply.slice(0, 30) + '…' : '（没配上）')
