/**
 * 渔火 · 生成器
 *
 * 从鱼洄的库里读出记忆，连成一张图，写成一个自包含的 HTML（数据内嵌，双击就能看）。
 * 边有三种：同标签（tag）、同一天（day）、同一个人（person）。
 *
 * 用法：node gen-firelight.mjs [输出路径]
 */

import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const DB = join(HOME, 'yuhui', 'yuhui.db')
function outPath() {
  if (process.argv[2]) return process.argv[2]
  try {
    const cfg = JSON.parse(readFileSync(join(HOME, 'yuhui', 'config.json'), 'utf8'))
    if (cfg.firelightPath) return String(cfg.firelightPath)
  } catch { /* 没配就走默认 */ }
  return join(HOME, 'yuhui', 'firelight.html')
}
const OUT = outPath()

const db = new DatabaseSync(DB, { readOnly: true })

// 中心点：可以在 ~/.dsh/yuhui/anchor.json 里指定（{id: 数字} 或 {text: "片段"}）
function loadAnchor(rows) {
  try {
    const cfg = JSON.parse(readFileSync(join(HOME, 'yuhui', 'anchor.json'), 'utf8'))
    if (cfg.id) {
      const hit = rows.find((r) => Number(r.id) === Number(cfg.id))
      if (hit) return { ...hit, why: cfg.note || '指定' }
    }
    if (cfg.text) {
      const hit = rows.find((r) => String(r.text).includes(String(cfg.text)))
      if (hit) return { ...hit, why: cfg.note || '指定' }
    }
  } catch { /* 没配过 */ }
  const first = [...rows].sort((a, b) => Number(a.created) - Number(b.created))[0]
  return first ? { ...first, why: '最早的一条' } : null
}

const rows = db.prepare(`
  SELECT id, layer, tags, person_id, created, weight, recall_count, substr(text,1,160) AS text
  FROM memory
  WHERE status='active' AND valid_to=0 AND archived_at=0
  ORDER BY weight DESC, created DESC
  LIMIT 400
`).all()

const nodes = rows.map((r) => ({
  id: 'm' + r.id,
  layer: r.layer,
  tags: String(r.tags || '').split(',').filter(Boolean),
  person: r.person_id || '',
  created: Number(r.created),
  weight: Number(r.weight) || 3,
  rc: Number(r.recall_count) || 0,
  label: String(r.text || '').replace(/\s+/g, ' ').slice(0, 44),
  day: new Date(Number(r.created) + 8 * 3600 * 1000).toISOString().slice(0, 10),
  full: String(r.text || '').replace(/\s+/g, ' ').slice(0, 240),
}))

const edges = []
const seen = new Map()
const add = (a, b, type, w = 1) => {
  if (a === b) return
  const k = type + ':' + [a, b].sort().join('-')
  if (seen.has(k)) { const e = seen.get(k); e.w = Math.min(3, e.w + 0.35); return }
  const e = { a, b, type, w }
  seen.set(k, e)
  edges.push(e)
}

const byTag = {}
for (const n of nodes) for (const t of n.tags) (byTag[t] || (byTag[t] = [])).push(n.id)
for (const ids of Object.values(byTag)) {
  const use = ids.slice(0, 12)
  for (let i = 1; i < use.length; i++) add(use[0], use[i], 'tag')
}

const byDay = {}
for (const n of nodes) {
  const d = new Date(n.created + 8 * 3600 * 1000).toISOString().slice(0, 10)
  ;(byDay[d] || (byDay[d] = [])).push(n)
}
for (const list of Object.values(byDay)) {
  list.sort((a, b) => a.created - b.created)
  for (let i = 1; i < list.length; i++) add(list[i - 1].id, list[i].id, 'day')
}

const byPerson = {}
for (const n of nodes) if (n.person) (byPerson[n.person] || (byPerson[n.person] = [])).push(n.id)
for (const ids of Object.values(byPerson)) {
  const use = ids.slice(0, 14)
  for (let i = 1; i < use.length; i++) add(use[0], use[i], 'person')
}

// 真正被一起想到过的连接（检索命中的），权重最实
try {
  const links = db.prepare('SELECT a, b, w FROM link ORDER BY w DESC LIMIT 2000').all()
  const has = new Set(nodes.map((n) => n.id))
  for (const l of links) {
    const A = 'm' + l.a, B = 'm' + l.b
    if (!has.has(A) || !has.has(B)) continue
    add(A, B, 'used', Math.min(4, 1 + Number(l.w || 1) * 0.5))
  }
} catch (e) { console.error('[link] 跳过：' + (e && e.message)) }

