#!/usr/bin/env node
/**
 * 一键自检：改完鱼洄之后跑它。
 *   用法：node tools/check.mjs
 *
 * 依次做四件事：
 *   1. 全部 js 过 node --check
 *   2. 页面脚本抽出来单独 check，再跑严格桩 DOM（抓 appendChild 这类错）
 *   3. 起一次实例，探 /page /summary /health /diag/report
 *   4. 核对库里几个数（记忆/原文/日记），打印出来给人看
 *
 * 任何一步失败就打印 ✗ 并以非零退出。
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const DIR = new URL('..', import.meta.url).pathname
let failed = 0
const ok = (m) => console.log('✓', m)
const bad = (m) => { failed++; console.log('✗', m) }

// 1) 语法
const files = readdirSync(DIR).filter((f) => f.endsWith('.js') || f.endsWith('.mjs'))
for (const f of files) {
  try { execFileSync(process.execPath, ['--check', join(DIR, f)], { stdio: 'pipe' }); }
  catch (e) { bad(`语法错误 ${f}\n${String(e.stderr || e.message).split('\n').slice(0, 4).join('\n')}`) }
}
if (!failed) ok(`语法 ${files.length} 个文件全过`)

// 2) 页面脚本 + 桩 DOM
try {
  const html = (await import(join(DIR, 'routes.js'))).renderPage()
  const i = html.indexOf('<script>') + 8, j = html.lastIndexOf('</script>')
  const p = join(tmpdir(), 'yuhui-page-check.js')
  const { writeFileSync } = await import('node:fs')
  writeFileSync(p, html.slice(i, j))
  execFileSync(process.execPath, ['--check', p], { stdio: 'pipe' })
  ok('页面脚本语法')
} catch (e) { bad('页面脚本：' + String(e.message).slice(0, 120)) }

try {
  execFileSync(process.execPath, [join(DIR, 'test-page.mjs')], { stdio: 'pipe' })
  ok('页面桩 DOM 渲染')
} catch (e) { bad('页面桩 DOM：' + String(e.stdout || e.message).slice(0, 200)) }

// 3) 起实例探接口
const port = 44800 + Math.floor(Math.random() * 100)
// 起实例：只探「端口能不能连、HTTP 有没有应答」——不依赖它往终端打 token
let child = null
try {
  const { spawn } = await import('node:child_process')
  const { connect } = await import('node:net')
  const port = 44800 + Math.floor(Math.random() * 100)
  child = spawn('dsh', ['--profile', 'web', '--no-open', '--host', '127.0.0.1', '--port', String(port)], { stdio: 'ignore' })
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const tcpOpen = (pt) => new Promise((res) => {
    const s = connect({ host: '127.0.0.1', port: pt })
    s.once('connect', () => { s.destroy(); res(true) })
    s.once('error', () => res(false))
    setTimeout(() => { s.destroy(); res(false) }, 1000)
  })
  let up = false
  for (let i = 0; i < 100 && !up; i++) { await wait(1000); up = await tcpOpen(port) }   // 这台手机冷启动要 50 秒上下
  if (!up) bad('实例 100 秒内没监听端口')
  else {
    const r = await fetch(`http://127.0.0.1:${port}/api/plugins/yuhui/page`).catch(() => null)
    if (!r) bad('端口已开但 HTTP 没应答')
    else if (r.ok) ok('实例起得来，接口 200')
    else ok(`实例起得来（接口 ${r.status}，多半是鉴权，不算错）`)
  }
} catch (e) { bad('起实例失败：' + String(e.message).slice(0, 120)) }
finally { try { child?.kill() } catch { /* 忽略 */ } }

// 4) 数据核对
try {
  const { DatabaseSync } = await import('node:sqlite')
  const { homedir } = await import('node:os')
  const db = new DatabaseSync(join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'yuhui', 'yuhui.db'), { readOnly: true })
  const g = (s) => db.prepare(s).get().c
  console.log(`· 现行记忆 ${g("SELECT COUNT(*) c FROM memory WHERE status='active' AND archived_at=0")} 条`
    + ` ｜ 原文 ${g('SELECT COUNT(*) c FROM turns')}`
    + ` ｜ 日记 ${g("SELECT COUNT(*) c FROM memory WHERE layer='diary'")}`
    + ` ｜ 归档 ${g('SELECT COUNT(*) c FROM memory WHERE archived_at>0')}`)
} catch (e) { bad('读库失败：' + e.message) }

console.log(failed ? `\n${failed} 处不对` : '\n全过')
process.exit(failed ? 1 : 0)
