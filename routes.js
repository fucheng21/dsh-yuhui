import { json, readBody, hashOf, insertMemory, openDb, DB_FILE } from './api-util.js'
import { handleWrite } from './api-write.js'
import { ownerName, assistantName } from './owner.js'
import { diagnoseQuery } from './index.js'

import { PAGE_HTML } from './page.js'


/** 独立页面：不依赖宿主槽位也能看记忆（兜底用）。 */
export function renderPage() {
  return PAGE_HTML
}

/**
 * 鱼洄的只读接口：/api/plugins/yuhui/*
 *
 * 全部 GET，全部只读，不写库。前端页面靠它拿数据。
 */

import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { statSync, writeFileSync, unlinkSync, readFileSync, readdirSync, mkdirSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { homedir } from 'node:os'

import { DatabaseSync } from 'node:sqlite'

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
// 插件自己的目录：以这个文件为锚，别猜
const SELF_DIR = dirname(fileURLToPath(import.meta.url))

const LAYERS = ['fact', 'situation', 'profile', 'self', 'event', 'diary']
const LAYER_LABEL = {
  fact: '事实',
  situation: '处境',
  profile: '画像',
  self: '自我',
  event: '事件',
  diary: '日记',
}

function open(writable = false) {
  return openDb(writable)
}


// 同义词/近义说法：零成本地补一点"换个说法也能搜到"
const SYNONYM_GROUPS = [
  ['手冷', '手凉', '冷', '冻'],
  ['钱不够', '手头紧', '没钱', '紧'],
  ['累', '乏', '困', '疲惫'],
  ['吃', '吃饭', '饭', '饿'],
  ['睡', '睡觉', '困了', '休息'],
  ['班', '上班', '打工', '干活'],
  ['记忆', '记性', '记得', '记忆库'],
  ['插件', '工具', '扩展'],
  ['腰', '腰疼', '腰酸', '腰痛', '背痛', '腰不好'],
  ['夜班', '通宵', '熬夜', '上夜班'],
  ['女朋友', '女友', '对象'],
  ['门店', '开店', '店', '店铺'],
  ['铁律', '原则', '底线', '规矩'],
  ['立绘', '形象', '照片', '图片'],
  ['用户', '你', '他', '她'],
  ['哭', '难受', '委屈', '伤心'],
  ['开心', '高兴', '乐', '笑'],
  ['怕', '害怕', '慌', '紧张'],
]

/** 把查询词扩成一组近义说法（含原词） */
function expandTerms(q) {
  const out = new Set([q])
  for (const group of SYNONYM_GROUPS) {
    if (group.some((w) => q.includes(w))) {
      for (const w of group) out.add(w)
    }
  }
  return [...out].slice(0, 6)
}


/** 共享入口的凭据：没有就生成一个存进 config.json */

/** 组装开场包（供 /x/brief 和 /x/chat 共用） */
function buildBrief(db) {
  const pick = (sql, ...a) => { try { return db.prepare(sql).all(...a) } catch { return [] } }
  // 成文的档案优先（改档案不用改代码）
  let fixed = ''
  try { fixed = readFileSync(join(HOME, 'yuhui', 'PROFILE.md'), 'utf8') } catch { fixed = '' }
  const rules = pick(`SELECT text FROM memory WHERE status='active' AND valid_to=0 AND archived_at=0
    AND (tags LIKE '%规矩%' OR tags LIKE '%用户教的%' OR text LIKE '%不许%' OR text LIKE '%必须%' OR text LIKE '%称呼%')
    ORDER BY weight DESC, created DESC LIMIT 8`)
  const profile = pick(`SELECT text FROM memory WHERE status='active' AND valid_to=0 AND archived_at=0
    AND layer='profile' ORDER BY weight DESC, created DESC LIMIT 8`)
  const facts = pick(`SELECT text FROM memory WHERE status='active' AND valid_to=0 AND archived_at=0
    AND layer='fact' ORDER BY weight DESC, created DESC LIMIT 10`)
  const days = pick(`SELECT date, lines FROM day ORDER BY date DESC LIMIT 3`)
  const clip = (s2, n) => String(s2 || '').replace(/\s+/g, ' ').slice(0, n)
  const lines = []
  if (fixed) {
    lines.push(fixed.trim())
    lines.push('')
    lines.push('---')
    lines.push('')
    lines.push('## 下面是库里的动态部分（会变）')
    lines.push('')
  } else {
    lines.push('# 这是「鱼洄」记忆库的开场包')
    lines.push('')
  }
  lines.push('## 该怎么用')
  lines.push('- 面前这个人，是把这个库养起来的人')
  lines.push('- 涉及「上次/之前/你说过」，先查记忆再答，不许凭印象')
  lines.push('- 一次只取 3~8 条；查不到就直说查不到，不要编')
  lines.push('- 下面条目里写「我」的，是库里原住客的口吻；当规矩照做，别当成你自己的过去')
  lines.push('')
  if (rules.length) { lines.push('## 规矩（最要紧）'); for (const r of rules) lines.push('- ' + clip(r.text, 120)); lines.push('') }
  if (profile.length) { lines.push('## 他的样子'); for (const r of profile) lines.push('- ' + clip(r.text, 140)); lines.push('') }
  if (facts.length) { lines.push('## 关键事实'); for (const r of facts) lines.push('- ' + clip(r.text, 120)); lines.push('') }
  if (days.length) {
    lines.push('## 最近几天')
    for (const d of days) { let ls = []; try { ls = JSON.parse(d.lines || '[]') } catch { ls = [] } lines.push('- ' + d.date + '：' + ls.join('；')) }
  }
  return lines.join('\n')
}

function xToken() {
  const dir = join(HOME, 'yuhui')
  const file = join(dir, 'config.json')
  let cfg = {}
  try { cfg = JSON.parse(readFileSync(file, 'utf8')) } catch { cfg = {} }
  if (!cfg.xToken) {
    cfg.xToken = randomBytes(12).toString('hex')
    try { mkdirSync(dir, { recursive: true }); writeFileSync(file, JSON.stringify(cfg, null, 2)) } catch { /* 写不进就算了 */ }
  }
  return cfg.xToken
}

function xAuthed(req, url) {
  const t = String(req.headers['x-yuhui-token'] || url.searchParams.get('token') || '')
  return t && t === xToken()
}


function pinnedName(db) {
  try {
    const r = db.prepare("SELECT display_name FROM person WHERE id='master'").get()
    if (r?.display_name) return String(r.display_name)
  } catch { /* 忽略 */ }
  return ownerName(db)
}

function firelightPath() {
  // 渔火页面在哪：config.firelightPath 优先，否则放 ~/.dsh/yuhui/firelight.html
  // 以前写死在 /root/Documents/...，换台电脑就找不到（手机和电脑都要能用）
  try {
    const cfg = JSON.parse(readFileSync(join(HOME, 'yuhui', 'config.json'), 'utf8'))
    if (cfg.firelightPath) return String(cfg.firelightPath)
  } catch { /* 没配就走默认 */ }
  return join(HOME, 'yuhui', 'firelight.html')
}

function summary(db) {
  const total = db.prepare('SELECT COUNT(*) c FROM memory').get().c
  const active = db.prepare("SELECT COUNT(*) c FROM memory WHERE status = 'active'").get().c
  const rows = db.prepare('SELECT layer, COUNT(*) c FROM memory WHERE status = \'active\' GROUP BY layer').all()
  const layers = LAYERS.map((layer) => ({
    layer,
    label: LAYER_LABEL[layer] || layer,
    count: (rows.find((r) => r.layer === layer) || {}).c || 0,
  }))
  const loops = db.prepare("SELECT COUNT(*) c FROM loop WHERE status = 'open'").get().c
  const days = db.prepare('SELECT COUNT(*) c FROM day').get().c
  const people = db.prepare('SELECT COUNT(*) c FROM person').get().c
  return { total, active, layers, loops, days, people, owner: ownerName(db), assistant: assistantName() }
}




const LAYERS_ALLOWED = new Set(['fact', 'situation', 'profile', 'self', 'event', 'diary'])




function ensureTurns(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS turns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      at INTEGER NOT NULL,
      session TEXT DEFAULT '',
      title TEXT DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_turns_at ON turns(at);
    CREATE INDEX IF NOT EXISTS idx_turns_session ON turns(session);
  `)
}

export function mountApi(ctx, log = () => {}) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/api/plugins/yuhui',
    handler: async (req, res) => {
      // 写操作：只接受 POST，且必须同源（页面自己发起的请求）
      if (req.method === 'POST') {
        try {
          const host = req.headers.host || ''
          const origin = req.headers.origin || ''
          if (origin && !origin.includes(host)) return json(res, 403, { error: 'cross-origin' })
          const url0 = new URL(req.url || '/', 'http://localhost')
          const p0 = url0.pathname.replace('/api/plugins/yuhui', '') || '/'
          await handleWrite(req, res, p0)
        } catch (error) {
          json(res, 400, { error: 'write-failed', message: String(error?.message || error) })
        }
        return
      }

      let db
      try {
        db = open()
      } catch (error) {
        // 空 HOME 首次打开时库还没建：叫 index 那边建一次再重试，别让页面一上来就 503
        try {
          const mod = await import('./index.js')
          await mod.ensureDb?.()
          db = open()
        } catch (error2) {
          json(res, 503, { error: 'memory-db-unavailable', message: String(error2?.message || error2) })
          return
        }
      }
      try {
        const url = new URL(req.url || '/', 'http://localhost')
        const path = url.pathname.replace('/api/plugins/yuhui', '') || '/'

        if (path.startsWith('/files/')) {
          const name = path.slice('/files/'.length).replace(/[^A-Za-z0-9._-]/g, '')
          try {
            const buf = readFileSync(join(HOME, 'yuhui', 'files', name))
            const ext = name.split('.').pop().toLowerCase()
            const type = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg'
            res.writeHead(200, { 'content-type': type, 'cache-control': 'max-age=86400' })
            res.end(buf)
          } catch {
            res.writeHead(404, { 'content-type': 'text/plain' })
            res.end('not found')
          }
          return
        }

        if (path === '/firelight') {
          // 直接吐生成好的渔火页面（同一源，靠 App 的 token 保护）
          const f = firelightPath()
          try {
            const buf = readFileSync(f)
            res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
            res.end(buf)
          } catch {
            res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
            res.end('<html><body style="background:#07080b;color:#e8e2da;font:15px sans-serif;padding:24px">渔火还没生成。等今晚 23:50 自动重画，或者先手动跑一次生成器。</body></html>')
          }
          return
        }

        if (path === '/page') {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
          res.end(renderPage())
          return
        }

        if (path === '/summary' || path === '/') {
          json(res, 200, summary(db))
          return
        }

        if (path === '/list') {
          const layer = url.searchParams.get('layer') || ''
          const q = (url.searchParams.get('q') || '').trim()
          const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 30)))
          const offset = Math.max(0, Number(url.searchParams.get('offset') || 0))
          const sortKey = url.searchParams.get('sort') || 'recent'
          const orderBy = sortKey === 'weight'
            ? 'weight DESC, created DESC'
            : sortKey === 'recalled'
              ? 'recall_count DESC, created DESC'
              : 'created DESC'
          const state = url.searchParams.get('state') || 'active'   // active | archived | pinned
          const where = ["status = 'active'", 'valid_to = 0']
          const args = []
          if (state === 'archived') where.push('archived_at > 0')
          else if (state === 'pinned') where.push("archived_at = 0 AND tags LIKE '%常驻%'")
          else where.push('archived_at = 0')
          if (LAYERS.includes(layer)) { where.push('layer = ?'); args.push(layer) }
          if (q) {
          const terms = expandTerms(q)
            where.push('(' + terms.map(() => '(text LIKE ? OR tags LIKE ?)').join(' OR ') + ')')
            for (const t of terms) args.push(`%${t}%`, `%${t}%`)
          }
          const total = db.prepare(`SELECT COUNT(*) c FROM memory WHERE ${where.join(' AND ')}`).get(...args).c
          const items = db.prepare(
            `SELECT id, layer, kind, text, tags, weight, emotion, channel, created, recall_count, archived_at
             FROM memory WHERE ${where.join(' AND ')}
             ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
          ).all(...args, limit, offset)
          json(res, 200, {
            items: items.map((r) => ({ ...r, layerLabel: LAYER_LABEL[r.layer] || r.layer })),
            count: items.length,
            total,
            offset,
            more: offset + items.length < total,
          })
          return
        }

        if (path === '/chat-now') {
          try {
            const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 10)))
            const rows = db.prepare('SELECT id, at, role, text FROM chat_now ORDER BY id DESC LIMIT ?').all(limit)
            json(res, 200, { items: rows, count: rows.length })
          } catch {
            json(res, 200, { items: [], count: 0 })
          }
          return
        }

        if (path === '/attachments') {
          const ot = (url.searchParams.get('owner_type') || '').trim()
          const oi = (url.searchParams.get('owner_id') || '').trim()
          try {
            const rows = ot && oi
              ? db.prepare('SELECT id, owner_type, owner_id, file, note, at FROM attachment WHERE owner_type=? AND owner_id=? ORDER BY id DESC').all(ot, oi)
              : db.prepare('SELECT id, owner_type, owner_id, file, note, at FROM attachment ORDER BY id DESC LIMIT 30').all()
            return json(res, 200, { items: rows, count: rows.length })
          } catch { return json(res, 200, { items: [], count: 0 }) }
        }

        if (path === '/impressions') {
          const person = (url.searchParams.get('person') || '').trim()
          try {
            const rows = person
              ? db.prepare("SELECT id, person_id, text, weight, created FROM impression WHERE status='active' AND person_id=? ORDER BY weight DESC, id DESC LIMIT 50").all(person)
              : db.prepare("SELECT id, person_id, text, weight, created FROM impression WHERE status='active' ORDER BY person_id, weight DESC, id DESC LIMIT 50").all()
            return json(res, 200, { items: rows, count: rows.length })
          } catch {
            return json(res, 200, { items: [], count: 0 })
          }
        }

        if (path === '/probe') {
          const q = (url.searchParams.get('q') || '').trim()
          if (!q) return json(res, 200, { query: '', items: [] })
          let items = []
          try {
            const terms = expandTerms(q).slice(0, 4)
            const where = terms.map(() => '(text LIKE ? OR tags LIKE ?)').join(' OR ')
            const args = []
            for (const t of terms) args.push(`%${t}%`, `%${t}%`)
            items = db.prepare(
              "SELECT id, layer, text, weight, created FROM memory WHERE status='active' AND (" + where + ") ORDER BY weight DESC, created DESC LIMIT 8",
            ).all(...args)
          } catch { items = [] }
          // 被一起想到的也算“用过”，给渔火的边加粗（GET 用的是只读连接，这里单开一个可写的）
          try {
            const { touchLinks } = await import('./dream.js')
            const wdb = open(true)
            touchLinks(wdb, items.slice(0, 3).map((x) => x.id))
            try { wdb.close() } catch { /* 忽略 */ }
          } catch { /* 忽略 */ }
          return json(res, 200, { query: q, items, injected: items.slice(0, 3) })
        }

        if (path === '/balance') {
          // 查 DeepSeek 账户余额（真实数据，不走估算）
          let out = { ok: false }
          try {
            const txt = readFileSync(join(homedir(), '.dsh', '.credentials.yaml'), 'utf8')
            const m = /DEEPSEEK_API_KEY\s*:\s*(\S+)/.exec(txt)
            const key = m ? m[1].replace(/^["']|["']$/g, '') : process.env.DEEPSEEK_API_KEY
            if (!key) throw new Error('没找到 key')
            const ctl = new AbortController()
            const timer = setTimeout(() => ctl.abort(), 5000)
            const r = await fetch('https://api.deepseek.com/user/balance', {
              headers: { Authorization: 'Bearer ' + key }, signal: ctl.signal,
            })
            clearTimeout(timer)
            const d = await r.json()
            const info = (d.balance_infos || [])[0] || {}
            out = { ok: true, available: !!d.is_available, currency: info.currency || 'CNY', balance: Number(info.total_balance || 0), toppedUp: Number(info.topped_up_balance || 0), granted: Number(info.granted_balance || 0) }
          } catch (e) { out = { ok: false, error: String(e?.message || e).slice(0, 80) } }
          return json(res, 200, out)
        }

        if (path === '/dreams') {
          const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit') || 7)))
          let items = []
          try { items = db.prepare('SELECT at, date, replayed, merged, pruned, decayed, note FROM dream_log ORDER BY at DESC LIMIT ?').all(limit) } catch { items = [] }
          return json(res, 200, { items, count: items.length })
        }

        if (path === '/dispatch') {
          const days = Math.min(90, Math.max(1, Number(url.searchParams.get('days') || 7)))
          const since = Date.now() - days * 86400000
          let items = []
          try { items = db.prepare('SELECT at, tool, model, reason, summary, ms, ok FROM dispatch WHERE at >= ? ORDER BY at DESC LIMIT 100').all(since) } catch { items = [] }
          return json(res, 200, { days, items, count: items.length })
        }

        if (path === '/usage') {
          const days = Math.min(90, Math.max(1, Number(url.searchParams.get('days') || 7)))
          const since = Date.now() - days * 86400000
          let cfg = {}
          try { cfg = JSON.parse(readFileSync(join(homedir(), '.dsh', 'yuhui', 'config.json'), 'utf8')) } catch { /* 没配过 */ }
          const priceIn = Number(cfg.priceIn || 3)
          const priceOut = Number(cfg.priceOut || 6)
          let rows = []
          try {
            rows = db.prepare('SELECT feature, model, in_tok, out_tok, ok, ms, at FROM usage WHERE at >= ?').all(since)
          } catch { rows = [] }
          const cost = (r) => (Number(r.in_tok) * priceIn + Number(r.out_tok) * priceOut) / 1e6
          const byFeature = {}
          for (const r of rows) {
            const k = r.feature || '其他'
            const b = byFeature[k] || (byFeature[k] = { feature: k, count: 0, fail: 0, in_tok: 0, out_tok: 0, ms: 0, cost: 0 })
            b.count++
            if (!r.ok) b.fail++
            b.in_tok += Number(r.in_tok) || 0
            b.out_tok += Number(r.out_tok) || 0
            b.ms += Number(r.ms) || 0
            b.cost += cost(r)
          }
          const total = {
            count: rows.length,
            fail: rows.filter((r) => !r.ok).length,
            in_tok: rows.reduce((a, r) => a + (Number(r.in_tok) || 0), 0),
            out_tok: rows.reduce((a, r) => a + (Number(r.out_tok) || 0), 0),
            cost: rows.reduce((a, r) => a + cost(r), 0),
          }
          return json(res, 200, {
            days, priceIn, priceOut, total,
            items: Object.values(byFeature).sort((a, b) => b.cost - a.cost),
          })
        }

        if (path === '/config') {
          const cfgFile = join(homedir(), '.dsh', 'yuhui', 'config.json')
          let cfg = {}
          try { cfg = JSON.parse(readFileSync(cfgFile, 'utf8')) } catch { /* 没配过 */ }
          const flags = {
            injectOn: (() => { try { statSync(join(homedir(), '.dsh', 'yuhui', 'inject.off')); return false } catch { return true } })(),
            hookOn: (() => { try { statSync(join(homedir(), '.dsh', 'yuhui', 'hook.on')); return true } catch { return false } })(),
            backupKeep: Number(cfg.backupKeep || 5),
            firelightAuto: cfg.firelightAuto !== false,
          }
          return json(res, 200, flags)
        }

        if (path === '/log') {
          // 给人看的日志：体检 / 注入 / 备份 / 采集，各一句话
          const out = { lines: [] }
          try {
            const total = db.prepare("SELECT COUNT(*) c FROM memory WHERE status='active'").get().c
            const dup = db.prepare("SELECT COUNT(*) c FROM (SELECT text FROM memory WHERE status='active' GROUP BY text HAVING COUNT(*)>1)").get().c
            const stale = db.prepare("SELECT COUNT(*) c FROM memory WHERE status='active' AND last_recalled > 0 AND last_recalled < ?").get(Date.now() - 60 * 86400000).c
            out.lines.push("记忆 " + total + " 条现行；重复 " + (dup === 0 ? "无" : dup + " 组") + "；六十天没被想起的 " + (stale === 0 ? "没有" : stale + " 条"))
          } catch (e) { out.lines.push("记忆检查失败：" + String(e.message || e)) }
          try {
            const inj = db.prepare('SELECT at, kind, query FROM inject_log ORDER BY id DESC LIMIT 5').all()
            if (!inj.length) out.lines.push("自动注入：还没有记录")
            else {
              const kinds = { hit: "命中", fallback: "兜底", empty: "没命中（不注入）" }
              out.lines.push("自动注入最近 " + inj.length + " 次：" + inj.map((r) => (kinds[r.kind] || r.kind || "?")).join("、"))
            }
          } catch { out.lines.push("自动注入：还没有记录") }
          try {
            const dir = join(HOME, 'yuhui', 'backups')
            const files = readdirSync(dir).filter((f) => f.endsWith('.db'))
              .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t)
            out.lines.push(files.length ? "备份 " + files.length + " 份，最近一份 " + new Date(files[0].t).toLocaleString("zh-CN", { hour12: false, timeZone: "Asia/Shanghai" }) : "备份：还没有")
          } catch { out.lines.push("备份：读不到目录") }
          try {
            const last = db.prepare("SELECT at FROM turns ORDER BY at DESC LIMIT 1").get()
            out.lines.push(last ? "最近一条原文 " + new Date(Number(last.at)).toLocaleString("zh-CN", { hour12: false, timeZone: "Asia/Shanghai" }) : "原文：还没有")
          } catch { out.lines.push("原文：读不到") }
          const hookOn = (() => { try { statSync(join(HOME, 'yuhui', 'hook.on')); return true } catch { return false } })()
          out.lines.push("当场记：" + (hookOn ? "开着" : "关着（现在靠每分钟补记）"))
          return json(res, 200, out)
        }

        if (path === '/version') {
          let version = '?'
          let changelog = []
          try {
            const raw = readFileSync(join(SELF_DIR, 'package.json'), 'utf8')
            version = JSON.parse(raw).version
          } catch { /* 读不到就用问号 */ }
          try {
            const md = readFileSync(join(SELF_DIR, 'CHANGELOG.md'), 'utf8')
            changelog = md.split('\n').slice(0, 40)
          } catch { /* 同上 */ }
          return json(res, 200, { version, changelog })
        }

        // ---- 共享入口：给别的 AI 用（本机 + token）----
        if (path === '/x/graph') {
          // 给「渔火」用的图数据：节点是记忆，边按标签 / 同一天 / 同一个人连
          if (!xAuthed(req, url)) return json(res, 401, { error: 'bad-token' })
          const limit = Math.min(600, Math.max(20, Number(url.searchParams.get('limit') || 300)))
          let rows = []
          try {
            rows = db.prepare(`SELECT id, layer, tags, person_id, created, weight, substr(text,1,120) AS text
              FROM memory WHERE status='active' AND valid_to=0 AND archived_at=0
              ORDER BY weight DESC, created DESC LIMIT ?`).all(limit)
          } catch { rows = [] }
          const nodes = rows.map((r) => ({
            id: 'm' + r.id,
            layer: r.layer,
            tags: String(r.tags || '').split(',').filter(Boolean),
            person: r.person_id || '',
            created: r.created,
            weight: r.weight,
            label: String(r.text || '').replace(/\s+/g, ' ').slice(0, 40),
          }))
          const edges = []
          const seen = new Set()
          const addEdge = (a, b, type) => {
            if (a === b) return
            const key = type + ':' + [a, b].sort().join('-')
            if (seen.has(key)) return
            seen.add(key)
            edges.push({ a, b, type })
          }
          // 1) 同标签连（每个标签最多连 10 条，免得一团乱麻）
          const byTag = {}
          for (const n of nodes) for (const t of n.tags) (byTag[t] || (byTag[t] = [])).push(n.id)
          for (const [, ids] of Object.entries(byTag)) {
            const use = ids.slice(0, 10)
            for (let i = 1; i < use.length; i++) addEdge(use[0], use[i], 'tag')
          }
          // 2) 同一天相邻两条连（时间带）
          const byDay = {}
          for (const n of nodes) {
            const d = new Date(Number(n.created) + 8 * 3600 * 1000).toISOString().slice(0, 10)
            ;(byDay[d] || (byDay[d] = [])).push(n)
          }
          for (const [, list] of Object.entries(byDay)) {
            list.sort((a, b) => a.created - b.created)
            for (let i = 1; i < list.length; i++) addEdge(list[i - 1].id, list[i].id, 'day')
          }
          // 3) 同一个人连
          const byPerson = {}
          for (const n of nodes) if (n.person) (byPerson[n.person] || (byPerson[n.person] = [])).push(n.id)
          for (const [, ids] of Object.entries(byPerson)) {
            const use = ids.slice(0, 12)
            for (let i = 1; i < use.length; i++) addEdge(use[0], use[i], 'person')
          }
          return json(res, 200, { nodes, edges, nodeCount: nodes.length, edgeCount: edges.length })
        }

        if (path === '/x/health') {
          return json(res, 200, { ok: true, service: 'yuhui', ts: Date.now() })
        }

        if (path === '/x/brief') {
          if (!xAuthed(req, url)) return json(res, 401, { error: 'bad-token' })
          res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
          res.end(buildBrief(db))
          return
        }

        if (path === '/x/index') {
          if (!xAuthed(req, url)) return json(res, 401, { error: 'bad-token' })
          const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') || 200)))
          const rows = db.prepare(`SELECT id, layer, tags, substr(text,1,60) AS summary, created FROM memory WHERE status='active' AND valid_to=0 AND archived_at=0 ORDER BY created DESC LIMIT ?`).all(limit)
          const lines = rows.map((r) => `${new Date(Number(r.created) + 8 * 3600 * 1000).toISOString().slice(0, 10)} | ${r.layer} | ${r.summary.replace(/\s+/g, ' ')} | #${r.id}`)
          res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
          res.end('# 鱼洄目录\n' + lines.join('\n') + '\n')
          return
        }

        if (path === '/x/recall') {
          if (!xAuthed(req, url)) return json(res, 401, { error: 'bad-token' })
          const q = (url.searchParams.get('q') || '').trim()
          const limit = Math.min(20, Math.max(1, Number(url.searchParams.get('limit') || 3)))
          if (!q) return json(res, 200, { items: [] })
          const terms = expandTerms(q).slice(0, 4)
          const where = terms.map(() => '(text LIKE ? OR tags LIKE ?)').join(' OR ')
          const args = []
          for (const t of terms) args.push(`%${t}%`, `%${t}%`)
          const items = db.prepare(`SELECT id, layer, text, tags, weight, created FROM memory WHERE status='active' AND valid_to=0 AND archived_at=0 AND (${where}) ORDER BY weight DESC, created DESC LIMIT ?`).all(...args, limit)
          return json(res, 200, {
            query: q, count: items.length,
            items: items.map((r) => ({ id: r.id, layer: r.layer, tags: r.tags, text: String(r.text).slice(0, 600), created: r.created })),
          })
        }

        if (path === '/stats') {
          const size = (() => {
            try { return statSync(DB_FILE).size } catch { return 0 }
          })()
          const byStatus = db.prepare('SELECT status, COUNT(*) c FROM memory GROUP BY status').all()
          const last = db.prepare('SELECT id, layer, created FROM memory ORDER BY id DESC LIMIT 1').get()
          const recalled = db.prepare('SELECT COALESCE(SUM(recall_count),0) s FROM memory').get()
          json(res, 200, {
            dbFile: DB_FILE,
            dbBytes: size,
            byStatus,
            last,
            recallTotal: recalled?.s ?? 0,
            hookOn: (() => { try { statSync(join(homedir(), '.dsh', 'yuhui', 'hook.on')); return true } catch { return false } })(),
          })
          return
        }

        if (path === '/loops') {
          const items = db.prepare("SELECT id, who, what, due, created FROM loop WHERE status = 'open' ORDER BY created DESC").all()
          json(res, 200, { items })
          return
        }

        if (path === '/day') {
          const d0 = (url.searchParams.get('date') || '').trim()
          if (!/^\d{4}-\d{2}-\d{2}$/.test(d0)) return json(res, 400, { error: 'bad-date' })
          const row = db.prepare('SELECT date, lines FROM day WHERE date = ?').get(d0)
          return json(res, 200, { date: d0, lines: row ? JSON.parse(row.lines || '[]') : [] })
        }

        if (path === '/days') {
          const n = Math.min(60, Math.max(1, Number(url.searchParams.get('days') || 14)))
          const rows = db.prepare('SELECT date, lines FROM day ORDER BY date DESC LIMIT ?').all(n)
          json(res, 200, {
            items: rows.map((r) => ({ date: r.date, lines: JSON.parse(r.lines || '[]') })),
          })
          return
        }

        if (path === '/state/history') {
          // 「此刻的我」逐日变化：看得到自己在怎么变
          try {
            const rows = db.prepare('SELECT date, lines, at FROM state ORDER BY at DESC LIMIT 14').all()
            return json(res, 200, {
              items: rows.map((r) => {
                let lines = []
                try { lines = JSON.parse(r.lines || '[]') } catch { lines = [] }
                return { date: r.date, at: r.at, lines }
              }),
            })
          } catch { return json(res, 200, { items: [] }) }
        }

        if (path === '/handoff') {
          // 给「另一个 AI」看的交接卡：复制走就能接着说
          const n = Math.min(60, Math.max(5, Number(url.searchParams.get('turns') || 20)))
          const rows = db.prepare('SELECT role, text, at FROM turns ORDER BY at DESC LIMIT ?').all(n).reverse()
          const own = pinnedName(db)
          const lines = rows.map((t) => (t.role === 'user' ? own + '：' : '我：') + String(t.text).replace(/\s+/g, ' ').slice(0, 160))
          const head = `# 交接卡（${new Date().toLocaleString('zh-CN', { hour12: false })}）\n\n` +
            `怎么称呼对方：${own}\n我是：${assistantName()}\n\n## 最近 ${rows.length} 轮\n`
          return json(res, 200, { text: head + lines.join('\n'), turns: rows.length, name: own })
        }

        if (path === '/export') {
          const mem = db.prepare('SELECT * FROM memory ORDER BY id').all()
          const loops = db.prepare('SELECT * FROM loop ORDER BY id').all()
          const days = db.prepare('SELECT * FROM day ORDER BY date').all()
          const people = db.prepare('SELECT * FROM person').all()
          const body = JSON.stringify({ exportedAt: new Date().toISOString(), memory: mem, loop: loops, day: days, person: people }, null, 2)
          res.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'content-disposition': 'attachment; filename="yuhui-export.json"',
            'cache-control': 'no-store',
          })
          res.end(body)
          return
        }

        if (path === '/turns/search') {
          ensureTurns(db)
          const q = (url.searchParams.get('q') || '').trim()
          const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 30)))
          if (!q) return json(res, 200, { items: [], total: 0 })
          // 三个字以上走全文索引（trigram）；更短的词用不上，回退模糊匹配
          if (q.length >= 3) {
            try {
              const hit = db.prepare(`SELECT t.id, t.role, t.text, t.at, t.session, t.title, t.at_source
                FROM turns_fts JOIN turns t ON t.id = turns_fts.rowid
                WHERE turns_fts MATCH ? ORDER BY t.at DESC LIMIT ?`).all(`"${q.replace(/"/g, '""')}"`, limit)
              if (hit.length) return json(res, 200, { items: hit.map((r) => ({ ...r, hit: 'title' })), total: hit.length, via: 'fts' })
            } catch { /* 索引不可用就走老路 */ }
          }
          const terms = expandTerms(q)
          const rankCase = terms.map(() => 'WHEN title LIKE ? THEN 2').join(' ')
          const likeCond = terms.map(() => 'title LIKE ? OR text LIKE ?').join(' OR ')
          const rankArgs = terms.map((t) => `%${t}%`)
          const likeArgs = terms.flatMap((t) => [`%${t}%`, `%${t}%`])
          const items = db.prepare(`
            SELECT id, role, text, at, session, title, at_source,
                   CASE ${rankCase} ELSE 1 END AS rank
            FROM turns
            WHERE ${likeCond}
            ORDER BY rank DESC, at DESC
            LIMIT ?
          `).all(...rankArgs, ...likeArgs, limit)
          json(res, 200, {
            items: items.map((r) => ({ ...r, hit: r.rank === 2 ? 'title' : 'text' })),
            total: items.length,
          })
          return
        }

        if (path === '/sessions') {
          ensureTurns(db)
          const items = db.prepare("SELECT session, COUNT(*) c, MIN(at) first, MAX(at) last FROM turns WHERE session != '' GROUP BY session ORDER BY last DESC LIMIT 30").all()
          json(res, 200, { items })
          return
        }

        if (path === '/turns') {
          ensureTurns(db)
          const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 30)))
          const offset = Math.max(0, Number(url.searchParams.get('offset') || 0))
          const q = (url.searchParams.get('q') || '').trim()
          const where = []
          const args = []
          if (q) { where.push('(text LIKE ? OR title LIKE ?)'); args.push(`%${q}%`, `%${q}%`) }
          const sess = (url.searchParams.get('session') || '').trim()
          if (sess) { where.push('session = ?'); args.push(sess) }
          // 按日期筛（按北京时间算整天）
          const fromD = (url.searchParams.get('from') || '').trim()
          const toD = (url.searchParams.get('to') || '').trim()
          if (/^\d{4}-\d{2}-\d{2}$/.test(fromD)) { where.push('at >= ?'); args.push(Date.parse(fromD + 'T00:00:00+08:00')) }
          if (/^\d{4}-\d{2}-\d{2}$/.test(toD)) { where.push('at <= ?'); args.push(Date.parse(toD + 'T23:59:59+08:00')) }
          const roleF = (url.searchParams.get('role') || '').trim()
          if (roleF === 'user' || roleF === 'assistant') { where.push('role = ?'); args.push(roleF) }
          const clause = where.length ? 'WHERE ' + where.join(' AND ') : ''
          const total = db.prepare(`SELECT COUNT(*) c FROM turns ${clause}`).get(...args).c
          const items = db.prepare(`SELECT id, role, text, at, session, title, at_source FROM turns ${clause} ORDER BY at DESC LIMIT ? OFFSET ?`)
            .all(...args, limit, offset)
          json(res, 200, { items, total, offset, more: offset + items.length < total })
          return
        }

        if (path === '/affect') {
          try {
            db.exec("CREATE TABLE IF NOT EXISTS affect (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, valence REAL DEFAULT 0, arousal REAL DEFAULT 0, tension REAL DEFAULT 0, note TEXT DEFAULT '')")
          } catch { /* 表已存在 */ }
          const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 40)))
          const items = db.prepare('SELECT id, at, valence, arousal, tension, emotion, impulse, note FROM affect ORDER BY at DESC LIMIT ?').all(limit)
          const avg = items.length ? {
            valence: Number((items.reduce((a, b) => a + Number(b.valence || 0), 0) / items.length).toFixed(2)),
            arousal: Number((items.reduce((a, b) => a + Number(b.arousal || 0), 0) / items.length).toFixed(2)),
            tension: Number((items.reduce((a, b) => a + Number(b.tension || 0), 0) / items.length).toFixed(2)),
          } : { valence: 0, arousal: 0, tension: 0 }
          json(res, 200, { items, avg, count: items.length })
          return
        }

        if (path === '/diag/last') {
          try {
            const row = db.prepare('SELECT at, body FROM diag ORDER BY id DESC LIMIT 1').get()
            if (!row) return json(res, 200, { empty: true })
            return json(res, 200, { at: row.at, body: JSON.parse(row.body) })
          } catch {
            return json(res, 200, { empty: true })
          }
        }

        if (path === '/item') {
          // 单条：给渔火点进来用，不受分页限制
          const id = Number(url.searchParams.get('id') || 0)
          if (!id) return json(res, 400, { error: 'id-required' })
          const it = db.prepare("SELECT id, layer, text, tags, weight, emotion, created, recall_count, status FROM memory WHERE id=?").get(id)
          if (!it) return json(res, 404, { error: 'no-such-memory', id })
          return json(res, 200, { ...it, created: Number(it.created) })
        }

        if (path === '/diag/near') {
          // 「差一点想起」：把一句空注入拿去和全库做字的比对，看它最近的是哪几条
          const q = String(url.searchParams.get('q') || '').slice(0, 120)
          return json(res, 200, diagnoseQuery(q, 8))
        }

        if (path === '/diag/report') {
          // 体检：注入命中率、冷记忆、增长、疑似重复（都是只读统计）
          const now = Date.now()
          const weekAgo = now - 7 * 864e5
          const inj = db.prepare("SELECT kind, COUNT(*) c FROM inject_log WHERE at > ? GROUP BY kind").all(weekAgo)
          const hit = Number(inj.find((x) => x.kind === 'hit')?.c || 0)
          const empty = Number(inj.find((x) => x.kind === 'empty')?.c || 0)
          const pinnedOnly = Number(inj.find((x) => x.kind === 'pinned')?.c || 0)   // 只靠常驻兜住的，不算检索命中
          const seen = new Set()
          const empties = []
          for (const x of db.prepare("SELECT at, query FROM inject_log WHERE kind='empty' AND at > ? ORDER BY at DESC LIMIT 200").all(weekAgo)) {
            const q = String(x.query || '').trim().slice(0, 60)
            if (!q || seen.has(q)) continue   // 同一句话聊三遍只算一条
            seen.add(q)
            empties.push({ at: Number(x.at), query: q })
            if (empties.length >= 12) break
          }

          // 冷记忆：现行、从未被一起想到过、且满 10 天
          const cold = db.prepare(`SELECT m.id, m.layer, m.text, m.created FROM memory m
            WHERE m.status='active' AND m.created < ?
              AND m.id NOT IN (SELECT a FROM link UNION SELECT b FROM link)
            ORDER BY m.created ASC`).all(now - 10 * 864e5)
          const coldByLayer = {}
          for (const r of cold) coldByLayer[r.layer] = (coldByLayer[r.layer] || 0) + 1

          // 近 14 天每天新增
          const growth = db.prepare(`SELECT date((created/1000)+28800,'unixepoch') d, COUNT(*) c FROM memory
            WHERE created > ? GROUP BY d ORDER BY d`).all(now - 14 * 864e5)

          // 疑似重复：同层、前 12 字相同
          const dup = db.prepare(`SELECT layer, substr(text,1,12) head, COUNT(*) c, GROUP_CONCAT(id) ids FROM memory
            WHERE status='active' GROUP BY layer, head HAVING c > 1 ORDER BY c DESC LIMIT 10`).all()

          // 备份与渔火：两个“有没有在干活”的窗户
          let backup = { count: 0, lastAt: null, lastSize: 0 }
          try {
            const bdir = join(HOME, 'yuhui', 'backups')
            const files = readdirSync(bdir).filter((f) => f.endsWith('.db'))
              .map((f) => ({ f, st: statSync(join(bdir, f)) }))
              .sort((a, b) => b.st.mtimeMs - a.st.mtimeMs)
            const lastAt = files.length ? files[0].st.mtimeMs : null
            backup = {
              count: files.length,
              lastAt,
              lastSize: files.length ? files[0].st.size : 0,
              lastName: files.length ? files[0].f : '',
              // 超过 12 小时没备 = 不正常（进程没跑或备份失败），页面要标红
              stale: lastAt ? (Date.now() - lastAt > 12 * 3600 * 1000) : true,
              hoursAgo: lastAt ? Number(((Date.now() - lastAt) / 3600000).toFixed(1)) : null,
            }
          } catch { /* 读不到就空着 */ }

          // 今天注入了几次、各种结果分布（好看出"省了多少"）
          let injectStats = null
          try {
            const dayStart = (() => {
              const d = new Date(Date.now() + 8 * 3600e3)
              d.setUTCHours(0, 0, 0, 0)
              return d.getTime() - 8 * 3600e3
            })()
            const rows = db.prepare('SELECT kind, COUNT(*) c FROM inject_log WHERE at >= ? GROUP BY kind').all(dayStart)
            const by = {}
            for (const r of rows) by[r.kind] = r.c
            const total = rows.reduce((a, r) => a + r.c, 0)
            injectStats = { today: total, by, dup: by.dup || 0 }
          } catch { /* 没日志就算了 */ }

          // 词表候选：模型每周抽一次，放在体检页最下面给人看
          let vocab = null
          try {
            const v = JSON.parse(readFileSync(join(HOME, 'yuhui', 'vocab', 'latest.json'), 'utf8'))
            vocab = { at: v.at, days: v.days, words: v.words }
          } catch { /* 还没跑过就算了 */ }

          let firelight = { at: null, nodes: null }
          try {
            const f = firelightPath()
            firelight.at = statSync(f).mtimeMs
            const html = readFileSync(f, 'utf8')
            const m = html.match(/"nodes":\[/)
            if (m) firelight.nodes = (html.match(/\{"id":"m\d+"/g) || []).length
          } catch { /* 没生成过 */ }

          const pinnedList = db.prepare("SELECT id, layer, text, created FROM memory WHERE status='active' AND archived_at=0 AND tags LIKE '%常驻%' ORDER BY weight DESC, id DESC").all()
            .map((r) => ({ id: r.id, layer: r.layer, created: Number(r.created || 0), text: String(r.text).replace(/\s+/g, ' ').slice(0, 60) }))

          return json(res, 200, {
            at: now,
            pinned: pinnedList,
            backup,
            firelight,
            vocab,
            injectStats,
            inject: { hit, empty, pinnedOnly, total: hit + empty + pinnedOnly, rate: hit + empty ? Number((hit / (hit + empty)).toFixed(3)) : null, empties },
            cold: { count: cold.length, byLayer: coldByLayer, samples: cold.slice(0, 10).map((r) => ({ id: r.id, layer: r.layer, text: String(r.text).slice(0, 50), created: Number(r.created) })) },
            growth, dup,
          })
        }

        if (path === '/health') {
          const all = db.prepare("SELECT id, layer, text, created, recall_count, weight FROM memory WHERE status='active'").all()
          const grams = (t) => { const set = new Set(); for (let i = 0; i + 2 < t.length; i++) set.add(t.slice(i, i + 3)); return set }
          const dup = []
          for (let i = 0; i < all.length; i++) {
            for (let j = i + 1; j < all.length; j++) {
              if (all[i].layer !== all[j].layer) continue   // 跨层比对没意义，只会制造假重复
              const A = grams(all[i].text), B = grams(all[j].text)
              if (!A.size || !B.size) continue
              let hit = 0
              for (const g of A) if (B.has(g)) hit++
              const sim = hit / Math.max(A.size, B.size)
              if (sim > 0.85) dup.push({ a: all[i].id, b: all[j].id, sim: Number(sim.toFixed(2)), text: all[i].text.slice(0, 40) })
            }
          }
          const nowMs = Date.now()
          const stale = all.filter((r) => (nowMs - r.created) / 86400000 > 60 && (r.recall_count || 0) === 0).slice(0, 20)
          json(res, 200, {
            total: all.length,
            duplicates: dup.sort((x, y) => y.sim - x.sim).slice(0, 30),
            staleCount: stale.length,
            stale: stale.map((r) => ({ id: r.id, days: Math.round((nowMs - r.created) / 86400000), text: r.text.slice(0, 40) })),
          })
          return
        }

        if (path === '/person') {
          const items = db.prepare('SELECT id, display_name, first_seen, last_seen FROM person').all()
          json(res, 200, { items })
          return
        }

        json(res, 404, { error: 'not-found', path })
      } catch (error) {
        log('error', '[yuhui] api 失败：' + String(error?.message || error))
        json(res, 500, { error: 'internal', message: String(error?.message || error) })
      } finally {
        try { db?.close() } catch { /* 忽略 */ }
      }
    },
  }), 'yuhui: api')
}
