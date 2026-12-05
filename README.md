# 鱼洄（dsh-yuhui）

给 [DeepSeek Harness](https://github.com/deepseek-ai) 用的**本地记忆库**：把每天说过的话存进 SQLite，聊天时挑相关的几条塞回上下文，每晚自己写日记、整理旧记录。

一句话：**让 agent 记得住，而且记得的是真的——有时间、能查、能改。**

![记忆页](docs/memory.png)

---

## 它解决什么

普通的 AI 对话，关掉就忘；靠一个越堆越长的上下文窗口，既贵又容易糊。
鱼洄换个做法：**把记忆落在库子里**，每次只取相关的那几条回来。

- 想知道"上一次说过什么"——查得到，带日期；
- 想改口——旧条作废，新条生效，不覆盖；
- 想删掉——先归档，随时能捞回来；
- **不联网也能查**，数据全在本机。

## 能力一览

| 能力 | 说明 |
|---|---|
| **记忆** | 六层（事实/处境/画像/自我/事件/日记），带权重、情绪、出处 |
| **检索注入** | 每轮挑 3 条塞进上下文；命中不了就空着，宁可不带 |
| **原文** | 对话原文旁路落库，按会话/时间可查 |
| **规矩（常驻）** | 标记为常驻的记忆**每轮必带**，不靠检索运气 |
| **日记 + 时间轴** | 每晚自动写一篇日记、三行时间轴（本地定时） |
| **做梦** | 每天深夜巩固（碎记录合成一条）、修剪（长期没想起的降权） |
| **归墟（归档）** | 确定用不上的自动沉下去，只打标记，随时能捞 |
| **体检页** | 注入命中率、冷记忆、备份状态——**能看见才算数** |
| **星图（可选）** | 另装 `dsh-yuhui-firelight`，把记忆画成图；不装也能用 |

## 装

**前提**：Node.js（20 以上）+ 已装 DSH（`npm i -g @deepseek-ai/dsh`）。

**一条命令（推荐，从 npm 装）**：

```bash
dsh plugin --profile web add dsh-yuhui
```

**也可以直接从 GitHub 装**（想跟最新提交走）：

```bash
dsh plugin --profile web add github:fucheng21/dsh-yuhui
```

**或者 clone 下来装本地目录**（要改代码时最方便）：

```bash
git clone https://github.com/fucheng21/dsh-yuhui.git
dsh plugin --profile web add ./dsh-yuhui
```

重启 DSH。第一次启动自己建库建表——**空库、空配置也能跑**，称呼和记忆留给你自己填。

> 如果 GitHub 直装时 pnpm 报「git-hosted plugins build … blocked」，在 `~/.dsh/profiles/web/pnpm-workspace.yaml` 里加一行再重试：
> ```yaml
> allowBuilds:
>   - dsh-yuhui
> ```
> （这一步是 pnpm 的安全默认；本插件没有编译步骤，放行只是让安装继续。）

### 装完怎么确认它在工作（三步）

1. **库建出来了**：`ls ~/.dsh/yuhui/yuhui.db`
2. **接口通**：打开 DSH 的插件页 →「鱼洄」→ 有「记忆/日记/体检」几个页签
3. **注入生效**：说一句长一点的话（20 字以上），再看体检页的「今天的注入」+1

### 第一次跑要填什么

`~/.dsh/yuhui/config.json`：

```json
{
  "ownerName": "你怎么称呼对方",
  "assistantName": "这个 agent 叫什么",
  "diaryPrompt": "（可选）日记怎么写，替换默认那段"
}
```

不填也能用：称呼退到「你」，助手名退到「我」。

![体检页](docs/checkup.png)

## 数据在哪

```
~/.dsh/yuhui/
  yuhui.db          # 全部记忆（SQLite，19 张表）
  backups/          # 每 6 小时库备份 + 代码备份（各留 5 份）
  weekly/           # 周记
  config.json       # 称呼等设置
  vocab.json        # 自己并进来的检索词（不改代码也能长）
```

**换机器怎么搬**：拷 `yuhui.db` 过去即可；两台同时写会打架，等"服务端模式"（规划中）。

## 给别的客户端用（MCP）

鱼洄的库不止插件能用——`tools/mcp-server.mjs` 把它包成 MCP，任何支持 MCP 的客户端（Cursor / Claude Desktop …）都能 `recall` / `remember`。

```bash
# stdio 模式（客户端里配 command）
node tools/mcp-server.mjs

# HTTP 模式（多个客户端，或同一台机器上别的程序）
node tools/mcp-server.mjs --http 7317    # POST http://127.0.0.1:7317/mcp
```

四个动作：`recall`（想）/ `remember`（记）/ `task`（任务卡）/ `handoff`（交接卡）。

**注意**：MCP 只解决“谁能读”，库还在那台机器上；跨机器共享要等服务端模式。

接 Antigravity / Cursor 的具体配置、以及“库该放哪台机器”，见 [docs/MCP.md](docs/MCP.md)。

## 改代码之前先看

```bash
node tools/check.mjs
```

一条命令跑完：**语法 → 页面脚本 → 严格桩 DOM → 起实例探接口 → 数据核对**。四项全绿再提交。

`CHECKLIST.md` 里是踩过的坑（静默失败、子进程找不到 node、`appendChild` 传非节点……），照着排能省时间。

## 设计上的几条取舍

- **宁可不带，不乱塞**：检索没命中就空着，别拿无关记忆凑数；
- **原文不删**：压缩、摘要、归档都留着原文，随时能回查；
- **能改口**：改一条记忆＝旧条作废 + 新条生效，不是覆盖；
- **失败要留痕**：定时任务失败写日志，不静默。

## 目录

```
index.js        插件入口：建表、工具、定时器、注入拼装
routes.js       只读接口 + 页面挂载
page.js         页面（原生 JS，无框架）
api-write.js    写入接口
diary.js        日记与时间轴
dream.js        做梦（巩固/修剪）+ 归墟归档
automem.js      从对话里抽记忆
owner.js        称呼与助手名（读配置，不写死）
tools/          check（自检）、weekly（周记）、vocab-*（词表）
```

## 许可

MIT，见 `LICENSE`。
