/**
 * 鱼洄 · 前端页面（v3，防崩版）
 *
 * 教训：
 *  1) 侧栏图标（sidebar.panellist）必须配一个同 key 的 main 页，否则点开没有内容；
 *  2) main 页会在启动时就被渲染，所以它**不能在挂载时取数据、不能抛异常**；
 *  3) 因此这一版整页不用 hooks、不 fetch，只用 DOM；数据等用户点按钮才拉。
 */

window.__ModuleLoader__.load({
  id: "dsh-yuhui",
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" })

    const react = require("react")
    const PLUGIN_ID = "dsh-yuhui"
    const API = "/api/plugins/yuhui"

    // ---------- 样式 ----------
    const CSS = [
      ".yh-wrap{padding:16px 18px;font:inherit;color:inherit;overflow:auto;height:100%}",
      ".yh-h{display:flex;align-items:center;gap:10px;margin-bottom:10px}",
      ".yh-t{font-size:16px;font-weight:600}",
      ".yh-m{font-size:12px;opacity:.6}",
      ".yh-btn{padding:5px 12px;border-radius:8px;border:1px solid rgba(140,120,90,.4);background:transparent;color:inherit;font:inherit;cursor:pointer}",
      ".yh-btn:hover{border-color:#3a7284}",
      ".yh-search{width:100%;box-sizing:border-box;margin:8px 0;padding:8px 10px;border-radius:8px;border:1px solid rgba(140,120,90,.32);background:rgba(255,253,248,.5);color:inherit;font:inherit;outline:none}",
      ".yh-tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}",
      ".yh-tab{padding:3px 10px;border-radius:999px;border:1px solid rgba(140,120,90,.3);background:transparent;color:inherit;font:inherit;cursor:pointer;font-size:12px}",
      ".yh-tab[data-on='1']{background:#3a7284;border-color:#3a7284;color:#fff}",
      ".yh-item{border:1px solid rgba(140,120,90,.22);border-radius:9px;padding:8px 10px;margin-bottom:7px;background:rgba(255,253,248,.4)}",
      ".yh-k{font-size:11px;opacity:.62;margin-bottom:3px;display:flex;justify-content:space-between;gap:8px}",
      ".yh-x{font-size:13.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word}",
      ".yh-note{font-size:13px;opacity:.6;padding:14px 2px}",
      ".yh-err{color:#b4485a;font-size:13px;padding:8px 0}",
    ].join("\n")

    function styleTag() {
      try {
        if (document.querySelector('style[data-yuhui="1"]')) return
        const tag = document.createElement("style")
        tag.setAttribute("data-yuhui", "1")
        tag.textContent = CSS
        document.head.appendChild(tag)
      } catch { /* 样式失败不影响功能 */ }
    }

    async function getJSON(path) {
      const res = await fetch(API + path, { credentials: "same-origin" })
      if (!res.ok) throw new Error("HTTP " + res.status)
      return res.json()
    }

    // ---------- 用 DOM 直接渲染，不依赖 React 状态 ----------
    function build(root) {
      root.textContent = ""
      const wrap = document.createElement("div")
      wrap.className = "yh-wrap"

      const head = document.createElement("div")
      head.className = "yh-h"
      const title = document.createElement("div")
      title.className = "yh-t"
      title.textContent = "鱼洄"
      const meta = document.createElement("div")
      meta.className = "yh-m"
      meta.textContent = "还没读"
      const btn = document.createElement("button")
      btn.className = "yh-btn"
      btn.textContent = "读取"
      head.appendChild(title)
      head.appendChild(meta)
      head.appendChild(btn)

      const search = document.createElement("input")
      search.className = "yh-search"
      search.placeholder = "搜旧事…（回车）"

      const tabs = document.createElement("div")
      tabs.className = "yh-tabs"

      const list = document.createElement("div")
      const note = document.createElement("div")
      note.className = "yh-note"
      note.textContent = "点「读取」看我的记忆。这一步不自动跑，避免拖慢启动。"

      wrap.appendChild(head)
      wrap.appendChild(search)
      wrap.appendChild(tabs)
      wrap.appendChild(note)
      wrap.appendChild(list)
      root.appendChild(wrap)

      let layer = ""
      let summary = null

      const showItems = (items) => {
        list.textContent = ""
        if (!items || items.length === 0) {
          const empty = document.createElement("div")
          empty.className = "yh-note"
          empty.textContent = "这一层还是空的。"
          list.appendChild(empty)
          return
        }
        for (const it of items) {
          const box = document.createElement("div")
          box.className = "yh-item"
          const k = document.createElement("div")
          k.className = "yh-k"
          const left = document.createElement("span")
          left.textContent = (it.layerLabel || it.layer) + (it.kind ? " / " + it.kind : "") + " · id " + it.id
          const right = document.createElement("span")
          let d = ""
          try { d = new Date(it.created).toISOString().slice(0, 10) } catch { d = "" }
          right.textContent = d + (it.recall_count ? " · 想起 " + it.recall_count + " 次" : "")
          k.appendChild(left)
          k.appendChild(right)
          const x = document.createElement("div")
          x.className = "yh-x"
          x.textContent = it.text
          box.appendChild(k)
          box.appendChild(x)
          list.appendChild(box)
        }
      }

      const loadList = async () => {
        try {
          const p = new URLSearchParams()
          if (layer) p.set("layer", layer)
          if (search.value.trim()) p.set("q", search.value.trim())
          const data = await getJSON("/list?" + p.toString())
          showItems(data.items)
        } catch (e) {
          list.textContent = ""
          const err = document.createElement("div")
          err.className = "yh-err"
          err.textContent = "读不到：" + String(e.message || e)
          list.appendChild(err)
        }
      }

      const drawTabs = () => {
        tabs.textContent = ""
        const all = document.createElement("button")
        all.className = "yh-tab"
        all.dataset.on = layer === "" ? "1" : "0"
        all.textContent = "全部"
        all.onclick = () => { layer = ""; drawTabs(); loadList() }
        tabs.appendChild(all)
        for (const l of (summary?.layers || [])) {
          const b = document.createElement("button")
          b.className = "yh-tab"
          b.dataset.on = layer === l.layer ? "1" : "0"
          b.textContent = l.label + " " + l.count
          b.onclick = () => { layer = l.layer; drawTabs(); loadList() }
          tabs.appendChild(b)
        }
      }

      const loadAll = async () => {
        styleTag()
        try {
          meta.textContent = "读取中…"
          summary = await getJSON("/summary")
          meta.textContent = `现行 ${summary.active} / 共 ${summary.total} 条 · 悬案 ${summary.loops} · 时间轴 ${summary.days} 天`
          drawTabs()
          await loadList()
        } catch (e) {
          meta.textContent = "读不到"
          list.textContent = ""
          const err = document.createElement("div")
          err.className = "yh-err"
          err.textContent = "接口没通：" + String(e.message || e)
          list.appendChild(err)
        }
      }

      btn.onclick = loadAll
      search.onkeydown = (e) => { if (e.key === "Enter") loadList() }
      return () => { root.textContent = "" }
    }

    // ---------- React 壳：只挂一个容器，渲染立刻返回 ----------
    function YuhuiPage() {
      const ref = react.useRef(null)
      react.useEffect(() => {
        if (!ref.current) return
        try {
          const cleanup = build(ref.current)
          return () => { try { cleanup() } catch { /* 忽略 */ } }
        } catch { /* 渲染出错也不能让宿主崩 */ }
      }, [])
      return react.createElement("div", { ref, style: { height: "100%", overflow: "auto" } })
    }


    // 面板内容：直接嵌已验证的独立页面，React 侧零逻辑，出错也不会带崩宿主。
    function YuhuiPanel() {
      const src = (() => {
        try {
          const token = new URLSearchParams(location.search).get("token")
          // 加个 v 参数：WebView 会把同一个地址缓存住，换了代码还看到旧页面
          const v = "v=" + Date.now()
          return "/api/plugins/yuhui/page?" + (token ? "token=" + encodeURIComponent(token) + "&" : "") + v
        } catch { return "/api/plugins/yuhui/page?v=" + Date.now() }
      })()
      return react.createElement("iframe", {
        src,
        title: "鱼洄 · 记忆",
        style: { width: "100%", height: "100%", border: "0", display: "block", background: "transparent" },
      })
    }

    function YuhuiIcon() {
      return react.createElement("svg", { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true" },
        react.createElement("path", { d: "M12 3.5c3.2 4.1 5.6 6.9 5.6 9.6a5.6 5.6 0 1 1-11.2 0c0-2.7 2.4-5.5 5.6-9.6z", stroke: "currentColor", strokeWidth: 1.5, strokeLinejoin: "round" }),
        react.createElement("path", { d: "M9 13.6c1.9 1 3.9 1 5.8 0", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round" }),
      )
    }

    const inject = ["slots"]

    function apply(ctx) {
      // 每一次注册都单独兜住：某一处失败不许把宿主启动带崩。
      const guard = (label, fn) => {
        try { return fn() } catch (error) { try { console.warn('[yuhui] ' + label + ' 注册失败：', error) } catch { /* 忽略 */ } }
      }

      guard("样式", () => styleTag())

      guard("设置分栏", () => ctx.effect(() => ctx.slots.inject("settings.section", () => ctx.slots.register({
        // settings.section 认的是 id（不是 key）：皮肤市场就是这么注册的
        name: "settings.section", id: PLUGIN_ID, order: 66, label: () => "鱼洄 · 记忆",
      }, YuhuiPage)), `${PLUGIN_ID}: settings`))

      guard("侧栏", () => ctx.effect(() => ctx.slots.inject("main", function* () {
        yield ctx.slots.register({ name: "main", key: PLUGIN_ID }, YuhuiPanel)
        yield ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
          name: "sidebar.panellist", id: PLUGIN_ID, order: 12, label: () => "鱼洄",
        }, YuhuiIcon))
      }), `${PLUGIN_ID}: sidebar`))
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})
