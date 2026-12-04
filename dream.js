/**
 * 鱼洄 · 做梦（夜里整理，三段）
 *
 * 仿睡眠干的三件事：
 *   1. 重放：把当天的记忆按时间顺一遍，写成一条「当日情节」（不调模型）
 *   2. 巩固：同一天 ≥3 条碎片 → 生成一条「合集」，指回原 id；碎片不删
 *   3. 修剪：归档作废版本、归档旧流水、把长期没被用过的连接降权
 *
 * 全本地规则，不花钱。每次跑完写一条 dream_log，页面能翻。
 */

import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const DAY = 86400000

function ensureTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS dream_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      date TEXT NOT NULL,
      replayed INTEGER DEFAULT 0,
      merged INTEGER DEFAULT 0,
      pruned INTEGER DEFAULT 0,
      decayed INTEGER DEFAULT 0,
      note TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS link (
      a INTEGER NOT NULL,
      b INTEGER NOT NULL,
      type TEXT DEFAULT 'used',
      w REAL DEFAULT 1,
      updated INTEGER DEFAULT 0,
      PRIMARY KEY (a, b, type)
    );
  `)
}

/** 检索命中时调用：这几条被一起想到，边加粗一点 */
export function touchLinks(db, ids) {
  if (!ids || ids.length < 2) return 0
  ensureTables(db)
  const now = Date.now()
  let n = 0
  const up = db.prepare(`
    INSERT INTO link (a, b, type, w, updated) VALUES (?,?,?,?,?)
    ON CONFLICT(a,b,type) DO UPDATE SET w = w + 1, updated = excluded.updated
  `)
  const list = [...new Set(ids.map(Number))].sort((x, y) => x - y)
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      try { up.run(list[i], list[j], 'used', 1, now); n++ } catch { /* 忽略 */ }
    }
  }
  return n
}

/** 当天情节：按时间把记忆串成一句话 */
function buildEpisode(db, date) {
  const start = Date.parse(date + 'T00:00:00+08:00')
  const end = Date.parse(date + 'T23:59:59+08:00')
  const rows = db.prepare(
    "SELECT id, layer, text, created FROM memory WHERE status='active' AND valid_to=0 AND archived_at=0 AND created BETWEEN ? AND ? ORDER BY created",
  ).all(start, end)
  if (rows.length < 2) return null
  const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').slice(0, n)
  const body = rows.slice(0, 12).map((r) => clip(r.text, 60)).join('；')
  const text = `${date} 这天：${body}`
  return { ids: rows.map((r) => r.id), text }
}

/**
 * 自动归档（归墟）：把「确定用不上」的沉下去
 *
 * 保守到底：
 *   - 只动「事件」层（流水账），事实/自我/规矩一律不沉；
 *   - 必须从没被想起（recall_count=0）且满 60 天；
 *   - 没有任何 link（从没被一起想到）；
 *   - 不是常驻；
 *   - 每天最多沉 5 条，宁少勿多。
 * 沉下去不等于删：archived_at 有时间戳，随时能捞。
 */
export function autoSink(db, { dryRun = false, log = () => {} } = {}) {
  const now = Date.now()
  const NAT = ['常驻']
  let candidates = []
  try {
    // 「有没有被想起过」以注入日志为准（recall_count 对事件层一直是 0，靠它判断会误伤）
    const recalled = new Set()
    try {
      for (const r of db.prepare("SELECT ids FROM inject_log WHERE ids != '' ORDER BY id DESC LIMIT 500").all()) {
        for (const x of String(r.ids).split(',')) { const n = Number(x); if (n) recalled.add(n) }
      }
    } catch { /* 没日志就当都没想起过 */ }

    const rows = db.prepare(`
      SELECT m.id, m.text, m.created, m.weight FROM memory m
      WHERE m.status='active' AND m.archived_at=0 AND m.layer='event'
        AND m.created < ?
        AND m.tags NOT LIKE '%常驻%'
        AND m.id NOT IN (SELECT a FROM link UNION SELECT b FROM link)
      ORDER BY m.created ASC LIMIT 40`).all(now - 30 * 864e5)
    candidates = rows.filter((r) => !recalled.has(r.id)).slice(0, 5)
  } catch { candidates = [] }
  if (!candidates.length) return { sunk: 0, ids: [] }
  if (!dryRun) {
    const up = db.prepare('UPDATE memory SET archived_at=?, updated=? WHERE id=? AND archived_at=0')
    for (const c of candidates) up.run(now, now, c.id)
    try {
      const line = JSON.stringify({ at: now, date: new Date(now + 8 * 3600e3).toISOString().slice(0, 10), ids: candidates.map((c) => c.id) })
      appendFileSync(join(homedir(), '.dsh', 'yuhui', 'archive-log.jsonl'), line + '\n')
    } catch { /* 记不上不影响归档 */ }
    log('info', `[yuhui] 归墟：沉了 ${candidates.length} 条`)
  }
  return { sunk: candidates.length, ids: candidates.map((c) => c.id) }
}

export function dreamOnce(db, { dryRun = false, date } = {}) {
  ensureTables(db)
  const now = Date.now()
  const today = date || new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10)
  const out = { replayed: 0, merged: 0, pruned: 0, decayed: 0, note: '' }

  // ---------- 1. 重放 ----------
  let episode = null
  try { episode = buildEpisode(db, today) } catch { episode = null }
  if (episode && episode.ids.length >= 2) {
    out.replayed = episode.ids.length
    if (!dryRun) {
      const exist = db.prepare("SELECT id FROM memory WHERE tags LIKE '%情节%' AND text LIKE ?").get(today + '%')
      if (!exist) {
        try {
          db.prepare(
            "INSERT OR IGNORE INTO memory (layer, kind, text, tags, weight, emotion, source, channel, hash, created, status, valid_to) VALUES ('event','情节',?,?,3,0,'dream','dream',?,?, 'active', 0)",
          ).run(episode.text, '情节,重放', 'dream-' + today, now)
          out.merged++
        } catch { /* 重复就算了 */ }
      }
    }
    out.note = '重放 ' + episode.ids.length + ' 条'
  }

  // ---------- 2. 巩固：同一天碎片 ≥3，且还没有合集 ----------
  if (!dryRun) {
    const days = db.prepare(
      "SELECT substr(datetime(created/1000,'unixepoch','+8 hours'),1,10) AS d, COUNT(*) c FROM memory WHERE status='active' AND valid_to=0 AND archived_at=0 GROUP BY d HAVING c >= 3 ORDER BY d DESC LIMIT 5",
    ).all()
    for (const row of days) {
      const d = row.d
      if (d === today) continue
      const has = db.prepare("SELECT id FROM memory WHERE tags LIKE '%合集%' AND text LIKE ?").get(d + '%')
      if (has) continue
      const ep = buildEpisode(db, d)
      if (!ep) continue
      try {
        db.prepare(
          "INSERT OR IGNORE INTO memory (layer, kind, text, tags, weight, emotion, source, channel, hash, created, status, valid_to) VALUES ('event','合集',?,?,2,0,'dream','dream',?,?, 'active', 0)",
        ).run(ep.text, '合集,巩固', 'merge-' + d, now)
        out.merged++
      } catch { /* 忽略 */ }
    }
  }

  // ---------- 3. 修剪 ----------
  // 3a 作废的旧版本
  const sup = db.prepare("SELECT id FROM memory WHERE archived_at = 0 AND status != 'active' AND valid_to > 0").all()
  if (!dryRun && sup.length) {
    const up = db.prepare("UPDATE memory SET archived_at = ?, archive_reason = '已作废的旧版本' WHERE id = ?")
    for (const r of sup) up.run(now, r.id)
  }
  out.pruned += sup.length

  // 3b 又旧又轻、从没被召回过的流水
  const stale = db.prepare(`
    SELECT id FROM memory WHERE archived_at = 0 AND status = 'active'
      AND layer IN ('event','situation') AND weight <= 2 AND recall_count = 0
      AND created < ?
      AND text NOT LIKE '%规矩%' AND text NOT LIKE '%底线%' AND text NOT LIKE '%答应%'
      AND text NOT LIKE '%情节%' AND text NOT LIKE '%合集%'
  `).all(now - 90 * DAY)
  if (!dryRun && stale.length) {
    const up = db.prepare("UPDATE memory SET archived_at = ?, archive_reason = '旧流水，没被用过' WHERE id = ?")
    for (const r of stale) up.run(now, r.id)
  }
  out.pruned += stale.length

  // 3c 连接降权：30 天没被用过的边，权重打折
  try {
    if (!dryRun) {
      const dec = db.prepare("UPDATE link SET w = w * 0.85 WHERE updated < ? AND w > 0.05").run(now - 30 * DAY)
      out.decayed = Number(dec.changes || 0)
      db.prepare("DELETE FROM link WHERE w <= 0.05").run()
    }
  } catch { /* 忽略 */ }

  // ---------- 记账 ----------
  if (!dryRun) {
    try {
      db.prepare('INSERT INTO dream_log (at, date, replayed, merged, pruned, decayed, note) VALUES (?,?,?,?,?,?,?)')
        .run(now, today, out.replayed, out.merged, out.pruned, out.decayed, out.note)
    } catch { /* 忽略 */ }
  }
  out.total = out.merged + out.pruned + out.decayed
  return out
}

/** 最近几次梦 */
export function recentDreams(db, limit = 7) {
  try { ensureTables(db) } catch { return [] }
  try {
    return db.prepare('SELECT at, date, replayed, merged, pruned, decayed, note FROM dream_log ORDER BY at DESC LIMIT ?').all(limit)
  } catch { return [] }
}


/** 用原文给某天拼三行（纯本地，不调模型）——补时间轴用 */
export function dayDigest(db, date) {
  const start = Date.parse(date + 'T00:00:00+08:00')
  const end = Date.parse(date + 'T23:59:59+08:00')
  let rows = []
  // 优先当场记（只有真说过的话）；没有再退回原文（可能含导入的旧话）
  try {
    rows = db.prepare("SELECT role, text, at FROM chat_now WHERE at BETWEEN ? AND ? ORDER BY at").all(start, end)
  } catch { rows = [] }
  if (rows.length < 3) {
    try {
      rows = db.prepare("SELECT role, text, at FROM turns WHERE at BETWEEN ? AND ? AND at_source != 'est' ORDER BY at").all(start, end)
    } catch { rows = [] }
  }
  if (!rows.length) return null
  const clip = (s2, n) => String(s2 || '').replace(/\s+/g, ' ').slice(0, n)
  const hm = (t) => new Date(Number(t) + 8 * 3600 * 1000).toISOString().slice(11, 16)
  const first = rows[0], last = rows[rows.length - 1]
  const userRows = rows.filter((r) => r.role === 'user')
  const lines = []
  lines.push(hm(first.at) + ' 起，到 ' + hm(last.at) + '，一共说了 ' + rows.length + ' 句')
  if (userRows.length) lines.push('对方说的：' + clip(userRows[0].text, 38))
  lines.push('最后一句：' + clip(last.text, 38))
  return lines.slice(0, 3)
}

/** 启动补漏：最近几天缺时间轴的，用原文补上（本地拼，不花钱） */
export function backfillDays(db, { days = 7 } = {}) {
  const now = Date.now()
  const out = { filled: 0, dates: [] }
  for (let i = 1; i <= days; i++) {
    const d = new Date(now + 8 * 3600 * 1000 - i * 86400000).toISOString().slice(0, 10)
    try {
      const has = db.prepare('SELECT 1 FROM day WHERE date = ?').get(d)
      if (has) continue
      const lines = dayDigest(db, d)
      if (!lines) continue
      db.prepare('INSERT INTO day (date, lines, updated) VALUES (?,?,?)').run(d, JSON.stringify(lines), now)
      out.filled++
      out.dates.push(d)
    } catch { /* 单个失败跳过 */ }
  }
  return out
}
