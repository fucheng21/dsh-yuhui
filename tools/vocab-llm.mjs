/**
 * 词表自生长（模型版）：让模型读这批记忆，抽出「该进词表的词」，并按标签归类
 *
 * 用法：
 *   node tools/vocab-llm.mjs            抽最近 7 天的记忆
 *   node tools/vocab-llm.mjs --days 30  抽最近 30 天
 *   node tools/vocab-llm.mjs --write    结果写进 ~/.dsh/yuhui/vocab/latest.json（只存候选，不改代码）
 *
 * 为什么用模型而不是统计：中文不装分词词典，按字滑窗切出来一半是噪音（「有备份兜」「行和一篇」）。
 */
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const DB = join(HOME, 'yuhui', 'yuhui.db')
const args = process.argv.slice(2)
const days = Number(args[args.indexOf('--days') + 1]) || 7
const doWrite = args.includes('--write')

function key() {
  try {
    const y = readFileSync(join(HOME, '.credentials.yaml'), 'utf8')
    const m = y.match(/DEEPSEEK_API_KEY:\s*["']?([^"'\s]+)/)
    if (m) return m[1]
  } catch { /* 忽略 */ }
  return process.env.DEEPSEEK_API_KEY || ''
}

const db = new DatabaseSync(DB, { readOnly: true })
const rows = db.prepare(`SELECT id, layer, tags, text FROM memory
  WHERE status='active' AND archived_at=0 AND created >= ? ORDER BY created DESC LIMIT 120`).all(Date.now() - days * 864e5)
db.close()

if (!rows.length) { console.log('这段时间没有新记忆，跳过'); process.exit(0) }

const lines = rows.map((r) => `[${r.layer}] ${String(r.text).replace(/\s+/g, ' ').slice(0, 100)}`).join('\n')
const prompt = `下面是这个人最近说过、记下来的事。请从他**实际用过的说法**里，挑出值得进检索词表的词。

要求：
1. 只挑 2–4 个汉字的**名词或口语说法**（例：腰疼、加班、押金、拼豆、节点）；
2. 按这六类归类：身体 / 工作 / 钱 / 关系 / 情绪 / 规矩。归不进的丢掉；
3. 跳过「主人」「小鱼」「这天」这类句式词，也不要数词、形容词；
4. 每类最多 6 个。

只输出 JSON，形如：
{"身体":["腰疼"],"工作":["加班"],"钱":["押金"],"关系":[],"情绪":[],"规矩":[]}

记忆：
${lines}`

const res = await fetch('https://api.deepseek.com/chat/completions', {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key() },
  body: JSON.stringify({
    model: 'deepseek-chat',
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.2,
    response_format: { type: 'json_object' },
  }),
})
if (!res.ok) { console.log('接口失败:', res.status, (await res.text()).slice(0, 200)); process.exit(1) }
const data = await res.json()
const raw = data?.choices?.[0]?.message?.content || '{}'
let parsed = {}
try { parsed = JSON.parse(raw) } catch { console.log('模型没给 JSON:', raw.slice(0, 200)); process.exit(1) }

const usage = data.usage || {}
const dir = join(HOME, 'yuhui', 'vocab')
if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
const out = { at: new Date().toISOString(), days, model: data.model, usage, words: parsed }
// 记一笔用量，好对账
try {
  const w = new DatabaseSync(DB)
  w.prepare('INSERT INTO usage (at, feature, model, in_tok, out_tok, ok, ms, note) VALUES (?,?,?,?,?,1,0,?)')
    .run(Date.now(), '词表', data.model || 'deepseek-chat', usage.prompt_tokens || 0, usage.completion_tokens || 0, `抽出 ${Object.values(parsed).flat().length} 个候选词`)
  w.close()
} catch { /* 记不上不影响结果 */ }
if (doWrite) {
  writeFileSync(join(dir, 'latest.json'), JSON.stringify(out, null, 1))
  appendFileSync(join(dir, 'history.jsonl'), JSON.stringify(out) + '\n')
}

console.log('抽出来的候选（' + rows.length + ' 条记忆 / 花了 ' + ((usage.prompt_tokens || 0) + (usage.completion_tokens || 0)) + ' token）：')
for (const [tag, ws] of Object.entries(parsed)) {
  if (ws && ws.length) console.log('  ' + tag + '：' + ws.join('　'))
}
if (doWrite) console.log('\n已写 ' + join(dir, 'latest.json'))