// 冷热：被想起过几次（rc）+ 参与过多少条「一起想到」的边（used），越热越亮
try {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  for (const n of nodes) n.heat = Number(n.rc) || 0
  for (const e of edges) {
    if (e.type !== 'used') continue
    const w = Number(e.w) || 1
    if (byId.has(e.a)) byId.get(e.a).heat = (byId.get(e.a).heat || 0) + w
    if (byId.has(e.b)) byId.get(e.b).heat = (byId.get(e.b).heat || 0) + w
  }
  for (const n of nodes) n.heat = Number((Math.min(6, n.heat || 0)).toFixed(2))
} catch (e) { console.error('[heat] 跳过：' + (e && e.message)) }

// 最近几次检索命中的 id（注入日志），用来画“这次想到的那一串”
let recentPaths = []
try {
  const rows = db.prepare("SELECT ids, at FROM inject_log WHERE kind='hit' AND ids != '' ORDER BY at DESC LIMIT 12").all()
  recentPaths = rows.map((r) => String(r.ids).split(',').map((x) => 'm' + Number(x)).filter((x) => x !== 'mNaN'))
    .filter((p) => p.length >= 2)
} catch { recentPaths = [] }


// ---------- 布局（在生成时就算好，页面只负责投影，便于验证） ----------
function layoutServer(nodes, edges, anchor) {
  // 涟漪 + 旋臂：
  //   半径 = 距中心那一刻的时间差（同一圈=时间相近）
  //   角度 = 主题（每条臂一个主题），主题越多臂越多
  //   低权重旧记录 = 尘埃，不跟臂，随机漂
  const LAYER_CN = { fact: '事实', event: '事件', situation: '处境', profile: '画像', self: '自我', diary: '日记' }
  // 小主题合并：同类的并成一条臂，免得「其他」堆一大堆零碎
  const ALIAS = {
    称呼: '关系', 脾气: '关系', 童年: '关系', 印象: '关系', 关系: '关系',
    学习: '学到的', 教训: '学到的', 用户教的: '学到的',
    自我: '自己', 情绪: '自己',
  }
  const mainTag = (n) => {
    const t = (n.tags || []).filter((x) => !['自动', '合并', '合集', '情节', '重放', '巩固'].includes(x))
    const first = t[0] || LAYER_CN[n.layer] || n.layer || '其他'
    if (first === '日记') return '自己'   // 「日记」是层不是主题，并进「自己」
    return ALIAS[first] || first
  }
  const t0 = anchor ? Number(anchor.created) : Math.min(...nodes.map((n) => n.created))
  let maxDt = 1
  for (const n of nodes) maxDt = Math.max(maxDt, Math.abs(Number(n.created) - t0))

  // 主题按"出现的记忆条数"排，多的先给臂
  const tagCount = new Map()
  for (const n of nodes) tagCount.set(mainTag(n), (tagCount.get(mainTag(n)) || 0) + 1)
  const tags = [...tagCount.entries()].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).map((x) => x[0])   // 只有一颗星的主题不给臂
  const ARM_MAX = Math.min(tags.length, 14)   // 臂多一点，「其他」就不会堆成一大块
  // 主题不够进前列的星，统一放「其他」这一格——不给它们随便塞进别的臂（那是在说谎）
  const arms = [...tags.slice(0, ARM_MAX), '其他']
  const armIndex = new Map(arms.map((t, i) => [t, i]))

  const deg = new Map()
  for (const e of edges) {
    deg.set(e.a, (deg.get(e.a) || 0) + 1)
    deg.set(e.b, (deg.get(e.b) || 0) + 1)
  }

  for (const n of nodes) {
    const num = Number(String(n.id).replace(/^m/, '')) || 0
    if (anchor && Number(String(n.id).replace(/^m/, '')) === Number(anchor.id)) {   // n.id 是 'm1'，不能直接 Number
      n.x = 0; n.y = 0; n.z = 0; n.role = 'core'; continue
    }
    const dt = Math.abs(Number(n.created) - t0) / maxDt   // 0..1 距离中心的相对时间差
    const r = 0.12 + dt * 0.9                             // 涟漪半径
    // 尘埃＝一次性的流水（刷视频/看视频这种记录）：低权重 + 事件层 + 从没被想起过
    // 日记与「合集」不算尘埃——它们是整理后的东西，该是星
    const tagsStr = (n.tags || []).join(',')
    const isDust = (n.weight || 3) <= 2
      && n.layer === 'event'
      && (n.rc || 0) === 0
      && !tagsStr.includes('合集') && !tagsStr.includes('情节') && !tagsStr.includes('规矩')
      && !String(n.full || '').includes('日记')
    if (isDust) {
      // 尘埃：不跟臂，随便漂，暗一点
      const a = (num % 628) / 100
      const rr = 0.35 + ((num % 37) / 37) * 0.7
      n.x = Math.cos(a) * rr
      n.z = Math.sin(a) * rr
      n.y = (((num % 13) - 6) / 6) * 0.20
      n.role = 'dust'
      continue
    }
    const tagName = mainTag(n)
    const ai = armIndex.has(tagName) ? armIndex.get(tagName) : armIndex.get('其他')
    const base = (ai / arms.length) * Math.PI * 2
    const spread = 0.16 + ((num % 7) / 7) * 0.12          // 臂上的一点散开
    const a = base + (((num % 11) - 5) / 5) * spread
    n.x = Math.cos(a) * r
    n.z = Math.sin(a) * r
    // 厚度：核球厚（近中心）、外盘薄——跟真实星系一个道理，只是放大了比例好看出立体
    const bulge = 1 + 1.1 * Math.pow(1 - dt, 2)
    n.y = (((num % 9) - 4) / 4) * (0.06 + 0.035 * (n.weight || 3)) * bulge   // 盘面厚度：星在盘上下铺开
    if (n.role !== 'core') n.role = (deg.get(n.id) || 0) >= 4 ? 'companion' : 'field'   // 别把中心那颗改回普通星
  }

  // 让星云相对盘面上下对称（原来平均值不为 0，看着会整体往下偏）
  {
    const ys = nodes.filter((n) => n.role !== 'core').map((n) => n.y)
    const mean = ys.reduce((a, b) => a + b, 0) / (ys.length || 1)
    for (const n of nodes) if (n.role !== 'core') n.y = Number((n.y - mean).toFixed(4))
  }

  // 涟漪圈：0.25/0.5/0.75/1.0 对应四个时间刻度
  const rings = [0.25, 0.5, 0.75, 1].map((k) => ({
    r: 0.12 + k * 0.9,
    dt: k * maxDt,
    at: t0 + k * maxDt,
  }))
  return { tags: arms, rings, coreId: anchor ? anchor.id : '', coreWhy: anchor ? anchor.why : '', t0, maxDt }
}
const anchor = loadAnchor(rows)
const laid = layoutServer(nodes, edges, anchor)
{
  const c = {}
  for (const n of nodes) c[n.role] = (c[n.role] || 0) + 1
  console.log('[角色] ' + JSON.stringify(c))
}

