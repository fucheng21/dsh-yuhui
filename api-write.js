/** 鱼洄 · 写接口（POST /api/plugins/yuhui/*） */

import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { writeFileSync, unlinkSync, readFileSync, mkdirSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { json, readBody, hashOf, insertMemory, openDb } from './api-util.js'

const LAYERS_ALLOWED = new Set(['fact', 'situation', 'profile', 'self', 'event', 'diary'])

export async function handleWrite(req, res, path) {
  const body = await readBody(req)
  const db = openDb(true)
  try {
    if (path === '/add') {
      const text = String(body.text || '').trim()
      const layer = String(body.layer || 'fact')
      if (!text) return json(res, 400, { error: 'text-required' })
      if (!LAYERS_ALLOWED.has(layer)) return json(res, 400, { error: 'bad-layer' })
      const id = insertMemory(db, {
        layer, text,
        tags: String(body.tags || ''),
        weight: Number(body.weight ?? 3),
        emotion: Number(body.emotion ?? 0),
        person: String(body.person || 'master'),
      })
      return json(res, 200, { ok: true, id })
    }

    if (path === '/supersede') {
      const id = Number(body.id)
      const text = String(body.text || '').trim()
      const old = db.prepare('SELECT * FROM memory WHERE id = ?').get(id)
      if (!old) return json(res, 404, { error: 'not-found' })
      if (!text) return json(res, 400, { error: 'text-required' })
      const newId = insertMemory(db, {
        layer: old.layer, text,
        tags: old.tags || '', weight: old.weight, emotion: old.emotion,
        person: old.person_id || 'master', source: 'ui-supersede',
      })
      db.prepare("UPDATE memory SET status='superseded', valid_to=?, superseded_by=? WHERE id=?").run(Date.now(), newId, id)
      return json(res, 200, { ok: true, id: newId, replaced: id })
    }

    if (path === '/delete') {
      const id = Number(body.id)
      const row = db.prepare('SELECT text FROM memory WHERE id = ?').get(id)
      if (!row) return json(res, 404, { error: 'not-found' })
      db.prepare('DELETE FROM memory WHERE id = ?').run(id)
      try { db.prepare("INSERT INTO memory_fts (memory_fts, rowid, text, tags) VALUES ('delete', ?, ?, '')").run(id, row.text) } catch { /* 索引清理失败不影响主表 */ }
      return json(res, 200, { ok: true, id })
    }

    if (path === '/turn/add') {
      ensureTurns(db)
      const role = String(body.role || '')
      const text = String(body.text || '').trim()
      if (role !== 'user' && role !== 'assistant') return json(res, 400, { error: 'bad-role' })
      if (!text) return json(res, 400, { error: 'text-required' })
      const info = db.prepare('INSERT INTO turns (role, text, at, session, title) VALUES (?,?,?,?,?)')
        .run(role, text, Number(body.at) || Date.now(), String(body.session || ''), String(body.title || ''))
      return json(res, 200, { ok: true, id: Number(info.lastInsertRowid) })
    }

    if (path === '/config') {
      const dir = join(homedir(), '.dsh', 'yuhui')
      try { mkdirSync(dir, { recursive: true }) } catch { /* 已有 */ }
      if (typeof body.injectOn === 'boolean') {
        const f = join(dir, 'inject.off')
        if (body.injectOn) { try { unlinkSync(f) } catch { /* 本来就没有 */ } }
        else writeFileSync(f, new Date().toISOString())
      }
      if (typeof body.firelightAuto === 'boolean') {
        const cfgFile = join(dir, 'config.json')
        let cfg = {}
        try { cfg = JSON.parse(readFileSync(cfgFile, 'utf8')) } catch { /* 忽略 */ }
        cfg.firelightAuto = body.firelightAuto
        writeFileSync(cfgFile, JSON.stringify(cfg, null, 2))
      }
      if (typeof body.priceIn === 'number' || typeof body.priceOut === 'number') {
        const cfgFile = join(dir, 'config.json')
        let cfg = {}
        try { cfg = JSON.parse(readFileSync(cfgFile, 'utf8')) } catch { /* 忽略 */ }
        if (typeof body.priceIn === 'number') cfg.priceIn = Math.max(0, body.priceIn)
        if (typeof body.priceOut === 'number') cfg.priceOut = Math.max(0, body.priceOut)
        writeFileSync(cfgFile, JSON.stringify(cfg, null, 2))
      }
      if (typeof body.backupKeep === 'number') {
        const cfgFile = join(dir, 'config.json')
        let cfg = {}
        try { cfg = JSON.parse(readFileSync(cfgFile, 'utf8')) } catch { /* 忽略 */ }
        cfg.backupKeep = Math.max(2, Math.min(20, Math.round(body.backupKeep)))
        writeFileSync(cfgFile, JSON.stringify(cfg, null, 2))
      }
      return json(res, 200, { ok: true })
    }

    if (path === '/hook') {
      // 当场记开关：开=建 hook.on 文件，关=删掉。立刻生效，不用重启
      const on = body.on === true
      const flag = join(homedir(), '.dsh', 'yuhui', 'hook.on')
      try {
        if (on) writeFileSync(flag, new Date().toISOString())
        else { try { unlinkSync(flag) } catch { /* 本来就没有 */ } }
        return json(res, 200, { ok: true, on })
      } catch (e) {
        return json(res, 500, { error: String(e?.message || e) })
      }
    }

    if (path === '/impression/add') {
      const text = String(body.text || '').trim()
      if (!text) return json(res, 400, { error: 'empty-text' })
      const info = db.prepare('INSERT INTO impression (person_id, text, weight, created) VALUES (?,?,?,?)')
        .run(String(body.person || 'master'), text, Number(body.weight ?? 3), Date.now())
      return json(res, 200, { ok: true, id: Number(info.lastInsertRowid) })
    }

    if (path === '/impression/revise') {
      const id = Number(body.id)
      const text = String(body.text || '').trim()
      if (!id || !text) return json(res, 400, { error: 'id-and-text-required' })
      const cur = db.prepare('SELECT person_id, weight FROM impression WHERE id=?').get(id)
      if (!cur) return json(res, 404, { error: 'not-found' })
      const info = db.prepare('INSERT INTO impression (person_id, text, weight, created) VALUES (?,?,?,?)')
        .run(cur.person_id, text, Number(cur.weight || 3), Date.now())
      const newId = Number(info.lastInsertRowid)
      db.prepare("UPDATE impression SET status='superseded', superseded_by=?, updated=? WHERE id=?").run(newId, Date.now(), id)
      return json(res, 200, { ok: true, id: newId })
    }

    if (path === '/x/chat') {
      const url = new URL(req.url || '/', 'http://localhost')
      if (!xAuthed(req, url)) return json(res, 401, { error: 'bad-token' })
      const text = String(body.text || (body.messages || []).map((m) => m.content).join('\n') || '').trim()
      if (!text) return json(res, 400, { error: 'empty' })
      // 先把开场包拼进系统提示——这就是“一接入就认识”
      const system = buildBrief(db)
      let reply = ''
      let usage = null
      let err = ''
      try {
        const txt = readFileSync(join(homedir(), '.dsh', '.credentials.yaml'), 'utf8')
        const m = /DEEPSEEK_API_KEY\s*:\s*(\S+)/.exec(txt)
        const key = m ? m[1].replace(/^["']|["']$/g, '') : process.env.DEEPSEEK_API_KEY
        if (!key) throw new Error('没有 key')
        const ctl = new AbortController()
        const timer = setTimeout(() => ctl.abort(), 60000)
        const r = await fetch('https://api.deepseek.com/chat/completions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: String(body.model || 'deepseek-chat'),
            messages: [{ role: 'system', content: system }, { role: 'user', content: text }],
            max_tokens: Math.min(2000, Number(body.maxTokens || 800)),
          }),
          signal: ctl.signal,
        })
        clearTimeout(timer)
        const t2 = await r.text()
        if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + t2.slice(0, 120))
        const data = JSON.parse(t2)
        reply = data?.choices?.[0]?.message?.content || ''
        usage = data?.usage || null
      } catch (e) { err = String(e?.message || e).slice(0, 160) }
      try {
        db.prepare('INSERT INTO usage (at, feature, model, in_tok, out_tok, ok, ms, note) VALUES (?,?,?,?,?,?,?,?)')
          .run(Date.now(), '共享对话', String(body.model || 'deepseek-chat'), usage?.prompt_tokens || 0, usage?.completion_tokens || 0, err ? 0 : 1, 0, err ? err : '带开场包')
      } catch { /* 记账失败无所谓 */ }
      if (err) return json(res, 200, { ok: false, error: err })
      return json(res, 200, { ok: true, reply, usage, briefChars: system.length })
    }

    if (path === '/x/remember') {
      const url = new URL(req.url || '/', 'http://localhost')
      if (!xAuthed(req, url)) return json(res, 401, { error: 'bad-token' })
      const text = String(body.text || '').trim()
      if (text.length < 4) return json(res, 400, { error: 'text-too-short' })
      const layer = ['fact', 'situation', 'profile', 'self', 'event', 'diary'].includes(body.layer) ? body.layer : 'fact'
      const source = String(body.source || 'external').slice(0, 40)
      const hash = createHash('sha1').update(text).digest('hex').slice(0, 16)
      const dup = db.prepare('SELECT id FROM memory WHERE hash = ?').get(hash)
      if (dup) return json(res, 200, { ok: true, id: dup.id, deduped: true })
      const ts = Date.now()
      const info = db.prepare("INSERT INTO memory (layer, kind, text, tags, weight, emotion, source, channel, hash, created, updated, status, valid_to) VALUES (?,?,?,?,3,0,?,'external',?,?,0,'active',0)")
        .run(layer, String(body.kind || ''), text, String(body.tags || ''), source, hash, ts)
      return json(res, 200, { ok: true, id: Number(info.lastInsertRowid), deduped: false })
    }

    if (path === '/attach/remove') {
      const id = Number(body.id)
      if (!id) return json(res, 400, { error: 'bad-id' })
      try {
        const row = db.prepare('SELECT file FROM attachment WHERE id = ?').get(id)
        db.prepare('DELETE FROM attachment WHERE id = ?').run(id)
        if (row && row.file) {
          try { unlinkSync(join(homedir(), '.dsh', 'yuhui', 'files', row.file)) } catch { /* 文件不在就算了 */ }
        }
        return json(res, 200, { ok: true, removed: id })
      } catch (e) { return json(res, 500, { error: 'remove-failed', message: String(e?.message || e).slice(0, 120) }) }
    }

    if (path === '/attach') {
      // 传图：dataUrl 形如 data:image/jpeg;base64,xxxx
      const dataUrl = String(body.dataUrl || '')
      const m = dataUrl.match(/^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/)
      if (!m) return json(res, 400, { error: 'bad-image' })
      const ext = m[1] === 'jpeg' ? 'jpg' : m[1]
      const buf = Buffer.from(m[2], 'base64')
      if (buf.length > 8 * 1024 * 1024) return json(res, 400, { error: 'too-large' })
      const dir = join(homedir(), '.dsh', 'yuhui', 'files')
      try { mkdirSync(dir, { recursive: true }) } catch { /* 已有 */ }
      const name = 'a' + Date.now() + '.' + ext
      writeFileSync(join(dir, name), buf)
      const info = db.prepare('INSERT INTO attachment (owner_type, owner_id, file, note, at) VALUES (?,?,?,?,?)')
        .run(String(body.owner_type || 'memory'), String(body.owner_id || ''), name, String(body.note || ''), Date.now())
      return json(res, 200, { ok: true, id: Number(info.lastInsertRowid), file: name })
    }

    if (path === '/feel') {
      const num = (v, d) => (v === undefined || v === null || v === '' ? d : Number(v))
      db.prepare('INSERT INTO affect (at, valence, arousal, tension, emotion, impulse, note) VALUES (?,?,?,?,?,?,?)')
        .run(Date.now(), num(body.valence, 0), num(body.arousal, 0), num(body.tension, 0),
          String(body.emotion || ''), String(body.impulse || ''), String(body.note || ''))
      return json(res, 200, { ok: true })
    }

    if (path === '/vocab/add' || path === '/vocab/remove') {
      // 把候选词并进 vocab.json（不改代码）；remove 用来撤
      const tag = String(body.tag || '').trim()
      const words = (Array.isArray(body.words) ? body.words : [body.word]).map((w) => String(w || '').trim()).filter(Boolean)
      if (!tag || !words.length) return json(res, 400, { error: 'tag-and-words-required' })
      const file = join(homedir(), '.dsh', 'yuhui', 'vocab.json')
      let cur = {}
      try { cur = JSON.parse(readFileSync(file, 'utf8')) } catch { cur = {} }
      const list = new Set(Array.isArray(cur[tag]) ? cur[tag] : [])
      if (path === '/vocab/add') for (const w of words) list.add(w)
      else for (const w of words) list.delete(w)
      cur[tag] = [...list]
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify(cur, null, 1))
      return json(res, 200, { ok: true, tag, words: cur[tag] })
    }

    if (path === '/archive') {
      // 归档：不删、不改状态，只打个时间戳；注入和渔火会跳过它，主动搜还搜得到
      const id = Number(body.id)
      const on = body.on === undefined ? true : !!body.on
      if (!id) return json(res, 400, { error: 'id-required' })
      const cur = db.prepare('SELECT id FROM memory WHERE id = ?').get(id)
      if (!cur) return json(res, 404, { error: 'not-found' })
      db.prepare('UPDATE memory SET archived_at = ?, updated = ? WHERE id = ?').run(on ? Date.now() : 0, Date.now(), id)
      return json(res, 200, { ok: true, id, archived: on })
    }

    if (path === '/pin') {
      // 常驻：打上/摘掉 tag「常驻」，注入时不再靠检索碰运气
      const id = Number(body.id)
      const on = body.on === undefined ? true : !!body.on
      if (!id) return json(res, 400, { error: 'id-required' })
      const cur = db.prepare('SELECT tags FROM memory WHERE id = ?').get(id)
      if (!cur) return json(res, 404, { error: 'not-found' })
      const list = String(cur.tags || '').split(',').map((x) => x.trim()).filter(Boolean).filter((x) => x !== '常驻')
      if (on) list.push('常驻')
      const tags = list.join(',')
      db.prepare('UPDATE memory SET tags = ?, updated = ? WHERE id = ?').run(tags, Date.now(), id)
      try { db.exec("INSERT INTO memory_fts(memory_fts) VALUES('rebuild')") } catch { /* 索引失败不影响 */ }
      return json(res, 200, { ok: true, id, tags, pinned: on })
    }

    if (path === '/edit') {
      const id = Number(body.id)
      const text = typeof body.text === 'string' ? body.text.trim() : null
      const weight = body.weight === undefined ? null : Number(body.weight)
      if (!id || (text === null && weight === null)) return json(res, 400, { error: 'nothing-to-change' })
      if (text !== null && !text) return json(res, 400, { error: 'empty-text' })
      const cur = db.prepare('SELECT text, weight FROM memory WHERE id = ?').get(id)
      if (!cur) return json(res, 404, { error: 'not-found' })
      const nextText = text === null ? cur.text : text
      const nextWeight = weight === null ? cur.weight : Math.min(5, Math.max(1, weight))
      db.prepare('UPDATE memory SET text = ?, weight = ? WHERE id = ?').run(nextText, nextWeight, id)
      // memory_fts 是外部内容表，不能直接 UPDATE；用 rebuild 重建索引（几十条，很快）
      try { db.exec("INSERT INTO memory_fts(memory_fts) VALUES('rebuild')") } catch { /* 索引没重建也不挡改动 */ }
      return json(res, 200, { ok: true, before: cur, after: { text: nextText, weight: nextWeight } })
    }

    if (path === '/person/rename') {
      const id = String(body.id || '').trim()
      const name = String(body.name || '').trim()
      if (!id || !name) return json(res, 400, { error: 'id-and-name-required' })
      const info = db.prepare('UPDATE person SET display_name = ? WHERE id = ?').run(name, id)
      return json(res, 200, { ok: true, changed: Number(info.changes) })
    }

    if (path === '/loop/due') {
      const id = Number(body.id)
      const due = String(body.due || '').trim()
      const info = db.prepare('UPDATE loop SET due = ? WHERE id = ?').run(due, id)
      return json(res, 200, { ok: true, changed: Number(info.changes) })
    }

    if (path === '/diag') {
      // 收前端自检报告（主题用），只留最近一条
      const data = JSON.stringify(body).slice(0, 200000)
      db.exec('CREATE TABLE IF NOT EXISTS diag (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, body TEXT)')
      db.prepare('INSERT INTO diag (at, body) VALUES (?,?)').run(Date.now(), data)
      db.prepare('DELETE FROM diag WHERE id NOT IN (SELECT id FROM diag ORDER BY id DESC LIMIT 3)').run()
      return json(res, 200, { ok: true, bytes: data.length })
    }

    if (path === '/loop/close') {
      const id = Number(body.id)
      const info = db.prepare("UPDATE loop SET status='done', closed_at=? WHERE id=? AND status='open'").run(Date.now(), id)
      return json(res, 200, { ok: true, changed: Number(info.changes) })
    }

    if (path === '/loop/add') {
      const what = String(body.what || '').trim()
      if (!what) return json(res, 400, { error: 'what-required' })
      const info = db.prepare('INSERT INTO loop (who, what, due, status, created) VALUES (?,?,?,?,?)')
        .run(String(body.who || 'me'), what, String(body.due || ''), 'open', Date.now())
      return json(res, 200, { ok: true, id: Number(info.lastInsertRowid) })
    }

    if (path === '/day/set') {
      const date = String(body.date || '').trim()
      const lines = Array.isArray(body.lines) ? body.lines.map((x) => String(x)).slice(0, 3) : []
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json(res, 400, { error: 'bad-date' })
      if (lines.length === 0) return json(res, 400, { error: 'lines-required' })
      db.prepare(`INSERT INTO day (date, lines, updated) VALUES (?,?,?)
                  ON CONFLICT(date) DO UPDATE SET lines=excluded.lines, updated=excluded.updated`)
        .run(date, JSON.stringify(lines), Date.now())
      return json(res, 200, { ok: true, date, lines })
    }

    return json(res, 404, { error: 'no-such-write-route', path })
  } finally {
    try { db.close() } catch { /* 忽略 */ }
  }
}

