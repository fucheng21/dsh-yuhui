#!/usr/bin/env node
/**
 * 鱼洄 · MCP 服务（最小可用）
 *
 * 让支持 MCP 的客户端（Cursor / Claude Desktop / Antigravity …）直接读写同一个记忆库。
 *
 * 两种跑法：
 *   1) stdio（本地客户端最常用）：
 *        node tools/mcp-server.mjs
 *      客户端配置里写 command: node, args: [".../tools/mcp-server.mjs"]
 *   2) HTTP（多个客户端、或跨机器）：
 *        node tools/mcp-server.mjs --http 7317
 *      然后 POST http://127.0.0.1:7317/mcp
 *
 * 只暴露四个动作：recall（想）/ remember（记）/ task（任务卡）/ handoff（交接卡）。
 * 库位置跟插件一致：DSH_HOME/yuhui/yuhui.db（默认 ~/.dsh）。
 */
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { createServer } from 'node:http'

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const DB_FILE = join(HOME, 'yuhui', 'yuhui.db')
const VERSION = '0.1.0'

function openDb(writable = false) {
  if (!existsSync(DB_FILE)) throw new Error('还没有记忆库：' + DB_FILE)
  return new DatabaseSync(DB_FILE, writable ? {} : { readOnly: true })
}

/** 从一句话里捞相关记忆（比插件里的简化：字面 + 标签两路） */
function recall(query, limit = 5) {
  const q = String(query || '').trim()
  if (!q || q.length < 2) return []
  const db = openDb()
  try {
    const like = '%' + q.slice(0, 12) + '%'
    const rows = db.prepare(`SELECT id, layer, text, weight FROM memory
      WHERE status='active' AND archived_at=0 AND text LIKE ?
      ORDER BY weight DESC, id DESC LIMIT ?`).all(like, limit)
    if (rows.length) return rows
    // 兜底：同字重叠（简单版）
    const chars = [...new Set(q.replace(/\s+/g, '').split(''))].slice(0, 8)
    const all = db.prepare(`SELECT id, layer, text, weight FROM memory
      WHERE status='active' AND archived_at=0 ORDER BY weight DESC, id DESC LIMIT 400`).all()
    const scored = all.map((r) => {
      const t = String(r.text)
      let hit = 0
      for (const c of chars) if (t.includes(c)) hit++
      return { ...r, score: hit }
    }).filter((r) => r.score >= 2).sort((a, b) => b.score - a.score).slice(0, limit)
    return scored
  } finally { try { db.close() } catch { /* 忽略 */ } }
}

function remember(text, layer = 'fact', weight = 3) {
  const t = String(text || '').trim()
  if (!t) throw new Error('要记什么？text 不能为空')
  const db = openDb(true)
  try {
    const info = db.prepare(`INSERT INTO memory (layer, kind, text, tags, weight, emotion, channel, created, status, valid_to)
      VALUES (?,?,?,?,?,0,'mcp',?, 'active', 0)`).run(String(layer), '', t, 'mcp', Number(weight) || 3, Date.now())
    return Number(info.lastInsertRowid)
  } finally { try { db.close() } catch { /* 忽略 */ } }
}

function task(args = {}) {
  const db = openDb(true)
  try {
    const a = String(args.action || 'list')
    if (a === 'list') {
      return db.prepare("SELECT id, title, next, blocker FROM task WHERE status='open' ORDER BY updated DESC LIMIT 5").all()
    }
    if (a === 'add') {
      const info = db.prepare(`INSERT INTO task (title, goal, steps, blocker, next, files, created, updated)
        VALUES (?,?,?,?,?,?,?,?)`).run(String(args.title || '未命名'), String(args.goal || ''), String(args.step || ''),
        String(args.blocker || ''), String(args.next || ''), '', Date.now(), Date.now())
      return { id: Number(info.lastInsertRowid) }
    }
    const id = Number(args.id)
    if (!id) throw new Error('update/done 要传 id')
    if (a === 'done') {
      db.prepare("UPDATE task SET status='done', updated=? WHERE id=?").run(Date.now(), id)
      return { ok: true }
    }
    const cur = db.prepare('SELECT * FROM task WHERE id=?').get(id)
    if (!cur) throw new Error('没有这个任务')
    const steps = args.step ? (String(cur.steps || '') + (cur.steps ? '\n' : '') + String(args.step)) : cur.steps
    db.prepare('UPDATE task SET goal=?, steps=?, blocker=?, next=?, updated=? WHERE id=?').run(
      args.goal ?? cur.goal, steps, args.blocker ?? cur.blocker, args.next ?? cur.next, Date.now(), id)
    return { ok: true }
  } finally { try { db.close() } catch { /* 忽略 */ } }
}

