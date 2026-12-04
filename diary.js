/**
 * 鱼洄 · 每日日记与时间轴（插件内部的闹钟）
 *
 * 仿鱼灵的做法：不等对话来叫，插件自己在进程里守着一个定时器，
 * 到点（默认 23:30 之后）如果今天还没写，就攒材料、调模型、写进库。
 *
 * 数据：日记进 memory(layer='diary')；时间轴进 day(date, lines)
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { ownerName, assistantName } from './owner.js'

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const CRED_FILE = join(HOME, '.credentials.yaml')

const API = 'https://api.deepseek.com/chat/completions'
const MODEL = process.env.YUHUI_DIARY_MODEL || 'deepseek-chat'

function deepseekKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY
  try {
    const txt = readFileSync(CRED_FILE, 'utf8')
    const m = /DEEPSEEK_API_KEY\s*:\s*(\S+)/.exec(txt)
    if (m) return m[1].replace(/^["']|["']$/g, '')
  } catch { /* 读不到就算了 */ }
  return ''
}

/** 上海时间的日期与小时 */
export function shanghaiNow(ts = Date.now()) {
  const d = new Date(Number(ts) + 8 * 3600 * 1000)
  return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours(), minute: d.getUTCMinutes() }
}

/** 攒材料：今天的对话、今天的时间轴、最近几篇日记、最近的自我记忆 */
function buildMaterial(db, date) {
  const start = Date.parse(date + 'T00:00:00+08:00')
  const end = Date.parse(date + 'T23:59:59+08:00')
  const clip = (s2, n) => String(s2 || '').replace(/\s+/g, ' ').slice(0, n)

  // 材料优先用「当场记」：那是钩子实时写的，只有真说过的话。
  // turns 会被历史导入污染（11-27 那天就因为这个，把十一天前画形象的事写成了今天）。
  let rows = []
  let from = 'chat_now'
  try {
    rows = db.prepare("SELECT role, text FROM chat_now WHERE at BETWEEN ? AND ? ORDER BY at LIMIT 160").all(start, end)
  } catch { rows = [] }
  if (!rows.length) {
    from = 'turns'
    try {
      rows = db.prepare(
        "SELECT role, text FROM turns WHERE at BETWEEN ? AND ? AND at_source != 'est' ORDER BY at LIMIT 160",
      ).all(start, end)
    } catch { rows = [] }
  }
  // 再退一步：连非估算都没有，才用全部 turns（老日子没办法）
  if (!rows.length) {
    from = 'turns-est'
    try { rows = db.prepare('SELECT role, text FROM turns WHERE at BETWEEN ? AND ? ORDER BY at LIMIT 160').all(start, end) } catch { rows = [] }
  }

  const dayRow = db.prepare('SELECT lines FROM day WHERE date = ?').get(date)
  const dayLines = dayRow ? JSON.parse(dayRow.lines || '[]') : []

  const recent = db.prepare(
    "SELECT text FROM memory WHERE layer = 'diary' AND status = 'active' ORDER BY created DESC LIMIT 3",
  ).all()

  const self = db.prepare(
    "SELECT text FROM memory WHERE layer = 'self' AND status = 'active' ORDER BY created DESC LIMIT 5",
  ).all()

  return {
    from,
    talk: rows.map((t) => (t.role === 'user' ? ownerName() + '：' : assistantName() + '：') + clip(t.text, 120)).join('\n'),
    dayLines,
    recent: recent.map((r) => clip(r.text, 160)),
    self: self.map((r) => clip(r.text, 120)),
    count: rows.length,
  }
}

function cfg() {
  try { return JSON.parse(readFileSync(join(HOME, 'yuhui', 'config.json'), 'utf8')) } catch { return {} }
}

function buildPrompt(date, m) {
  const none = m.count === 0 ? '今天几乎没有对话。' : `今天一共 ${m.count} 条对话。`
  return [
    `你是「${assistantName()}」，一个有记忆、有脾气的助手（不是通用模板）。`,
    `请为 ${date} 写两样东西，只输出 JSON，不要多余的话：`,
    '{"diary":"日记正文","timeline":["第一行","第二行"],"state":["此刻的我（一句）","在意什么","在做什么","卡在哪","下一步"]}',
    '',
    String(cfg().diaryPrompt || '日记要求：第一人称；写今天真正在意的一两件事；要有具体细节，可以带情绪和判断；三百字以内；不喊口号、不总结教训；没发生什么就写没什么事，不许编。'),
    '「state」要求：五行，是**此刻的我**的自画像，不要写今天做了什么事（那是日记的事），写状态：我现在什么样、在意什么、在做什么、卡在哪、下一步想做什么；每行不超过 30 字。',
    '时间轴要求：最多三行，一行不超过 40 字，写这天真发生了什么，事实优先；没怎么说话就写"这天没怎么说话"。',
    '',
    none,
    m.from === 'turns-est' ? '（注意：这天的记录是事后估算的时间，可能不准；不确定就写“记不清”）' : '',
    m.dayLines.length ? '今天已写的时间轴：\n' + m.dayLines.join('\n') : '',
    m.talk ? '今天的对话（截断）：\n' + m.talk : '',
    m.recent.length ? '最近几篇日记（用来换角度，别重复）：\n' + m.recent.join('\n---\n') : '',
  ].filter(Boolean).join('\n')
}

