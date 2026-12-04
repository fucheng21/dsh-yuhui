/**
 * 鱼洄 · 聊完自动记
 *
 * 每轮结束时（agent/turn-stopping）在后台做一次：
 * 拿这一轮新说的话，让模型抽 0~3 条值得记住的东西（事实/事件/感受）+ 一句话小结，
 * 去重后写进 memory。走 DeepSeek 官方接口，开销记在 usage 表里。
 *
 * 设计上的克制：
 * - 一轮最多一次，且只在有新话时跑；
 * - 抽不出来就什么都不写，不做「为了记而记」；
 * - 同样的文字（hash 相同）不再重复入。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { ownerName, assistantName } from './owner.js'
import { createHash } from 'node:crypto'

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const CRED_FILE = join(HOME, '.credentials.yaml')
const API = 'https://api.deepseek.com/chat/completions'
const MODEL = process.env.YUHUI_AUTOMEM_MODEL || 'deepseek-chat'

function deepseekKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY
  try {
    const txt = readFileSync(CRED_FILE, 'utf8')
    const m = /DEEPSEEK_API_KEY\s*:\s*(\S+)/.exec(txt)
    if (m) return m[1].replace(/^["']|["']$/g, '')
  } catch { /* 读不到就算了 */ }
  return ''
}

const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').slice(0, n)


/**
 * 预筛：不调模型，纯本地判断这一轮值不值得记。
 * 目标——该细的地方不粗（每轮都可抽），该省的地方不花（寒暄不烧钱）。
 */
const STRONG = [
  // 指令与规矩（最要紧）
  '记住', '以后别', '别再', '不许', '不要', '必须', '每次都', '下次', '规矩', '底线', '原则', '答应', '承诺', '约定',
  // 偏好与感受
  '喜欢', '不喜欢', '讨厌', '怕', '受不了', '习惯', '难受', '开心', '生气', '伤心',
  // 身体与生活
  '腰疼', '腰痛', '腰酸', '背痛', '生病', '医院', '吃药', '睡不着', '熬夜', '夜班',
  // 钱与工作
  '工资', '手头紧', '没钱', '借钱', '还钱', '辞职', '上班', '进厂', '冷冻区', '开店', '拼豆', '止损',
  // 人与关系
  '女朋友', '女朋友', '家里', '我妈', '奶奶', '爸爸', '生日',
  // 决定与变动
  '决定', '搬家', '买了', '卖了', '转租', '换工作',
]
const WEAK = ['因为', '所以', '其实', '觉得', '希望', '以后', '一直', '总是', '每次', '从来']

export function prefilter(talk) {
  const mine = talk.filter((t) => t.role === 'user').map((t) => String(t.text || ''))
  const all = talk.map((t) => String(t.text || '')).join('\n')
  const hits = []
  for (const w of STRONG) if (all.includes(w)) hits.push(w)
  for (const w of WEAK) if (all.includes(w)) hits.push(w)
  const userChars = mine.join('').length
  const totalChars = all.length

  // 对方说的话才有分量：对方一个字没说 → 基本不抽
  if (!mine.length) return { pass: false, hits, score: 0, reason: 'no-user-talk' }
  // 对方这一轮说满 20 个字 → 一律抽（可配置的硬杠，宁可多花几分钱也不漏）
  if (userChars >= 20) return { pass: true, hits, score: 99, reason: 'length20' }
  // 不足 20 字又没有强词 → 当寒暄跳过
  if (!hits.some((h) => STRONG.includes(h))) return { pass: false, hits, score: 0, reason: 'small-talk' }
  // 命中强词或句子够长 → 抽
  const strongHit = hits.some((h) => STRONG.includes(h))
  const score = hits.length + (userChars > 120 ? 3 : 0) + (totalChars > 400 ? 2 : 0)
  return { pass: strongHit || score >= 3, hits: hits.slice(0, 6), score, reason: strongHit ? 'keyword' : (score >= 3 ? 'volume' : 'weak') }
}

export function ensureKv(db) {
  db.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)')
}

function getKv(db, k, dflt = '') {
  const r = db.prepare('SELECT v FROM kv WHERE k = ?').get(k)
  return r ? r.v : dflt
}