function handoff(turns = 20) {
  const db = openDb()
  try {
    const rows = db.prepare('SELECT role, text FROM turns ORDER BY at DESC LIMIT ?').all(Math.min(60, Math.max(5, Number(turns) || 20))).reverse()
    return rows.map((r) => (r.role === 'user' ? '对方：' : '我：') + String(r.text).replace(/\s+/g, ' ').slice(0, 160)).join('\n')
  } finally { try { db.close() } catch { /* 忽略 */ } }
}

const TOOLS = [
  {
    name: 'recall',
    description: '从记忆库里找和这句话相关的旧事',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] },
  },
  {
    name: 'remember',
    description: '往记忆库里记一条',
    inputSchema: { type: 'object', properties: { text: { type: 'string' }, layer: { type: 'string' }, weight: { type: 'number' } }, required: ['text'] },
  },
  {
    name: 'task',
    description: '任务卡：list / add / update / done',
    inputSchema: { type: 'object', properties: { action: { type: 'string' }, id: { type: 'number' }, title: { type: 'string' }, goal: { type: 'string' }, step: { type: 'string' }, blocker: { type: 'string' }, next: { type: 'string' } } },
  },
  {
    name: 'handoff',
    description: '最近几轮对话，给别的模型接手用',
    inputSchema: { type: 'object', properties: { turns: { type: 'number' } } },
  },
]

function callTool(name, args) {
  switch (name) {
    case 'recall': return recall(args.query, args.limit)
    case 'remember': return { id: remember(args.text, args.layer, args.weight) }
    case 'task': return task(args)
    case 'handoff': return handoff(args.turns)
    default: throw new Error('没有这个工具：' + name)
  }
}

/** 处理一条 JSON-RPC 请求，返回响应对象（通知类返回 null） */
function handle(msg) {
  const { id, method, params } = msg || {}
  const ok = (result) => ({ jsonrpc: '2.0', id, result })
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } })
  try {
    switch (method) {
      case 'initialize':
        return ok({
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'yuhui', version: VERSION },
        })
      case 'notifications/initialized':
      case 'initialized':
        return null
      case 'tools/list':
        return ok({ tools: TOOLS })
      case 'tools/call': {
        const name = params?.name
        const result = callTool(name, params?.arguments || {})
        return ok({ content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 1) }] })
      }
      case 'ping':
        return ok({})
      default:
        return fail(-32601, '不支持的方法：' + method)
    }
  } catch (e) {
    return fail(-32000, String(e?.message || e))
  }
}

const httpPortArg = process.argv.indexOf('--http')
if (httpPortArg > -1) {
  const port = Number(process.argv[httpPortArg + 1] || 7317)
  const server = createServer((req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: '只收 POST /mcp' }))
      return
    }
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      let out = null
      try {
        const msg = JSON.parse(body)
        out = Array.isArray(msg) ? msg.map(handle).filter(Boolean) : handle(msg)
      } catch (e) {
        out = { jsonrpc: '2.0', id: null, error: { code: -32700, message: '解析失败' } }
      }
      res.writeHead(out ? 200 : 202, { 'content-type': 'application/json' })
      res.end(out ? JSON.stringify(out) : '')
    })
  })
  server.listen(port, '127.0.0.1', () => {
    console.error(`[yuhui-mcp] http 模式：http://127.0.0.1:${port}/mcp　库：${DB_FILE}`)
  })
} else {
  // stdio 模式：一行一条 JSON-RPC
  let buf = ''
  process.stdin.on('data', (chunk) => {
    buf += chunk.toString('utf8')
    let idx
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (!line) continue
      let msg
      try { msg = JSON.parse(line) } catch { continue }
      const out = handle(msg)
      if (out) process.stdout.write(JSON.stringify(out) + '\n')
    }
  })
}