const data = {
  nodes, edges, recentPaths,
  rings: laid.rings, tags: laid.tags,
  core: anchor ? { id: 'm' + anchor.id, why: anchor.why, text: String(anchor.text).replace(/\s+/g, ' ').slice(0, 80) } : null,
  t0: laid.t0, maxDt: laid.maxDt, builtAt: Date.now(),
}

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>渔火</title>
<style>
  html,body{margin:0;height:100%;background:#05060a;color:#e8e2da;overflow:hidden;
    font:15px/1.6 -apple-system,"Songti SC",serif;-webkit-tap-highlight-color:transparent}
  canvas{display:block;width:100%;height:100%;touch-action:none}
  .top{position:fixed;left:0;right:0;top:0;padding:12px 14px 10px;z-index:6;
    background:linear-gradient(180deg,rgba(5,6,10,.92) 60%,rgba(5,6,10,0))}
  .hud{pointer-events:none}
  .hud h1{margin:0;font-size:19px;font-weight:400;letter-spacing:.32em;opacity:.92}
  .hud p{margin:5px 0 0;font-size:11px;opacity:.45;letter-spacing:.06em}
  .card{position:fixed;left:12px;right:12px;bottom:12px;padding:13px 15px;
    background:rgba(14,16,22,.94);border:1px solid rgba(255,190,140,.18);border-radius:14px;
    font-size:13px;line-height:1.75;transform:translateY(120%);transition:transform .22s ease;
    max-height:40vh;overflow:auto;z-index:4}
  .card.on{transform:translateY(0)}
  .card b{color:#ffc890;font-weight:500}
  .card .meta{opacity:.55;font-size:11px;margin-top:6px;letter-spacing:.05em}
  .subt{margin:6px 0 0;font-size:11px;opacity:.34;line-height:1.7}
  .bar{display:flex;flex-wrap:wrap;gap:6px;margin-top:9px;max-width:100%}
  .bar button{font:12px/1 -apple-system,"Songti SC",serif;padding:6px 9px;border-radius:999px;
    border:1px solid rgba(255,200,150,.22);background:rgba(18,20,26,.72);color:#e8e2da;opacity:.55}
  .bar button.on{opacity:1;border-color:rgba(255,200,150,.65);background:rgba(60,44,30,.85)}
  .bar input{font:12px -apple-system,"Songti SC",serif;padding:6px 9px;border-radius:999px;width:120px;
    border:1px solid rgba(255,200,150,.22);background:rgba(18,20,26,.72);color:#e8e2da;outline:none}
</style></head><body>
<canvas id="c"></canvas>
<div class="top"><div class="hud"><h1>渔 火</h1><p>江枫渔火对愁眠 · 点一颗看原话，拖动转一转</p><p class="subt">拖动旋转 · 双指/滚轮缩放 · 点一颗看那一簇</p></div>

<div class="bar">
  <button id="b-edge" class="on">连线</button>
  <button id="b-tag" class="on">标签</button>
  <button id="b-dust" class="on">尘埃</button>
  <button id="b-pulse" class="on">轨迹</button>
  <button id="b-trunk" class="on">主干</button>
  <input id="q" placeholder="搜一个字…">
</div></div>
<div class="card" id="card"></div>
<script>
const DATA = __DATA__;
const cv=document.getElementById('c'), ctx=cv.getContext('2d'), card=document.getElementById('card');
let W=0,H=0,DPR=Math.min(devicePixelRatio||1,2);

const nodes = DATA.nodes.map(n=>({...n}));
const byId = Object.fromEntries(nodes.map(n=>[n.id,n]));
const edges = DATA.edges.map(e=>({...e, a:byId[e.a], b:byId[e.b]})).filter(e=>e.a&&e.b);
const adj = new Map();
for(const e of edges){
  if(!adj.has(e.a.id)) adj.set(e.a.id,[]);
  if(!adj.has(e.b.id)) adj.set(e.b.id,[]);
  adj.get(e.a.id).push(e.b); adj.get(e.b.id).push(e.a);
}
const LAYER_COLOR = {fact:'#ffb86b', situation:'#ff8f6b', profile:'#8fd3ff', self:'#c6a5ff', event:'#7ee0a8', diary:'#ffd479'};
const EDGE_COLOR = {tag:[140,180,255], day:[255,190,140], person:[160,255,210], used:[255,120,90]};

// ---------- 显示开关（记在本地） ----------
const PREF_KEY='yuhuo.prefs';
const prefs=Object.assign({edge:true,tag:true,dust:true,pulse:true,trunk:true}, (()=>{try{return JSON.parse(localStorage.getItem(PREF_KEY)||'{}')}catch(e){return {}}})());
const btnEdge=document.getElementById('b-edge'), btnTag=document.getElementById('b-tag'),
      btnDust=document.getElementById('b-dust'), btnPulse=document.getElementById('b-pulse'), btnTrunk=document.getElementById('b-trunk'), qIn=document.getElementById('q');
function syncBtns(){
  btnEdge.classList.toggle('on',prefs.edge); btnTag.classList.toggle('on',prefs.tag);
  btnDust.classList.toggle('on',prefs.dust); btnPulse.classList.toggle('on',prefs.pulse);
  btnTrunk.classList.toggle('on',prefs.trunk);
}
function savePrefs(){ try{ localStorage.setItem(PREF_KEY, JSON.stringify(prefs)) }catch(e){} syncBtns() }
btnEdge.onclick=()=>{ prefs.edge=!prefs.edge; savePrefs() };
btnTag.onclick=()=>{ prefs.tag=!prefs.tag; savePrefs() };
btnDust.onclick=()=>{ prefs.dust=!prefs.dust; savePrefs() };
btnPulse.onclick=()=>{ prefs.pulse=!prefs.pulse; savePrefs() };
btnTrunk.onclick=()=>{ prefs.trunk=!prefs.trunk; savePrefs() };
syncBtns();

let query='';
qIn.addEventListener('input', ()=>{ query=String(qIn.value||'').trim() });

// ---------- 相机 ----------
let yaw=0.35, pitch=-0.42, zoom=1, dragging=false, moved=0, lastX=0, lastY=0, selected=null;
const proj=[];
let topH=0, CENY=0;
function project(){
  const cy=Math.cos(yaw), sy=Math.sin(yaw), cp=Math.cos(pitch), sp=Math.sin(pitch);
  const S=Math.min(W,H)*(prefs.trunk?0.62:0.52)*zoom;
  for(let i=0;i<nodes.length;i++){
    const n=nodes[i];
    let x=n.x*cy - n.z*sy;
    let z=n.x*sy + n.z*cy;
    let y=n.y*cp - z*sp;
    z=n.y*sp + z*cp;
    const persp=3.6/(3.6+z);
    const cy0=topH + (H-topH)*0.40;   // 顶部让开，剩下的区域里居中偏上一点
    CENY=cy0;
    proj[i]={sx:W/2+x*S*persp, sy:cy0+y*S*persp, z, k:persp, n};
  }
}

// ---------- ② 脉冲：优先走“这次真的想到的那一串”，没有才随机 ----------
const paths = (DATA.recentPaths||[]).slice();
let pathIdx=0, pulses=[], nextPulse=0;
function firePulse(now){
  if(now<nextPulse) return;
  nextPulse = now + 2600 + Math.random()*1600;
  let path=[];
  if(paths.length){
    const ids = paths[pathIdx++ % paths.length];
    path = ids.map(id=>byId[id]).filter(Boolean);
  }
  if(path.length<2){
    // 没有检索记录：从一条 used 边走两步
    const used=edges.filter(e=>e.type==='used');
    const seed=(used.length?used[(Math.random()*used.length)|0]:edges[(Math.random()*edges.length)|0]);
    if(seed) path=[seed.a, seed.b, ...(adj.get(seed.b.id)||[]).slice(0,2)];
  }
  if(path.length) pulses.push({path, t0:now, life:2000});
}

// ---------- ⑤ 稀疏：平时暗，选中/脉冲才亮 ----------
let neigh=new Set();
function setSelected(n){
  selected=n; neigh=new Set();
  if(n) for(const x of (adj.get(n.id)||[])) neigh.add(x.id);
}

function draw(now){
  project();
  ctx.fillStyle='rgba(5,6,10,.42)'; ctx.fillRect(0,0,W,H);

  if (prefs.pulse) firePulse(now);
  const lit=new Map();
  for(const pl of pulses){
    const age=(now-pl.t0)/pl.life;
    pl.path.forEach((n,i)=>{
      const at=i/(pl.path.length||1);
      if(age>=at*0.55 && age<at*0.55+0.5) lit.set(n.id, Math.max(0,1-Math.abs(age-at*0.55)*2));
    });
  }
  pulses=pulses.filter(p=>now-p.t0<p.life);

  // 涟漪：以中心点为圆心的同心圈，半径 = 时间差
  const RINGS = DATA.rings || [];
  const SS = Math.min(W,H)*(prefs.trunk?0.62:0.52)*zoom;   // 跟 project() 的 S 保持一致
  const cpv = Math.cos(yaw), spv = Math.sin(yaw), cpi = Math.cos(pitch), spi = Math.sin(pitch);
  const prj = (x0, y0, z0) => {
    let x = x0*cpv - z0*spv;
    let z = x0*spv + z0*cpv;
    let y = y0*cpi - z*spi;
    z = y0*spi + z*cpi;
    const k = 3.6/(3.6+z);
    return { sx: W/2 + x*SS*k, sy: CENY + y*SS*k };
  };
  // 盘面：很淡的一层，星在它上下
  if (prefs.edge) {
    const pcen = prj(0, 0, 0), pedge = prj(1.0, 0, 0);
    const Rpx = Math.hypot(pedge.sx - pcen.sx, pedge.sy - pcen.sy);
    if (Rpx > 4) {
      const g = ctx.createRadialGradient(pcen.sx, pcen.sy, Rpx * 0.15, pcen.sx, pcen.sy, Rpx);
      g.addColorStop(0, 'rgba(150,180,255,.05)');
      g.addColorStop(.7, 'rgba(150,180,255,.035)');
      g.addColorStop(1, 'rgba(150,180,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(pcen.sx, pcen.sy, Rpx, Math.max(2, Rpx * Math.abs(Math.sin(pitch))), 0, 0, 6.2832);
      ctx.fill();
    }
  }

  for (const ring of RINGS) {
    ctx.beginPath();
    for (let i = 0; i <= 72; i++) {
      const a = (i/72)*Math.PI*2;
      const q = prj(Math.cos(a)*ring.r, 0, Math.sin(a)*ring.r);
      i ? ctx.lineTo(q.sx, q.sy) : ctx.moveTo(q.sx, q.sy);
    }
    ctx.strokeStyle = 'rgba(255,190,140,.10)'; ctx.lineWidth = 1; ctx.stroke();
  }

  // 主题轴：每条臂一根很淡的射线，末端标主题名
  const TAGS = DATA.tags || [];
  ctx.font = '11px -apple-system,"Songti SC",serif';
  if (prefs.tag) {
    // 标签跟着 3D 一起转：转到哪儿，标签就指哪儿（固定屏幕环会对不上星座）
    const flat = Math.abs(Math.sin(pitch));          // 越接近 0，越接近“侧看”
    const a0 = prefs.trunk ? 1.16 : 1.12;
    TAGS.forEach((t, i) => {
      const a = (i/Math.max(1,TAGS.length))*Math.PI*2;
      const q1 = prj(Math.cos(a)*0.10, 0, Math.sin(a)*0.10);
      const q2 = prj(Math.cos(a)*a0, 0, Math.sin(a)*a0);
      ctx.strokeStyle = 'rgba(140,180,255,.07)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(q1.sx,q1.sy); ctx.lineTo(q2.sx,q2.sy); ctx.stroke();
      // 侧着看的时候标签会挤在一起：淡下去，别抢星
      const alpha = flat < 0.25 ? 0.14 : (flat < 0.5 ? 0.22 : 0.30);
      ctx.fillStyle = 'rgba(200,220,255,' + alpha + ')';
      const outward = q2.sx >= q1.sx ? 8 : -8 - t.length*11;
      const tx2 = Math.max(6, Math.min(W-40, q2.sx + outward));
      ctx.fillText(t, tx2, q2.sy + 4);
    });
  }

  // 边
  if (prefs.edge) for(const e of edges){
    const i1=nodes.indexOf(e.a), i2=nodes.indexOf(e.b);
    if(i1<0||i2<0) continue;
    if(prefs.trunk){
      const vis=(x)=> x.role==='core' || (x.heat||0)>=1 || (selected&&(x.id===selected.id||neigh.has(x.id)));
      if(!vis(nodes[i1]) && !vis(nodes[i2])) continue;
    }
    const p1=proj[i1], p2=proj[i2];
    const depth=(p1.z+p2.z)/2;
    const inFocus = !selected || (e.a.id===selected.id||e.b.id===selected.id);
    let a=Math.max(0.015, 0.16*(1.4-Math.abs(depth)/2.6));
    if(e.type==='used') a*=2.6;
    if(e.type==='day') a*=0.18;
    if(e.type==='tag') a*=0.45;
    if(!inFocus) a*=0.25;
    const c=EDGE_COLOR[e.type]||[200,200,200];
    ctx.strokeStyle='rgba('+c[0]+','+c[1]+','+c[2]+','+a.toFixed(3)+')';
    ctx.lineWidth=Math.max(0.4,(e.w||1)*0.6*(p1.k+p2.k)/2*(inFocus?1:0.6));
    ctx.beginPath(); ctx.moveTo(p1.sx,p1.sy); ctx.lineTo(p2.sx,p2.sy); ctx.stroke();
  }

  // 点
  const order=[...proj].sort((a,b)=>a.z-b.z);
  ctx.globalCompositeOperation='lighter';
  // 先画中心（在最底下），后面的星才能压在上面
  const coreP = proj.find((p) => p.n && p.n.role === 'core');
  if (coreP) {
    const p = coreP;
    const isSel = selected && selected.id === p.n.id;
    {
      // 中心：核球（底层的背景）
      const beat=0.92+0.08*Math.sin(now/1100);
      const R=Math.max(5, 6.5*zoom);
      const halo=ctx.createRadialGradient(p.sx,p.sy,0,p.sx,p.sy,R*5.2);
      halo.addColorStop(0,'rgba(255,250,236,.85)');
      halo.addColorStop(.22,'rgba(255,236,196,.40)');
      halo.addColorStop(.55,'rgba(255,206,140,.14)');
      halo.addColorStop(1,'rgba(255,170,110,0)');
      ctx.fillStyle=halo; ctx.beginPath(); ctx.arc(p.sx,p.sy,R*5.2*beat,0,6.2832); ctx.fill();
      ctx.strokeStyle='rgba(255,246,224,.22)'; ctx.lineWidth=1;
      const L=R*(isSel?5:4)*beat;
      ctx.beginPath();
      ctx.moveTo(p.sx-L,p.sy); ctx.lineTo(p.sx+L,p.sy);
      ctx.moveTo(p.sx,p.sy-L); ctx.lineTo(p.sx,p.sy+L); ctx.stroke();
      ctx.fillStyle='#fffdf6'; ctx.beginPath(); ctx.arc(p.sx,p.sy,R*beat,0,6.2832); ctx.fill();
      ctx.strokeStyle='rgba(255,226,178,'+(0.4+0.15*Math.sin(now/1100))+')';
      ctx.lineWidth=1.2; ctx.beginPath(); ctx.arc(p.sx,p.sy,R*2.2*beat,0,6.2832); ctx.stroke();
    }
    ctx.globalAlpha=1;
  }
  for(const p of order){
    const n=p.n;
    if(n.role==='core') continue;          // 中心单独画在底层
    if(!prefs.dust && n.role==='dust') continue;
    // 主干模式：先只画骨架（中心、热星、选中的一簇），点开哪颗就展开哪一簇
    if(prefs.trunk && n.role!=='core'){
      const hot=(n.heat||0)>=1;
      const near=selected && (n.id===selected.id || neigh.has(n.id));
      const qHitT = query && ((n.label||'').includes(query) || (n.full||'').includes(query));
      if(!hot && !near && !qHitT) continue;
    }
    const qHit = query && ((n.label||'').includes(query) || (n.full||'').includes(query));
    const fade=Math.max(0.22,Math.min(1.1,1.0-p.z*0.26));
    const isD = n.role==='dust';
    const heat=Math.min(1,(n.heat||0)/4);          // 0=冷，1=热
    const r=isD ? Math.max(0.9, 1.3*fade*p.k) : Math.max(1.0,Math.min(8,(1.45+n.weight*0.75)*(0.75+0.6*heat)*fade*p.k));
    const col=LAYER_COLOR[n.layer]||'#d9c7b0';
    const isLit=lit.has(n.id), isSel=(selected&&selected.id===n.id), isNeigh=neigh.has(n.id);
    const baseA = 0.20 + 0.40*heat;               // 冷星暗、热星亮
    const alpha = isD ? (qHit?1:0.18) : (qHit?1 : (isLit?1 : isSel?0.95 : isNeigh?0.6 : ((selected||query)?0.12:baseA)));
    const glow=ctx.createRadialGradient(p.sx,p.sy,0,p.sx,p.sy,r*(isLit?6:4));
    glow.addColorStop(0,col+(isLit?'ff':'aa')); glow.addColorStop(0.3,col+(isLit?'66':'33')); glow.addColorStop(1,'rgba(0,0,0,0)');
    ctx.globalAlpha=alpha;
    ctx.fillStyle=glow; ctx.beginPath(); ctx.arc(p.sx,p.sy,r*(isLit?6:4),0,6.2832); ctx.fill();
    ctx.fillStyle=col; ctx.beginPath(); ctx.arc(p.sx,p.sy,r,0,6.2832); ctx.fill();
    if(isSel||isLit){ ctx.strokeStyle='rgba(255,255,255,'+(isSel?0.9:0.5)+')'; ctx.lineWidth=1.4; ctx.beginPath(); ctx.arc(p.sx,p.sy,r+4,0,6.2832); ctx.stroke(); }
    ctx.globalAlpha=1;
  }
  // 中心的注记
  if (DATA.core) {
    const pi = nodes.findIndex(n => n.id === DATA.core.id);
    if (pi >= 0) {
      const q = proj[pi];
      ctx.globalCompositeOperation='source-over';
      ctx.font='12px -apple-system,"Songti SC",serif';
      const right = q.sx < W - 190;
      const tx = right ? q.sx + 14 : q.sx - 180;
      const line1 = '中心 · ' + String(DATA.core.why || '').slice(0, 26);
      const line2 = '';
      const wLab = Math.min(W - 24, line1.length * 12 + 16);   // 不靠 measureText，桩环境也要能跑
      const bx = 12;
      const by = H - 26;
      ctx.fillStyle='rgba(6,7,11,.72)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(bx - 7, by - 13, wLab, 40, 8); else ctx.rect(bx - 7, by - 13, wLab, 40);
      ctx.fill();
      ctx.fillStyle='rgba(255,235,200,.92)';
      ctx.fillText(line1, bx, by);
      if (line2) { ctx.fillStyle='rgba(255,235,200,.5)'; ctx.fillText(line2, bx, by + 16) }
    }
  }

  ctx.globalCompositeOperation='source-over';
  requestAnimationFrame(draw);
}

// ---------- 交互 ----------
function pickAt(x,y){
  let best=null,bd=32*32;
  for(const p of proj){ const d=(p.sx-x)**2+(p.sy-y)**2; if(d<bd){bd=d;best=p.n} }
  return best;
}
function showCard(n){
  if(!n){ card.classList.remove('on'); return }
  card.classList.add('on');
  const tags=n.tags&&n.tags.length? n.tags.map(t=>'#'+t).join(' ') : '';
  const nb=(adj.get(n.id)||[]).length;
  card.innerHTML='<b>'+(n.layer||'')+'</b>　'+n.label+
    (n.full&&n.full!==n.label?'<div style="opacity:.75;margin-top:6px">'+n.full+'</div>':'')+
    '<div class="meta">'+n.day+(tags?'　'+tags:'')+'　同簇 '+nb+' 颗</div>'+
    (n.id && n.id!=='center'
      ? '<div class="meta"><a href="/api/plugins/yuhui/page?id='+String(n.id).replace(/[^0-9]/g,'')+'" target="_blank" style="color:#ffc890">在鱼洄里看这条 →</a></div>'
      : '');
}
cv.addEventListener('pointerdown',e=>{dragging=true;moved=0;lastX=e.clientX;lastY=e.clientY;cv.setPointerCapture(e.pointerId)});
cv.addEventListener('pointermove',e=>{
  if(!dragging) return;
  const dx=e.clientX-lastX, dy=e.clientY-lastY;
  moved+=Math.abs(dx)+Math.abs(dy);
  yaw+=dx*0.006;
  pitch=Math.max(-1.45,Math.min(1.45,pitch+dy*0.006));   // 放开：正反两面都能转到头
  lastX=e.clientX; lastY=e.clientY;
});
cv.addEventListener('dblclick',()=>{ yaw=0.35; pitch=-0.42; zoom=1; });
cv.addEventListener('pointerup',e=>{
  dragging=false;
  if(moved<8){ const n=pickAt(e.clientX,e.clientY); setSelected(n); showCard(n) }
});
cv.addEventListener('wheel',e=>{e.preventDefault(); zoom=Math.max(0.5,Math.min(2.8,zoom*(e.deltaY>0?0.92:1.08)))},{passive:false});
let pinch=0;
cv.addEventListener('touchstart',e=>{ if(e.touches.length===2) pinch=Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY) },{passive:true});
cv.addEventListener('touchmove',e=>{
  if(e.touches.length===2){
    const d=Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY);
    if(pinch) zoom=Math.max(0.5,Math.min(2.8,zoom*(d/pinch)));
    pinch=d; e.preventDefault();
  }
},{passive:false});

function resize(){ W=cv.clientWidth; H=cv.clientHeight; cv.width=W*DPR; cv.height=H*DPR;
  const topEl=(document.querySelector? document.querySelector('.top') : null); topH=topEl?topEl.getBoundingClientRect().height:0; ctx.setTransform(DPR,0,0,DPR,0,0) }
addEventListener('resize',resize);
resize(); requestAnimationFrame(draw);
</script></body></html>`

const FINAL = html.replace('__DATA__', JSON.stringify(data))

writeFileSync(OUT, FINAL, 'utf8')
console.log('写好了：' + OUT)
console.log('节点 ' + nodes.length + ' 个，边 ' + edges.length + ' 条')