function setKv(db, k, v) {
  db.prepare('INSERT INTO kv (k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, String(v))
}

/** 取这一轮还没处理过的新话（chat_now 是当场记的流水） */
function freshTalk(db, limit = 24) {
  const lastId = Number(getKv(db, 'automem.chatNowId', '0'))
  let rows = []
  try {
    rows = db.prepare('SELECT id, at, role, text FROM chat_now WHERE id > ? ORDER BY id LIMIT ?').all(lastId, limit)
  } catch { rows = [] }
  return rows
}

function promptFor(talk) {
  const lines = talk.map((t) => (t.role === 'user' ? ownerName() + '：' : assistantName() + '：') + clip(t.text, 300)).join('\n')
  return [
    '下面是一段刚发生的对话。请抽出值得长期记住的东西，只输出 JSON：',
    '{"summary":"一句话小结","items":[{"layer":"fact|event|feel","text":"..."}]}',
    '',
    '规则：',
    '- 只记“以后还可能用到、能改变理解”的东西：偏好、边界、经历、承诺、状态变化；',
    '- 不记寒暄、不记正在处理的临时任务细节、不记重复说过的话；',
    '- 一条一件，写清楚谁/什么/为什么，别超过 60 字；',
    '- 最多 3 条；没有值得记的就返回空数组；',
    '- layer：fact=客观事实，event=发生过的事，feel=他的感受或情绪。',
    '',
    '对话：',
    lines,
  ].join('\n')
}

async function callModel(prompt, timeoutMs = 45000) {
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
        max_tokens: 600,
        temperature: 0.3,
      }),
      signal: ctl.signal,
    })
    const text = await res.text()
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + text.slice(0, 140))
    const data = JSON.parse(text)
    return { raw: data?.choices?.[0]?.message?.content || '', usage: data?.usage || null }
  } finally {
    clearTimeout(timer)
  }
}

function parseJson(raw) {
  const s = String(raw || '')
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(s)
  const body = fenced ? fenced[1] : s
  const a = body.indexOf('{')
  const b = body.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try { return JSON.parse(body.slice(a, b + 1)) } catch { return null }
}

const LAYER_MAP = { fact: 'fact', event: 'event', feel: 'situation', situation: 'situation' }

function recordUsage(db, row) {
  try {
    db.prepare('INSERT INTO usage (at, feature, model, in_tok, out_tok, ok, ms, note) VALUES (?,?,?,?,?,?,?,?)')
      .run(Date.now(), '自动记', MODEL, row.in_tok || 0, row.out_tok || 0, row.ok ? 1 : 0, row.ms || 0, String(row.note || '').slice(0, 160))
  } catch { /* 记不上就算了 */ }
}

/**
 * 跑一次。返回 {ok, added, skipped, error}
 * 任何时候都不抛，调用方在事件里 fire-and-forget。
 */
export async function autoRemember(db, { force = false } = {}) {
  ensureKv(db)
  const talk = freshTalk(db)
  if (!talk.length) return { ok: true, skipped: 'no-new-talk', added: 0 }
  const pre = prefilter(talk)
  if (!force && !pre.pass) {
    // 不值得记：推进水位线（原文仍在 turns 里可检索），攒够若干轮兜底抽一次
    const miss = Number(getKv(db, 'automem.missStreak', '0')) + 1
    setKv(db, 'automem.missStreak', String(miss))
    if (miss < 8) {
      setKv(db, 'automem.chatNowId', String(talk[talk.length - 1].id))
      return { ok: true, skipped: 'prefilter', hits: pre.hits, added: 0 }
    }
    setKv(db, 'automem.missStreak', '0')   // 兜底：连续八轮没抽，硬抽一次
  }

  const lastId = talk[talk.length - 1].id
  const t0 = Date.now()
  let raw = '', usage = null
  try {
    const r = await callModel(promptFor(talk))
    raw = r.raw; usage = r.usage
  } catch (e) {
    recordUsage(db, { ok: false, ms: Date.now() - t0, note: String(e?.message || e) })
    setKv(db, 'automem.chatNowId', String(lastId))   // 这段就跳过，别一直卡着重试
    return { ok: false, error: String(e?.message || e), added: 0 }
  }

  const parsed = parseJson(raw) || {}
  const items = Array.isArray(parsed.items) ? parsed.items.slice(0, 3) : []
  const summary = parsed.summary ? String(parsed.summary).trim() : ''

  let added = 0
  const ts = Date.now()
  const ins = db.prepare(
    "INSERT OR IGNORE INTO memory (layer, kind, text, tags, weight, emotion, channel, hash, created, status, valid_to) VALUES (?,?,?,?,3,0,'auto',?,?, 'active', 0)",
  )
  for (const it of items) {
    const text = String(it?.text || '').trim()
    if (text.length < 4) continue
    const layer = LAYER_MAP[String(it?.layer || 'fact')] || 'fact'
    const h = createHash('sha1').update(text).digest('hex').slice(0, 16)
    try {
      const info = ins.run(layer, '', text, '自动', h, ts)
      if (Number(info.changes) > 0) added++
    } catch { /* 重复或写不进就跳过 */ }
  }

  recordUsage(db, {
    ok: true, ms: Date.now() - t0,
    in_tok: usage?.prompt_tokens ?? Math.round(promptFor(talk).length / 2),
    out_tok: usage?.completion_tokens ?? Math.round(raw.length / 2),
    note: '记下 ' + added + ' 条' + (summary ? '：' + clip(summary, 40) : ''),
  })
  setKv(db, 'automem.chatNowId', String(lastId))
  setKv(db, 'automem.missStreak', '0')

  return { ok: true, added, summary, items: items.length }
}
