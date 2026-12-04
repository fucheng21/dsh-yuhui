/** 鱼洄 · 接口公用件（json/读体/哈希/写记忆） */

import { join } from 'node:path'
import { homedir } from 'node:os'
import { writeFileSync, unlinkSync, readFileSync, mkdirSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
export const DB_FILE = join(HOME, 'yuhui', 'yuhui.db')

export function openDb(writable = false) {
  return new DatabaseSync(DB_FILE, writable ? {} : { readOnly: true })
}

export function json(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

export function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > limit) { reject(new Error('body-too-large')); try { req.destroy() } catch { /* 忽略 */ } ; return }
      chunks.push(c)
    })
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) } catch { resolve({}) }
    })
    req.on('error', reject)
  })
}

export function hashOf(layer, text) {
  return createHash('sha1').update(layer + '|' + text).digest('hex').slice(0, 16)
}

export function insertMemory(db, { layer, text, tags = '', weight = 3, emotion = 0, person = 'master', source = 'ui' }) {
  const h = hashOf(layer, text)
  const now = Date.now()
  const info = db.prepare(`INSERT INTO memory (person_id, layer, kind, text, tags, weight, emotion, source, channel, hash, created, updated)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(person, layer, '', text, tags, Number(weight) || 3, Number(emotion) || 0, source, 'ui', h, now, now)
  const id = Number(info.lastInsertRowid)
  try { db.prepare('INSERT INTO memory_fts (rowid, text, tags) VALUES (?,?,?)').run(id, text, tags) } catch { /* 索引失败不影响主表 */ }
  return id
}