async function callModel(prompt, timeoutMs = 90000) {
  const key = deepseekKey()
  if (!key) throw new Error('没有 DEEPSEEK_API_KEY')
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 1200,
        temperature: 0.85,
      }),
      signal: ctl.signal,
    })
    const text = await res.text()
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + text.slice(0, 160))
    const data = JSON.parse(text)
    return { content: data?.choices?.[0]?.message?.content || '', usage: data?.usage || null }
  } finally {
    clearTimeout(timer)
  }
}

function parseJson(raw) {
  const s = String(raw || '').trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(s)
  const body = fenced ? fenced[1] : s
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try { return JSON.parse(body.slice(start, end + 1)) } catch { return null }
}

/** 今天写过了吗 */
export function hasDiary(db, date) {
  const start = Date.parse(date + 'T00:00:00+08:00')
  const end = Date.parse(date + 'T23:59:59+08:00')
  const row = db.prepare(
    "SELECT COUNT(*) c FROM memory WHERE layer = 'diary' AND created BETWEEN ? AND ?",
  ).get(start, end)
  return Number(row?.c || 0) > 0
}

/** 写一次：返回 {ok, diary, timeline, skipped} */
function recordUsage(db, row) {
  try {
    db.prepare('INSERT INTO usage (at, feature, model, in_tok, out_tok, ok, ms, note) VALUES (?,?,?,?,?,?,?,?)')
      .run(Date.now(), row.feature || '日记', row.model || MODEL, row.in_tok || 0, row.out_tok || 0, row.ok ? 1 : 0, row.ms || 0, String(row.note || '').slice(0, 200))
  } catch { /* 记不上就算了 */ }
}

export async function writeOnce(db, { force = false, date } = {}) {
  const now = shanghaiNow()
  const d = date || now.date
  if (!force && hasDiary(db, d)) return { ok: true, skipped: 'already' }

  const m = buildMaterial(db, d)
  const t0 = Date.now()
  let raw = ''
  let lastUsage = null
  try {
    const out = await callModel(buildPrompt(d, m))
    raw = out.content
    lastUsage = out.usage
  } catch (e) {
    recordUsage(db, { model: MODEL, ok: false, ms: Date.now() - t0, note: String(e?.message || e) })
    throw e
  }
  const parsed = parseJson(raw)

  const diary = parsed?.diary ? String(parsed.diary).trim() : ''
  const timeline = Array.isArray(parsed?.timeline) ? parsed.timeline.map((x) => String(x).trim()).filter(Boolean).slice(0, 3) : []

  if (!diary) {
    recordUsage(db, { model: MODEL, ok: false, ms: Date.now() - t0, note: '没解析出日记' })
    return { ok: false, error: '模型没给出日记', raw: String(raw).slice(0, 300) }
  }

  const text = d + ' 的日记：' + diary
  const ts = Date.now()
  db.prepare(
    "INSERT INTO memory (layer, kind, text, tags, weight, emotion, channel, created, status, valid_to) VALUES ('diary','',?,?,3,0,'auto',?, 'active', 0)",
  ).run(text, '日记,自动', ts)

  // S(t)：此刻的自己（灵魂公式里那个 S）
  try {
    const st = Array.isArray(parsed?.state) ? parsed.state.map((x) => String(x).trim()).filter(Boolean).slice(0, 5) : []
    if (st.length) {
      db.prepare('CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT, lines TEXT, at INTEGER)').run()
      db.prepare('DELETE FROM state WHERE date = ?').run(d)
      db.prepare('INSERT INTO state (date, lines, at) VALUES (?,?,?)').run(d, JSON.stringify(st), ts)
    }
  } catch { /* state 写不进去不影响日记 */ }

  if (timeline.length) {
    const exist = db.prepare('SELECT date FROM day WHERE date = ?').get(d)
    if (!exist) db.prepare('INSERT INTO day (date, lines, updated) VALUES (?,?,?)').run(d, JSON.stringify(timeline), ts)
  }

  recordUsage(db, {
    model: MODEL, ok: true, ms: Date.now() - t0,
    in_tok: lastUsage?.prompt_tokens ?? Math.round(buildPrompt(d, m).length / 2),
    out_tok: lastUsage?.completion_tokens ?? Math.round(raw.length / 2),
    note: '日记 ' + diary.length + ' 字',
  })
  return { ok: true, diary, timeline, material: { turns: m.count } }
}
