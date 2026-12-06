// 页面冒烟测试：用严格桩 DOM 跑一遍页面脚本，专抓 appendChild(undefined) 这类错
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const html = readFileSync('/root/dsh-yuhui/page.js', 'utf8')
// page.js 导出 PAGE_HTML，取其中 <script> 段
const i = html.indexOf('<script>') + 8, j = html.lastIndexOf('</script>')
const code = html.slice(i, j)

const mk = (tag = 'div') => ({
  tag, children: [], className: '', textContent: '', innerHTML: '', value: '', dataset: {}, style: {},
  appendChild(x) {
    if (!x || typeof x !== 'object' || !Array.isArray(x.children)) {
      throw new TypeError("Failed to execute 'appendChild' on 'Node': parameter 1 is not of type 'Node'.")
    }
    this.children.push(x); return x
  },
  append(...xs) { for (const x of xs) this.appendChild(x) },
  insertBefore(x) { return this.appendChild(x) },
  querySelector() { return null }, querySelectorAll() { return [] },
  addEventListener() {}, remove() {}, scrollIntoView() {}, getBoundingClientRect() { return { width: 0, height: 0 } },
  set onclick(_f) {}, get onclick() { return null },
})
const roots = { meta: mk(), bar: mk(), view: mk() }
const doc = {
  createElement: (t) => mk(t),
  getElementById: (id) => roots[id] || mk(),
  createTextNode: (t) => ({ text: t, children: [] }),
  querySelector: () => null,
  body: mk(),
}
const data = {
  '/summary': { total: 5, active: 5, layers: [{ layer: 'fact', label: '事实', count: 5 }] },
  '/person': { items: [{ id: 'master', display_name: '用户', first_seen: Date.now(), last_seen: Date.now() }] },
  '/impressions': { items: [] },
  '/attachments': { items: [] },
  '/version': { version: 'x', changelog: [] },
}
const ctx = {
  document: doc, console,
  localStorage: { getItem: () => null, setItem: () => {} },
  setTimeout, URLSearchParams, alert: () => {}, confirm: () => true, prompt: () => null,
  fetch: async (url) => {
    const path = url.replace('/api/plugins/yuhui', '').split('?')[0]
    const body = data[path] ?? { items: [] }
    return { ok: true, json: async () => body }
  },
  location: { search: '' },
}
ctx.window = ctx
vm.runInNewContext(code, ctx)
// 手动渲染人物页
await vm.runInNewContext('renderPerson()', Object.assign(ctx, { renderPerson: ctx.renderPerson }))
console.log('人物页渲染通过，节点数:', roots.view.children.length)
