/**
 * 「怎么称呼用户」这件事，不该写死在代码里。
 *
 * 顺序：config.json 的 ownerName → person('master').display_name → 「你」
 * 开源版第一次跑时两者都空，就落到「你」，用户自己在配置/页面里改。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')

function readCfg() {
  try { return JSON.parse(readFileSync(join(HOME, 'yuhui', 'config.json'), 'utf8')) } catch { return {} }
}

export function assistantName() {
  const name = String(readCfg().assistantName || '').trim()
  return name || '我'
}

export function ownerName(db) {
  const fromCfg = String(readCfg().ownerName || '').trim()
  if (fromCfg) return fromCfg
  try {
    const row = db?.prepare("SELECT display_name FROM person WHERE id = 'master'").get()
    const name = String(row?.display_name || '').trim()
    if (name && name !== 'master') return name
  } catch { /* 表还没有就落到默认 */ }
  return '你'
}
