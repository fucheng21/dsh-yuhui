/** 鱼洄 · 独立页面（原来嵌在 routes.js 里的那一大段 HTML+JS，整段搬出来，内容一字未改） */

export const PAGE_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>鱼洄</title>
<style>
  :root{color-scheme:light dark}
  *{box-sizing:border-box}
  body{margin:0;padding:14px 16px 28px;font:15px/1.65 "Songti SC","Noto Serif CJK SC",Georgia,serif;background:#f7f3ea;color:#262119}
  h1{font-size:17px;margin:0 0 2px}
  .meta{font-size:12px;opacity:.62}
  .atts{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
  .thumbwrap{position:relative;display:inline-block}
  .thumbdel{position:absolute;right:-6px;top:-6px;width:18px;height:18px;border-radius:50%;border:none;background:rgba(20,20,24,.85);color:#fff;font-size:12px;line-height:1}
  .thumb{width:64px;height:64px;object-fit:cover;border-radius:8px;border:1px solid rgba(0,0,0,.12)}
  .bar{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0 10px}
  .tab{padding:4px 12px;border-radius:999px;border:1px solid #d8c9ad;background:transparent;cursor:pointer;font-size:13px;color:inherit}
  .tab[data-on="1"]{background:#3a7284;border-color:#3a7284;color:#fff}
  input,select,textarea{width:100%;padding:7px 9px;border-radius:8px;border:1px solid #d8c9ad;background:#fffdf8;color:inherit;font:inherit}
  textarea{min-height:56px;resize:vertical}
  .chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
  .chip{padding:2px 9px;border-radius:999px;border:1px solid #d8c9ad;background:transparent;font-size:12px;color:inherit;cursor:pointer}
  .chip[data-on="1"]{background:#3a7284;border-color:#3a7284;color:#fff}
  .item{border:1px solid #e2d7c2;border-radius:9px;padding:8px 10px;margin-bottom:8px;background:#fffdf8aa}
  .k{font-size:11px;opacity:.62;display:flex;justify-content:space-between;gap:8px;margin-bottom:3px}
  .x{white-space:pre-wrap;word-break:break-word}
  .act{display:flex;gap:8px;margin-top:6px}
  .mini{padding:2px 10px;border-radius:999px;border:1px solid #d8c9ad;background:transparent;color:inherit;font-size:12px;cursor:pointer}
  .mini:hover{border-color:#3a7284}
  .note{opacity:.6;font-size:13px;padding:10px 2px}
  .err{color:#b4485a}
  .form{border:1px dashed #d8c9ad;border-radius:10px;padding:10px;margin-bottom:12px;display:flex;flex-direction:column;gap:7px}
  .row{display:flex;gap:8px}
  .row>*{flex:1}
  .rowline{display:flex;justify-content:space-between;gap:10px;padding:7px 2px;border-bottom:1px solid #e6dcc9;font-size:14px}
  .rowline:last-child{border-bottom:0}
  @media (prefers-color-scheme:dark){body{background:#1c1a16;color:#efe8d9}input,select,textarea{background:#252119;border-color:#463f31}.item{background:#221e18aa;border-color:#3c362b}.tab,.chip,.mini,.form{border-color:#463f31}.rowline{border-color:#3c362b}}
</style></head><body>
<h1>鱼洄</h1>
<div class="meta" id="meta">读取中…</div>
<div class="bar" id="bar"></div>
<div id="view"></div>
<script>
const API = "/api/plugins/yuhui";
const el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x !== undefined) n.textContent = x; return n };
const $meta = document.getElementById("meta"), $bar = document.getElementById("bar"), $view = document.getElementById("view");
const LAYERS = [["fact","事实"],["situation","处境"],["profile","画像"],["self","自我"],["event","事件"],["diary","日记"]];
let summary = null, tab = "mem", layer = "", loaded = false, qText = "", sortKey = "recent", turnQ = "", turnSession = "";
let memState = "active";   // active | archived | pinned

async function get(p) { const r = await fetch(API + p, { credentials: "same-origin" }); if (!r.ok) throw new Error("HTTP " + r.status); return r.json() }
async function post(p, body) {
  const r = await fetch(API + p, { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || ("HTTP " + r.status));
  return d;
}
const fmt = (ms) => { try { return new Date(ms).toISOString().slice(0, 10) } catch { return "" } };
const kb = (n) => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
const today = () => new Date().toISOString().slice(0, 10);

function drawBar() {
  $bar.textContent = "";
  const tabs = [["mem","记忆"],["turns","原文"],["diary","日记"],["loop","悬案"],["affect","情绪"],["usage","用量"],["day","时间轴"],["person","人物"],["diag","体检"],["about","关于"]];
  for (const p of tabs) {
    const b = el("button", "tab", p[1]);
    b.dataset.on = tab === p[0] ? "1" : "0";
    b.onclick = () => { tab = p[0]; drawBar(); render() };
    $bar.appendChild(b);
  }
}

function cardFor(it) {
  const box = el("div", "item");
  box.dataset.id = String(it.id);
  const k = el("div", "k");
  k.appendChild(el("span", "", (it.layerLabel || it.layer) + " · id " + it.id));
  k.appendChild(el("span", "", fmt(it.created) + (it.recall_count ? " · 想起 " + it.recall_count + " 次" : "")));
  box.appendChild(k);
  box.appendChild(el("div", "x", it.text));
  const act = el("div", "act");
  const editBtn = el("button", "mini", "改口");
  editBtn.onclick = async () => {
    const next = prompt("改成什么？（原文会作废，不删除）", it.text);
    if (!next || !next.trim()) return;
    try { await post("/supersede", { id: it.id, text: next.trim() }); await refreshMeta(); render() }
    catch (e) { alert("没改成：" + e.message) }
  };
  const delBtn = el("button", "mini", "删");
  delBtn.onclick = async () => {
    if (!confirm("真删掉这条？删了找不回来。")) return;
    try { await post("/delete", { id: it.id }); await refreshMeta(); render() }
    catch (e) { alert("没删成：" + e.message) }
  };
  // 归档 / 恢复：归档只是打时间戳，还能恢复
  const archBtn = el("button", "mini", it.archived_at ? "恢复" : "归档");
  archBtn.onclick = async () => {
    archBtn.disabled = true;
    try {
      await post("/archive", { id: it.id, on: !it.archived_at });
      await refreshMeta(); render();
    } catch (e) { archBtn.textContent = "失败"; archBtn.disabled = false }
  };
  act.appendChild(editBtn); act.appendChild(archBtn); act.appendChild(delBtn);
  box.appendChild(act);
  return box;
}

function errBox(e) { $view.textContent = ""; $view.appendChild(el("div", "err", "出错了：" + e.message)) }
async function refreshMeta() {
  try {
    summary = await get("/summary");
    $meta.textContent = "现行 " + summary.active + " / 共 " + summary.total + " 条 · 悬案 " + summary.loops + " · 时间轴 " + summary.days + " 天";
  } catch (e) { $meta.textContent = "接口没通：" + e.message }
}


/** 挂图：缩略图 + 上传（宿主请求体上限约 32KB，先压到 24KB 内） */
function attachBlock(ownerType, ownerId, onDone) {
  const box = el("div", "atts");
  const btn = el("button", "mini", "挂图");
  const thumbBox = el("div", "atts");
  const loadThumbs = () => {
    thumbBox.textContent = "";
    get("/attachments?owner_type=" + encodeURIComponent(ownerType) + "&owner_id=" + encodeURIComponent(ownerId))
      .then((d) => {
        for (const a of (d.items || [])) {
          const wrap = el("div", "thumbwrap");
          const im = el("img", "thumb");
          im.src = "/api/plugins/yuhui/files/" + a.file;
          im.onclick = () => window.open(im.src, "_blank");
          const del = el("button", "thumbdel", "×");
          del.title = "删掉这张图";
          del.onclick = async (ev) => {
            ev.stopPropagation();
            if (!confirm("删掉这张图？")) return;
            try { await post("/attach/remove", { id: a.id }); loadThumbs(); if (onDone) onDone() }
            catch (e) { alert("没删成：" + e.message) }
          };
          wrap.appendChild(im); wrap.appendChild(del);
          thumbBox.appendChild(wrap);
        }
      }).catch(() => { /* 读不到就算了 */ });
  };
  btn.onclick = () => {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "image/*";
    inp.onchange = () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      const img = new Image();
      const url = URL.createObjectURL(f);
      img.onload = () => {
        let w = img.naturalWidth, h = img.naturalHeight;
        let scale = Math.min(1, 720 / Math.max(w, h));
        let dataUrl = "";
        for (let round = 0; round < 6; round++) {
          const cw = Math.max(80, Math.round(w * scale)), ch = Math.max(80, Math.round(h * scale));
          const cv = document.createElement("canvas");
          cv.width = cw; cv.height = ch;
          cv.getContext("2d").drawImage(img, 0, 0, cw, ch);
          dataUrl = cv.toDataURL("image/jpeg", Math.max(0.4, 0.82 - round * 0.08));
          if (dataUrl.length <= 24000) break;
          scale *= 0.78;
        }
        URL.revokeObjectURL(url);
        post("/attach", { owner_type: ownerType, owner_id: String(ownerId), dataUrl, note: "" })
          .then(() => { loadThumbs(); if (onDone) onDone() })
          .catch((e) => alert("没挂上：" + e.message));
      };
      img.onerror = () => { URL.revokeObjectURL(url); alert("这张图读不了") };
      img.src = url;
    };
    inp.click();
  };
  box.appendChild(btn);
  loadThumbs();
  return { btn: box, thumbs: thumbBox };
}

async function renderMem() {
  // 记忆调试器：给一句话，看会想起哪几条
  try {
    const probe = el("div", "form");
    const pin = el("input"); pin.placeholder = "记忆调试器：输入一句话，看会想起哪几条";
    const pbtn = el("button", "mini", "看看");
    const pout = el("div"); pout.className = "note";
    pbtn.onclick = async () => {
      const q = pin.value.trim();
      if (!q) return;
      pbtn.disabled = true;
      try {
        const d = await get("/probe?q=" + encodeURIComponent(q));
        const hits = d.items || [];
        pout.textContent = hits.length
          ? "会想起 " + hits.length + " 条，注入前 3 条：" + hits.slice(0, 3).map((x) => "〔" + x.layer + "〕" + String(x.text).slice(0, 26)).join(" / ")
          : "这条想不起什么（注入就没内容）";
      } catch (e) { pout.textContent = "查不了：" + e.message } finally { pbtn.disabled = false }
    };
    const prow = el("div", "row");
    prow.appendChild(pin); prow.appendChild(pbtn);
    probe.appendChild(prow); probe.appendChild(pout);
    $view.appendChild(probe);
  } catch { /* 调试器挂不上不影响记忆页 */ }

  $view.textContent = "";

  const form = el("div", "form");
  const sel = el("select");
  for (const p of LAYERS) { const o = el("option", "", p[1]); o.value = p[0]; sel.appendChild(o) }
  const txt = el("textarea"); txt.placeholder = "记一条…";
  const row = el("div", "row");
  const w = el("input"); w.type = "number"; w.min = "1"; w.max = "5"; w.value = "3"; w.placeholder = "权重 1-5";
  const btn = el("button", "mini", "记下");
  btn.onclick = async () => {
    if (!txt.value.trim()) return;
    btn.disabled = true;
    try { await post("/add", { layer: sel.value, text: txt.value.trim(), weight: Number(w.value) }); txt.value = ""; await refreshMeta(); render() }
    catch (e) { alert("没写成：" + e.message) }
    finally { btn.disabled = false }
  };
  row.appendChild(w); row.appendChild(btn);
  form.appendChild(sel); form.appendChild(txt); form.appendChild(row);
  $view.appendChild(form);

  // 搜索区：只建一次；搜索只刷列表
  const searchRow = el("div", "row");
  const q = el("input"); q.placeholder = "搜旧事（至少两个字）…"; q.value = qText;
  const searchBtn = el("button", "mini", "搜");
  searchRow.appendChild(q); searchRow.appendChild(searchBtn);
  $view.appendChild(searchRow);

  const chips = el("div", "chips");
  $view.appendChild(chips);

  const sortSel = el("select");
  [["recent","最新"],["weight","重要"],["recalled","常想起"]].forEach((p2) => { const o = el("option", "", p2[1]); o.value = p2[0]; if (sortKey === p2[0]) o.selected = true; sortSel.appendChild(o) });
  $view.appendChild(sortSel);

  const list = el("div"); $view.appendChild(list);

  const drawChips = () => {
    chips.textContent = "";
    const mk = (label, value) => {
      const c = el("button", "chip", label);
      c.dataset.on = value === layer ? "1" : "0";
      c.onclick = () => { layer = value; drawChips(); loadList(0) };
      chips.appendChild(c);
    };
    mk("全部 " + (summary ? summary.active : ""), "");
    for (const l of (summary ? summary.layers : [])) mk(l.label + " " + l.count, l.layer);

    // 第二排：现行 / 常驻 / 归档
    const st = el("div", "chips");
    st.style.marginTop = "6px";
    for (const [k, label] of [["active", "现行"], ["pinned", "常驻"], ["archived", "归档"]]) {
      const c = el("button", "mini", label);
      c.dataset.on = k === memState ? "1" : "0";
      c.onclick = () => { memState = k; drawChips(); loadList(0) };
      st.appendChild(c);
    }
    chips.appendChild(st);
  };

  const loadList = async (offset) => {
    const base = offset || 0;
    if (base === 0) list.textContent = "";
    const p = new URLSearchParams();
    if (layer) p.set("layer", layer);
    if (qText.trim()) p.set("q", qText.trim());
    p.set("state", memState);
    p.set("sort", sortKey);
    p.set("limit", "30");
    if (base) p.set("offset", String(base));
    try {
      const data = await get("/list?" + p.toString());
      if (base === 0 && (!data.items || !data.items.length)) {
        list.appendChild(el("div", "note", qText ? ("没找到「" + qText + "」。") : "这一层还是空的。"));
        return;
      }
      for (const it of data.items) list.appendChild(cardFor(it));
      if (data.more) {
        const more = el("button", "mini", "加载更多");
        more.onclick = () => { more.remove(); loadList(base + 30) };
        list.appendChild(more);
      }
    } catch (e) {
      list.textContent = "";
      list.appendChild(el("div", "err", "读不到：" + e.message));
    }
  };

  const doSearch = () => {
    const v = q.value.trim();
    if (v.length === 1) { alert("一个字太宽，会搜出一堆不相干的。补两个字试试。"); return }
    qText = v;
    loadList(0);
  };
  searchBtn.onclick = doSearch;
  q.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) doSearch() };
  sortSel.onchange = () => { sortKey = sortSel.value; loadList(0) };

  drawChips();
  loadList(0);
}

async function renderAffect() {
  $view.textContent = "";
  // 2026-11-24 复盘后：只记文字（哪一种 + 想干什么 + 为什么），数字作废
  const form = el("div", "form");
  const emo = el("input"); emo.placeholder = "哪一种（喜/怒/哀/惧/羞/愧/羡/厌/爱/平静/说不清）";
  const imp = el("input"); imp.placeholder = "当时想干什么（想躲/想顶回去/想靠近…）";
  const note = el("input"); note.placeholder = "为什么（一句话，具体到事）";
  const save = el("button", "mini", "记一条");
  save.onclick = async () => {
    if (!emo.value.trim() && !note.value.trim()) { alert("至少写一样：哪一种，或为什么"); return }
    save.disabled = true;
    try {
      await post("/feel", { emotion: emo.value.trim(), impulse: imp.value.trim(), note: note.value.trim() });
      renderAffect();
    } catch (e) { alert("没记上：" + e.message) } finally { save.disabled = false }
  };
  form.appendChild(emo); form.appendChild(imp); form.appendChild(note); form.appendChild(save);
  $view.appendChild(form);

  const list = el("div"); $view.appendChild(list);
  try {
    const d = await get("/affect?limit=60");
    if (!d.items || !d.items.length) {
      list.appendChild(el("div", "note", "还没有情绪记录。"));
      return;
    }
    list.appendChild(el("div", "note", "共 " + d.items.length + " 条 · 只记文字，不记分数（那套数字已作废）"));
    for (const it of d.items) {
      const box = el("div", "item");
      const k = el("div", "k");
      let t = ""; try { t = new Date(it.at).toLocaleString("zh-CN", { hour12: false }) } catch (e) { t = "" }
      k.appendChild(el("span", "", (it.emotion || "（没写哪一种）") + (it.impulse ? " · " + it.impulse : "")));
      k.appendChild(el("span", "", t));
      box.appendChild(k);
      if (it.note) box.appendChild(el("div", "x", it.note));
      list.appendChild(box);
    }
  } catch (e) { list.textContent = ""; list.appendChild(el("div", "err", "读不到：" + e.message)) }
}

async function renderUsage() {
  $view.textContent = "";
  let days = 7;
  const head = el("div", "row");
  const mkBtn = (n, label) => {
    const b = el("button", "mini", label);
    b.dataset.on = days === n ? "1" : "0";
    b.onclick = () => { days = n; renderUsage() };
    return b;
  };
  head.appendChild(mkBtn(7, "近 7 天"));
  head.appendChild(mkBtn(30, "近 30 天"));
  $view.appendChild(head);

  const box = el("div"); $view.appendChild(box);
  try {
    const d = await get("/usage?days=" + days);
    const t = d.total || {};
    try {
      const bal = await get("/balance");
      if (bal.ok) {
        const bb = el("div", "item");
        bb.appendChild(el("div", "k")).appendChild(el("span", "", "DeepSeek 余额（实时）"));
        bb.appendChild(el("div", "x", "¥" + Number(bal.balance).toFixed(2) + (bal.toppedUp ? "（充值 " + Number(bal.toppedUp).toFixed(2) + "）" : "")));
        box.appendChild(bb);
      }
    } catch { /* 查不到余额就跳过 */ }
    const line = el("div", "item");
    line.appendChild(el("div", "k")).appendChild(el("span", "", "合计"));
    line.appendChild(el("div", "x",
      "调用 " + (t.count || 0) + " 次" + (t.fail ? "（失败 " + t.fail + "）" : "") +
      " · 输入 " + Math.round((t.in_tok || 0) / 1000) + "k · 输出 " + Math.round((t.out_tok || 0) / 1000) + "k" +
      " · 约 ¥" + Number(t.cost || 0).toFixed(2)));
    box.appendChild(line);

    if (!d.items || !d.items.length) {
      box.appendChild(el("div", "note", "这段时间还没有记录。等日记跑过几天就有了。"));
    } else {
      for (const it of d.items) {
        const row = el("div", "item");
        row.appendChild(el("div", "k")).appendChild(el("span", "", it.feature));
        row.appendChild(el("div", "x",
          it.count + " 次" + (it.fail ? "（失败 " + it.fail + "）" : "") +
          " · 输入 " + Math.round(it.in_tok / 1000) + "k / 输出 " + Math.round(it.out_tok / 1000) + "k" +
          " · ¥" + Number(it.cost).toFixed(3) +
          (it.ms ? " · 平均 " + Math.round(it.ms / it.count / 1000) + " 秒" : "")));
        box.appendChild(row);
      }
    }

    // 单价可改
    // 派活记录：这活给了谁
    try {
      const dp = await get("/dispatch?days=" + days);
      const head2 = el("div", "item");
      head2.appendChild(el("div", "k")).appendChild(el("span", "", "派活记录（" + (dp.count || 0) + " 次）"));
      box.appendChild(head2);
      if (!dp.items || !dp.items.length) {
        box.appendChild(el("div", "note", "这段时间没派过活。"));
      } else {
        for (const it of dp.items) {
          const row2 = el("div", "item");
          const kk = el("div", "k");
          let t2 = ""; try { t2 = new Date(Number(it.at)).toLocaleString("zh-CN", { hour12: false }) } catch (e) { t2 = "" }
          kk.appendChild(el("span", "", (it.tool || '') + (it.model ? " · " + it.model : "")));
          kk.appendChild(el("span", "", t2));
          row2.appendChild(kk);
          const desc = [it.reason, it.summary].filter(Boolean).join(" → ");
          row2.appendChild(el("div", "x", (it.ok ? "" : "（失败）") + (desc || "（没写原因）")));
          box.appendChild(row2);
        }
      }
    } catch { /* 派活表拿不到就算了 */ }

    const pr = el("div", "form");
    const note = el("div", "note", "单价（元 / 百万 token）：输入 " + d.priceIn + "，输出 " + d.priceOut + "。改了重新算账。");
    const rin = el("input"); rin.type = "number"; rin.step = "0.1"; rin.value = String(d.priceIn);
    const rout = el("input"); rout.type = "number"; rout.step = "0.1"; rout.value = String(d.priceOut);
    const save = el("button", "mini", "存下单价");
    save.onclick = async () => {
      save.disabled = true;
      try { await post("/config", { priceIn: Number(rin.value), priceOut: Number(rout.value) }); renderUsage(); }
      catch (e) { alert("没存上：" + e.message) } finally { save.disabled = false }
    };
    const rowP = el("div", "row");
    rowP.appendChild(rin); rowP.appendChild(rout); rowP.appendChild(save);
    pr.appendChild(note); pr.appendChild(rowP);
    $view.appendChild(pr);
  } catch (e) { box.appendChild(el("div", "err", "读不到：" + e.message)) }
}

async function renderDiary() {
  $view.textContent = "";
  const list = el("div"); $view.appendChild(list);
  try {
    const d = await get("/list?layer=diary&limit=60");
    if (!d.items || !d.items.length) {
      list.appendChild(el("div", "note", "还没有日记。每天晚上会写一篇。"));
      return;
    }
    const btn = el("button", "mini", "写今天的");
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        btn.textContent = "写好了，刷新看";
      } finally { btn.disabled = false }
    };
    list.appendChild(btn);
    // 梦里做了什么
    try {
      const dm = await get("/dreams?limit=5");
      if (dm.items && dm.items.length) {
        const box2 = el("div", "item");
        box2.appendChild(el("div", "k")).appendChild(el("span", "", "梦里做了什么"));
        const lines = dm.items.map((x) => {
          let t2 = ""; try { t2 = new Date(Number(x.at)).toLocaleString("zh-CN", { hour12: false }) } catch (e) { t2 = "" }
          const bits = [];
          if (x.replayed) bits.push("重放 " + x.replayed + " 条");
          if (x.merged) bits.push("巩固 " + x.merged + " 条");
          if (x.pruned) bits.push("修剪 " + x.pruned + " 条");
          if (x.decayed) bits.push("降权 " + x.decayed + " 条");
          return t2 + " · " + (bits.join("、") || "没做什么");
        }).join("；");
        box2.appendChild(el("div", "x", lines));
        list.appendChild(box2);
      }
    } catch { /* 忽略 */ }
    for (const it of d.items) {
      let day = ""; try { day = new Date(Number(it.created) + 8 * 3600 * 1000).toISOString().slice(0, 10) } catch (e) { day = "" }
      const box = el("div", "item");
      box.appendChild(el("div", "k")).appendChild(el("span", "", day));
      box.appendChild(el("div", "x", it.text));
      try {
        const ab = attachBlock("memory", it.id);
        box.appendChild(ab.btn);
        box.appendChild(ab.thumbs);
      } catch { /* 忽略 */ }
      list.appendChild(box);
    }
  } catch (e) { list.appendChild(el("div", "err", "读不到：" + e.message)) }
}

async function renderTurns() {
  $view.textContent = "";
  // 输入框和列表各建一次；搜索只刷列表，不重建输入框（否则第二次输入就断了）
  const row = el("div", "row");
  const q = el("input"); q.placeholder = "搜原文…"; q.value = turnQ;
  const searchBtn = el("button", "mini", "搜");
  row.appendChild(q); row.appendChild(searchBtn);
  $view.appendChild(row);

  const sessSel = el("select");
  const optAll = el("option", "", "全部会话"); optAll.value = "";
  sessSel.appendChild(optAll);
  $view.appendChild(sessSel);

  // 日期范围 + 谁说的
  const filt = el("div", "row");
  const dFrom = el("input"); dFrom.type = "date"; dFrom.title = "从哪天（含）";
  const dTo = el("input"); dTo.type = "date"; dTo.title = "到哪天（含）";
  const roleSel = el("select");
  for (const [val, label] of [["", "谁说的：全部"], ["user", "只主人说"], ["assistant", "只我说"]]) {
    const o = el("option", "", label); o.value = val; roleSel.appendChild(o);
  }
  const applyBtn = el("button", "mini", "筛");
  filt.appendChild(dFrom); filt.appendChild(dTo); filt.appendChild(roleSel); filt.appendChild(applyBtn);
  $view.appendChild(filt);

  const list = el("div"); $view.appendChild(list);

  const loadList = async (offset) => {
    const base = offset || 0;
    if (base === 0) list.textContent = "";
    const p = new URLSearchParams();
    const kw = q.value.trim();
    turnQ = kw;
    turnSession = sessSel.value;
    if (kw) p.set("q", kw);
    if (turnSession) p.set("session", turnSession);
    if (dFrom.value) p.set("from", dFrom.value);
    if (dTo.value) p.set("to", dTo.value);
    if (roleSel.value) p.set("role", roleSel.value);
    p.set("limit", "30");
    if (base) p.set("offset", String(base));
    try {
      const d = await get((kw ? "/turns/search?" : "/turns?") + p.toString());
      if (base === 0 && (!d.items || !d.items.length)) {
        list.appendChild(el("div", "note", kw ? ("没找到「" + kw + "」。") : "还没落原文。"));
        return;
      }
      for (const it of d.items) {
        const box = el("div", "item");
        const k = el("div", "k");
        k.appendChild(el("span", "", (it.role === "user" ? (summary && summary.owner ? summary.owner : "对方") : (summary && summary.assistant ? summary.assistant : "我")) + (it.title ? " · " + it.title : "") + (it.hit === "title" ? "（标题命中）" : "")));
        let t = ""; try { t = new Date(it.at).toLocaleString("zh-CN", { hour12: false }) } catch (e) { t = "" }
        if (it.at_source === "est") t = t + " · 估";
        k.appendChild(el("span", "", t));
        box.appendChild(k);
        box.appendChild(el("div", "x", it.text));
        list.appendChild(box);
      }
      if (d.more) {
        const more = el("button", "mini", "加载更多");
        more.onclick = () => { more.remove(); loadList(base + 30) };
        list.appendChild(more);
      }
    } catch (e) {
      list.textContent = "";
      list.appendChild(el("div", "err", "读不到：" + e.message));
    }
  };

  searchBtn.onclick = () => loadList(0);
  q.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) loadList(0) };
  sessSel.onchange = () => loadList(0);
  applyBtn.onclick = () => loadList(0);
  roleSel.onchange = () => loadList(0);
  dFrom.onchange = () => loadList(0);
  dTo.onchange = () => loadList(0);

  try {
    const sess = await get("/sessions");
    for (const s2 of (sess.items || [])) {
      const d1 = new Date(Number(s2.first) + 8 * 3600 * 1000).toISOString().slice(5, 10).replace("-", "/");
      const d2 = new Date(Number(s2.last) + 8 * 3600 * 1000).toISOString().slice(5, 10).replace("-", "/");
      const o = el("option", "", d1 + " → " + d2 + " · " + s2.c + " 条");
      o.value = s2.session;
      if (s2.session === turnSession) o.selected = true;
      sessSel.appendChild(o);
    }
  } catch (e) { /* 会话列表拿不到就不筛 */ }

  loadList(0);
}

async function renderLoop() {
  $view.textContent = "";
  const form = el("div", "form");
  const who = el("select");
  const o1 = el("option", "", "等我"); o1.value = "me";
  const o2 = el("option", "", "等她"); o2.value = "her";
  who.appendChild(o1); who.appendChild(o2);
  const what = el("input"); what.placeholder = "答应过还没做的事…";
  const add = el("button", "mini", "挂上");
  add.onclick = async () => {
    if (!what.value.trim()) return;
    try { await post("/loop/add", { who: who.value, what: what.value.trim() }); what.value = ""; await refreshMeta(); render() }
    catch (e) { alert("没挂上：" + e.message) }
  };
  form.appendChild(who); form.appendChild(what); form.appendChild(add);
  $view.appendChild(form);

  try {
    const d = await get("/loops");
    if (!d.items.length) { $view.appendChild(el("div", "note", "没有未结的悬案。")); return }
    for (const it of d.items) {
      const box = el("div", "item");
      const k = el("div", "k");
      k.appendChild(el("span", "", (it.who === "her" ? "等她" : "等我") + " · id " + it.id));
      k.appendChild(el("span", "", fmt(it.created) + (it.due ? " · " + it.due : "")));
      box.appendChild(k);
      box.appendChild(el("div", "x", it.what));
      const act = el("div", "act");
      try {
        const ab = attachBlock("loop", it.id);
        box.appendChild(ab.btn);
        box.appendChild(ab.thumbs);
      } catch { /* 挂图失败不影响悬案 */ }

      const btnEdit = el("button", "mini", "改");
      btnEdit.onclick = async () => {
        const next = prompt("改成什么？", it.text);
        if (next === null) return;
        if (!next.trim()) { alert("不能改成空的"); return }
        try { await post("/edit", { id: it.id, text: next.trim() }); await refreshMeta(); loadList(0) }
        catch (e) { alert("没改成：" + e.message) }
      };
      act.appendChild(btnEdit);
      const dueBtn = el("button", "mini", "改期限");
      dueBtn.onclick = async () => {
        const next = prompt("期限（写日期或一句话，留空=清掉）", it.due || "");
        if (next === null) return;
        try { await post("/loop/due", { id: it.id, due: String(next).trim() }); render() }
        catch (e) { alert("没改成：" + e.message) }
      };
      act.appendChild(dueBtn);
      const done = el("button", "mini", "结了");
      done.onclick = async () => {
        try { await post("/loop/close", { id: it.id }); await refreshMeta(); render() }
        catch (e) { alert("没结成：" + e.message) }
      };
      act.appendChild(done); box.appendChild(act);
      $view.appendChild(box);
    }
  } catch (e) { errBox(e) }
}

async function renderDay() {
  $view.textContent = "";
  const form = el("div", "form");
  const date = el("input"); date.type = "date"; date.value = today();
  const l1 = el("input"); l1.placeholder = "第一行";
  const l2 = el("input"); l2.placeholder = "第二行（可空）";
  const l3 = el("input"); l3.placeholder = "第三行（可空）";
  const save = el("button", "mini", "记下这一天");
  // 选到哪天就把那天已有的内容带进来，避免一存就覆盖
  const fillFromDay = async () => {
    const [a, b, c] = [l1, l2, l3];
    a.value = ""; b.value = ""; c.value = "";
    save.textContent = "记下这一天";
    if (!date.value) return;
    try {
      const d0 = await get("/day?date=" + encodeURIComponent(date.value));
      const ls = d0.lines || [];
      if (ls.length) {
        a.value = ls[0] || ""; b.value = ls[1] || ""; c.value = ls[2] || "";
        save.textContent = "更新这一天";
      }
    } catch { /* 读不到就当新的一天 */ }
  };
  date.onchange = fillFromDay;
  save.onclick = async () => {
    const lines = [l1.value, l2.value, l3.value].map((x) => x.trim()).filter(Boolean);
    if (!lines.length) return;
    try { await post("/day/set", { date: date.value.trim(), lines }); l1.value = l2.value = l3.value = ""; await refreshMeta(); render() }
    catch (e) { alert("没记上：" + e.message) }
  };
  form.appendChild(date); form.appendChild(l1); form.appendChild(l2); form.appendChild(l3); form.appendChild(save);
  $view.appendChild(form);
  fillFromDay();

  try {
    const d = await get("/days");
    if (!d.items.length) { $view.appendChild(el("div", "note", "时间轴还是空的。")); return }
    for (const it of d.items) {
      const box = el("div", "item");
      box.appendChild(el("div", "k")).appendChild(el("span", "", it.date));
      for (const line of it.lines) box.appendChild(el("div", "x", "· " + line));
      $view.appendChild(box);
    }
  } catch (e) { errBox(e) }
}

async function renderPerson() {
  $view.textContent = "";
  try {
    const d = await get("/person");
    if (!d.items.length) { $view.appendChild(el("div", "note", "还没有人物记录。")); return }
    for (const p of d.items) {
      const box = el("div", "item");
      box.appendChild(el("div", "k")).appendChild(el("span", "", "id " + p.id));
      box.appendChild(el("div", "x", (p.display_name || p.id) + " · 初识 " + fmt(p.first_seen) + " · 最近 " + fmt(p.last_seen)));
      const act = el("div", "act");
      const rename = el("button", "mini", "改名");
      rename.onclick = async () => {
        const next = prompt("叫什么？", p.display_name || p.id);
        if (!next || !next.trim()) return;
        try { await post("/person/rename", { id: p.id, name: next.trim() }); render() }
        catch (e) { alert("没改成：" + e.message) }
      };
      act.appendChild(rename); box.appendChild(act);
      try {
        const ab = attachBlock("person", p.id, render);
        box.appendChild(ab.btn);
        box.appendChild(ab.thumbs);
      } catch { /* 挂不了图也不该把整页弄挂 */ }

      // 印象：我对这个人的看法（可改口）
      const impBox = el("div", "imp");
      const impTitle = el("div", "note", "我对她的印象");
      impBox.appendChild(impTitle);
      try {
        const im = await get("/impressions?person=" + encodeURIComponent(p.id));
        if (!im.items || !im.items.length) {
          impBox.appendChild(el("div", "note", "（还没有。印象不是事实，是我自己的看法。）"));
        } else {
          for (const it of im.items) {
            const line = el("div", "imp-item");
            const t = el("div", "x", String(it.text));
            t.onclick = async () => {
              const next = prompt("改成什么？", it.text);
              if (next === null || !next.trim()) return;
              try { await post("/impression/revise", { id: it.id, text: next.trim() }); render() }
              catch (e) { alert("没改成：" + e.message) }
            };
            line.appendChild(t);
            impBox.appendChild(line);
          }
        }
      } catch (e) { impBox.appendChild(el("div", "err", "读不到印象：" + e.message)) }
      const addImp = el("button", "mini", "记一条印象");
      addImp.onclick = async () => {
        const t = prompt("对她，你现在的看法是？");
        if (!t || !t.trim()) return;
        try { await post("/impression/add", { person: p.id, text: t.trim() }); render() }
        catch (e) { alert("没记上：" + e.message) }
      };
      impBox.appendChild(addImp);
      box.appendChild(impBox);
      $view.appendChild(box);
    }
  } catch (e) { errBox(e) }
}

let aboutTab = "overview";

async function renderAbout() {
  $view.textContent = "";

  const seg = el("div", "chips");
  const mk = (k, label) => {
    const b = el("button", "chip", label);
    b.dataset.on = aboutTab === k ? "1" : "0";
    b.onclick = () => { aboutTab = k; renderAbout() };
    seg.appendChild(b);
  };
  mk("overview", "概览"); mk("now", "当场记"); mk("config", "设置"); mk("log", "日志"); mk("version", "版本");
  $view.appendChild(seg);

  if (aboutTab === "overview") {
    try {
      const st = await get("/stats");
      const rows = [
        ["库文件", st.dbFile],
        ["库大小", kb(st.dbBytes)],
        ["记忆条数", (summary ? summary.active : "?") + " 现行 / " + (summary ? summary.total : "?") + " 共"],
        ["悬案", String(summary ? summary.loops : "?")],
        ["时间轴", (summary ? summary.days : "?") + " 天"],
        ["被想起总次数", String(st.recallTotal)],
      ];
      for (const p of rows) {
        const r = el("div", "rowline");
        r.appendChild(el("span", "", p[0]));
        r.appendChild(el("span", "", p[1]));
        $view.appendChild(r);
      }
      $view.appendChild(el("div", "note", "状态分布：" + (st.byStatus || []).map((x) => x.status + " " + x.c).join(" · ")));

      // 此刻的我：逐日变化
      try {
        const sh = await get("/state/history");
        if (sh.items && sh.items.length) {
          const box = el("div", "item");
          box.appendChild(el("div", "k", "此刻的我 ｜ 最近 " + sh.items.length + " 天"));
          for (const it of sh.items) {
            const one = el("div", "note", it.date + "　" + (it.lines[0] || ""));
            box.appendChild(one);
          }
          const more = el("button", "mini", "展开最近一天");
          let open = false;
          const detail = el("div");
          detail.style.display = "none";
          more.onclick = () => {
            open = !open;
            detail.textContent = "";
            if (open) for (const l of (sh.items[0].lines || [])) detail.appendChild(el("div", "x", "· " + l));
            detail.style.display = open ? "block" : "none";
            more.textContent = open ? "收起" : "展开最近一天";
          };
          box.appendChild(more);
          box.appendChild(detail);
          $view.appendChild(box);
        }
      } catch (e) { /* 拿不到不画 */ }

      // 交接卡：复制给别的 AI（豆包/Gemini/ChatGPT）用
      const hb = el("button", "mini", "生成交接卡（给别的 AI）");
      const hout = el("textarea");
      hout.style.width = "100%";
      hout.style.minHeight = "150px";
      hout.style.display = "none";
      hb.onclick = async () => {
        hb.disabled = true;
        try {
          const r = await get("/handoff?turns=20");
          hout.value = r.text;
          hout.style.display = "block";
          hout.select();
          hb.textContent = "已生成，长按复制";
        } catch (e) { hb.textContent = "失败：" + e.message } finally { hb.disabled = false }
      };
      $view.appendChild(hb);
      $view.appendChild(hout);
      const row = el("div", "row");
      const exp = el("button", "mini", "导出备份");
      exp.onclick = () => { window.open("/api/plugins/yuhui/export", "_blank") };
      const chk = el("button", "mini", "体检");
      chk.onclick = async () => {
        chk.disabled = true;
        try {
          const p = await get("/health");
          alert("体检结果：" + JSON.stringify(p).slice(0, 800));
        } catch (e) { alert("体检失败：" + e.message) } finally { chk.disabled = false }
      };
      row.appendChild(exp); row.appendChild(chk);
      $view.appendChild(row);
    } catch (e) { $view.appendChild(el("div", "err", "读不到：" + e.message)) }
    return;
  }

  if (aboutTab === "now") {
    const st = await get("/stats").catch(() => ({}));
    const row = el("div", "row");
    const btn = el("button", "mini", st.hookOn ? "关掉当场记" : "开启当场记");
    btn.onclick = async () => {
      btn.disabled = true;
      try { await post("/hook", { on: !st.hookOn }); renderAbout() }
      catch (e) { alert("没切成功：" + e.message) } finally { btn.disabled = false }
    };
    row.appendChild(btn);
    row.appendChild(el("span", "note", st.hookOn ? "正在当场记（写进 chat_now）" : "现在是每分钟补记"));
    $view.appendChild(row);

    const cn = await get("/chat-now?limit=12").catch(() => ({ items: [] }));
    if (!cn.items || !cn.items.length) {
      $view.appendChild(el("div", "note", "还没有记录。开启后聊两句就会出现在这里。"));
      return;
    }
    for (const it of cn.items) {
      const box = el("div", "item");
      const k = el("div", "k");
      let t = ""; try { t = new Date(it.at).toLocaleString("zh-CN", { hour12: false }) } catch (e) { t = "" }
      k.appendChild(el("span", "", it.role === "user" ? (summary && summary.owner ? summary.owner : "对方") : (summary && summary.assistant ? summary.assistant : "我")));
      k.appendChild(el("span", "", t));
      box.appendChild(k);
      box.appendChild(el("div", "x", String(it.text).slice(0, 160)));
      $view.appendChild(box);
    }
    return;
  }

  if (aboutTab === "config") {
    try {
      const c = await get("/config");
      const mkRow = (label, desc, control) => {
        const row = el("div", "row");
        const left = el("div");
        left.appendChild(el("div", "", label));
        left.appendChild(el("div", "note", desc));
        row.appendChild(left);
        row.appendChild(control);
        $view.appendChild(row);
      };
      const mkSwitch = (on, onchange) => {
        const b = el("button", "mini", on ? "开着 · 点一下关" : "关着 · 点一下开");
        b.onclick = async () => { b.disabled = true; try { await onchange(!on) } catch (e) { alert(String(e.message || e)) } finally { b.disabled = false } };
        return b;
      };
      mkRow("自动注入", "每轮把最相关的 3 条记忆塞进上下文；关了就不塞", mkSwitch(c.injectOn, async (v) => { await post("/config", { injectOn: v }); renderAbout() }));
      mkRow("当场记", "钩子直接记录每句话与真实时间；关了改走每分钟采集", mkSwitch(c.hookOn, async (v) => { await post("/hook", { on: v }); renderAbout() }));
      mkRow("每晚重画渔火", "做梦之后自动重画记忆图；关掉就要手动跑生成器", mkSwitch(c.firelightAuto, async (v) => { await post("/config", { firelightAuto: v }); renderAbout() }));

      const keepRow = el("div", "row");
      const keepLabel = el("div");
      keepLabel.appendChild(el("div", "", "备份份数"));
      keepLabel.appendChild(el("div", "note", "自动备份保留几份，多了自动删旧的（2-20）"));
      const keepInput = el("input");
      keepInput.type = "number"; keepInput.min = "2"; keepInput.max = "20"; keepInput.value = String(c.backupKeep || 5);
      keepInput.style.width = "72px";
      const keepBtn = el("button", "mini", "存下");
      keepBtn.onclick = async () => {
        keepBtn.disabled = true;
        try { await post("/config", { backupKeep: Number(keepInput.value) }); alert("存下了，下次备份按这个留"); }
        catch (e) { alert("没存上：" + e.message) } finally { keepBtn.disabled = false }
      };
      const keepWrap = el("div", "row");
      keepWrap.appendChild(keepInput); keepWrap.appendChild(keepBtn);
      keepRow.appendChild(keepLabel); keepRow.appendChild(keepWrap);
      $view.appendChild(keepRow);
    } catch (e) { $view.appendChild(el("div", "err", "读不到配置：" + e.message)) }
    return;
  }

  if (aboutTab === "log") {
    try {
      const d = await get("/log");
      for (const line of (d.lines || [])) {
        const box = el("div", "item");
        box.appendChild(el("div", "x", line));
        $view.appendChild(box);
      }
    } catch (e) { $view.appendChild(el("div", "err", "读不到：" + e.message)) }
    return;
  }

  try {
    const v = await get("/version");
    const r = el("div", "rowline");
    r.appendChild(el("span", "", "鱼洄版本"));
    r.appendChild(el("span", "", "v" + v.version));
    $view.appendChild(r);
    $view.appendChild(el("div", "note", "最近更新"));
    const box = el("div", "item");
    const x = el("div", "x");
    x.textContent = (v.changelog || []).join(" ／ ");
    box.appendChild(x);
    $view.appendChild(box);
  } catch (e) { $view.appendChild(el("div", "err", "读不到：" + e.message)) }
}



async function showNear(q) {
  const box = el("div", "item");
  box.appendChild(el("div", "k", "「" + q + "」差一点想起的"));
  $view.insertBefore(box, $view.firstChild.nextSibling);
  try {
    const d = await get("/diag/near?q=" + encodeURIComponent(q));
    if (!d.near.length) { box.appendChild(el("div", "note", "一个字都不沾——这句是真新的。")); return }
    for (const n of d.near) {
      const line = el("div", "x", "· [" + n.layer + " " + n.id + "] 盖住 " + Math.round(n.covQ * 100) + "% ｜ " + n.text);
      line.style.cursor = "pointer";
      line.title = "共同的字：" + n.shared;
      line.onclick = () => alert("共同的字：" + (n.shared || "无"));
      box.appendChild(line);
    }
    box.appendChild(el("div", "note", "盖住=这句里多少字在那条记忆里出现过；点一行看共同的字"));
  } catch (e) { box.appendChild(el("div", "err", "查不到：" + e.message)) }
}

async function renderDiag() {
  $view.textContent = "";
  try {
    const d = await get("/diag/report");
    // 两个“有没有在干活”的窗户：备份、渔火
    const alive = el("div", "item");
    const b = d.backup || {}, f = d.firelight || {};
    const fmtT = (ms) => {
      if (!ms) return "无";
      const d = new Date(ms);
      const p2 = (n) => String(n).padStart(2, "0");
      return p2(d.getMonth() + 1) + "-" + p2(d.getDate()) + " " + p2(d.getHours()) + ":" + p2(d.getMinutes());
    };
    const bkLine = el("div", "k", "备份 " + (b.count || 0) + " 份 ｜ 最新 " + fmtT(b.lastAt) + (b.lastSize ? " ｜ " + (b.lastSize / 1048576).toFixed(1) + " MB" : "") + (b.stale ? "　⚠️ " + (b.hoursAgo ?? "?") + " 小时没备了" : ""));
    if (b.stale) { bkLine.style.color = "#ff9d7a"; }
    alive.appendChild(bkLine);
    alive.appendChild(el("div", "k", "渔火 ｜ 上次重画 " + fmtT(f.at) + (f.nodes ? " ｜ " + f.nodes + " 颗" : "")));
    $view.appendChild(alive);

    // 常驻清单：谁在每轮都被带进上下文
    const pinBox = el("div", "item");
    pinBox.appendChild(el("div", "k", "常驻 " + (d.pinned || []).length + " 条（每轮都带进上下文）"));
    if (!(d.pinned || []).length) pinBox.appendChild(el("div", "note", "还没有常驻。冷记忆里点「设为常驻」就会出现在这儿。"));
    for (const pn of (d.pinned || [])) {
      const when = (() => {
        if (!pn.created) return "";
        const d = new Date(pn.created);
        const p2 = (n) => String(n).padStart(2, "0");
        return p2(d.getMonth() + 1) + "-" + p2(d.getDate());
      })();
      const row = el("div", "x", "[" + pn.layer + " " + pn.id + (when ? " · " + when : "") + "] " + pn.text);
      const un = el("button", "mini", "取消");
      un.onclick = async () => {
        un.disabled = true;
        try { await post("/pin", { id: pn.id, on: false }); un.textContent = "已取消"; }
        catch (e) { un.textContent = "失败"; un.disabled = false }
      };
      row.appendChild(document.createTextNode(" "));
      row.appendChild(un);
      pinBox.appendChild(row);
    }
    $view.appendChild(pinBox);

    $view.appendChild(el("div", "note", "最近 7 天的注入"));
    const box = el("div", "item");
    const i = d.inject;
    box.appendChild(el("div", "k", "命中 " + i.hit + " ／ 空 " + i.empty + " ／ 共 " + i.total + (i.rate === null ? "" : "　命中率 " + Math.round(i.rate * 100) + "%")));
    if (i.empties.length) {
      box.appendChild(el("div", "note", "这句没想起任何东西（点一下看它差一点匹配到什么）"));
      for (const e of i.empties) {
        const b = el("button", "mini", "· " + e.query);
        b.style.display = "block";
        b.style.textAlign = "left";
        b.onclick = () => showNear(e.query);
        box.appendChild(b);
      }
    }
    $view.appendChild(box);

    const c = d.cold;
    $view.appendChild(el("div", "note", "冷记忆（满 10 天、从没被一起想起过）：" + c.count + " 条"));
    if (c.count) {
      const cb = el("div", "item");
      cb.appendChild(el("div", "k", Object.entries(c.byLayer).map(([k, v]) => k + " " + v).join("　")));
      for (const s2 of c.samples) {
        const row = el("div", "x", "· [" + s2.layer + " " + s2.id + "] " + s2.text);
        const pin = el("button", "mini", "设为常驻");
        pin.onclick = async () => {
          pin.disabled = true;
          try {
            await post("/pin", { id: s2.id, on: true });
            pin.textContent = "已常驻";
          } catch (e) { pin.textContent = "失败：" + e.message; pin.disabled = false }
        };
        row.appendChild(document.createTextNode(" "));
        row.appendChild(pin);
        cb.appendChild(row);
      }
      $view.appendChild(cb);
    }

    if (d.growth.length) {
      $view.appendChild(el("div", "note", "近两周每天新增"));
      const gb = el("div", "item");
      gb.appendChild(el("div", "x", d.growth.map((g) => g.d.slice(5) + " " + g.c).join("　")));
      $view.appendChild(gb);
    }

    // 今天注入了几次（含被去重省下的）
    if (d.injectStats) {
      const st = d.injectStats;
      const by = st.by || {};
      const ib = el("div", "item");
      ib.appendChild(el("div", "k", "今天的注入 ｜ " + st.today + " 次（去重省下 " + (st.dup || 0) + " 次）"));
      ib.appendChild(el("div", "note", "命中 " + (by.hit || 0) + " · 兜底 " + (by.tag || 0) + " · 常驻 " + (by.pinned || 0) + " · 全带 " + (by.context || 0) + " · 接力 " + (by.handoff || 0) + " · 空 " + (by.empty || 0)));
      $view.appendChild(ib);
    }

    // 词表候选（模型每周抽的）
    if (d.vocab && d.vocab.words) {
      const vb = el("div", "item");
      vb.appendChild(el("div", "k", "词表候选 ｜ " + (d.vocab.at || "").slice(0, 10) + " 抽的 " + (d.vocab.days || 7) + " 天"));
      let any = false;
      for (const [tag, ws] of Object.entries(d.vocab.words)) {
        if (!ws || !ws.length) continue;
        any = true;
        const row = el("div", "x", tag + "：" + ws.join("　"));
        const use = el("button", "mini", "并入");
        use.onclick = async () => {
          use.disabled = true;
          try {
            const r = await post("/vocab/add", { tag, words: ws });
            use.textContent = "已并入 " + ((r.words || []).length);
          } catch (e) { use.textContent = "失败"; use.disabled = false }
        };
        row.appendChild(document.createTextNode(" "));
        row.appendChild(use);
        vb.appendChild(row);
      }
      if (!any) vb.appendChild(el("div", "note", "这周没抽出新词"));
      $view.appendChild(vb);
    }

    if (d.dup.length) {
      $view.appendChild(el("div", "note", "疑似重复（同层前 12 字相同）"));
      const db2 = el("div", "item");
      for (const x of d.dup) db2.appendChild(el("div", "x", "· [" + x.layer + "] " + x.head + "… ×" + x.c + "（id " + x.ids + "）"));
      $view.appendChild(db2);
    }
  } catch (e) { $view.appendChild(el("div", "err", "读不到：" + e.message)) }
}

async function render() {
  if (!loaded) return;
  if (tab === "mem") return renderMem();
  if (tab === "turns") return renderTurns();
  if (tab === "diary") return renderDiary();
  if (tab === "usage") return renderUsage();
  if (tab === "affect") return renderAffect();
  if (tab === "loop") return renderLoop();
  if (tab === "day") return renderDay();
  if (tab === "person") return renderPerson();
  if (tab === "diag") return renderDiag();
  return renderAbout();
}

(async () => {
  drawBar();
  await refreshMeta();
  loaded = true;
  // 从渔火点进来会带 ?id=123：直接跳到那张卡
  const wantId = new URLSearchParams(location.search).get("id");
  if (wantId) tab = "mem";
  await render();
  if (wantId) {
    // 不管分页：直接把这一条取出来放在最上面
    const id = wantId.replace(/[^0-9]/g, "");
    try {
      const it = await get("/item?id=" + id);
      const head = el("div", "item");
      head.style.outline = "2px solid #c98a3c";
      head.style.outlineOffset = "2px";
      head.appendChild(el("div", "k", "从渔火点过来 · " + (it.layer || "") + " · id " + it.id));
      if (it.status && it.status !== "active") head.appendChild(el("div", "note", "这条已作废（" + it.status + "）"));
      head.appendChild(el("div", "x", it.text));
      $view.insertBefore(head, $view.firstChild);
      head.scrollIntoView({ block: "start" });
    } catch (e) {
      $view.insertBefore(el("div", "note", "没找到 id " + id + "：" + e.message), $view.firstChild);
    }
  }
})();
</script></body></html>`

export function renderPage() {
  return PAGE_HTML
}
