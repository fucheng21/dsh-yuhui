# 把鱼洄接给别的客户端（MCP）

鱼洄的库可以不止插件用：`tools/mcp-server.mjs` 把它包成一个 **MCP 服务**，
任何支持 MCP 的客户端（Antigravity、Cursor、Claude Desktop……）都能调它。

## 先说最要紧的一件事：库在哪台机器上

MCP 只解决“**谁能读**”，不解决“**库在哪**”。

| 你想的 | 实际 |
|---|---|
| 手机上有一份鱼洄，电脑上的 Antigravity 直接读它 | ❌ 读不到。两个进程在不同机器上，文件够不着 |
| 电脑上跑 MCP 服务，读电脑上的库 | ✅ 可以（库在电脑） |
| 手机上跑服务，电脑连手机 IP | ⚠️ 可以，但要同网段、手机得常开、还要加鉴权 |
| 豆包 / ChatGPT（云端）读你的库 | ❌ 它们在你的机器外面，够不着 |

**一句话**：**MCP 服务跑在哪台机器，它读的就是那台机器上的 `~/.dsh/yuhui/yuhui.db`。**

所以接 Antigravity 的正确做法是：**在电脑上装一份鱼洄（或把手机那份库拷过来），电脑上跑 MCP。**

## 跑起来

```bash
# stdio（客户端拉起进程，最常用）
node tools/mcp-server.mjs

# HTTP（多个客户端共用，或别的程序调）
node tools/mcp-server.mjs --http 7317      # POST http://127.0.0.1:7317/mcp
```

库路径跟插件一致：`DSH_HOME/yuhui/yuhui.db`（默认 `~/.dsh`）。想指别处就设 `DSH_HOME`。

四个动作：

| 工具 | 用途 |
|---|---|
| `recall` | 按一句话找相关旧事 |
| `remember` | 记一条 |
| `task` | 任务卡：list / add / update / done |
| `handoff` | 最近几轮对话（给别的模型接手） |

## 接 Antigravity

Antigravity 从这两个位置读 MCP 配置（二选一）：

- `~/.gemini/config/mcp_config.json` —— 全局
- `.agents/mcp_config.json` —— 只对当前工作区

在编辑器里：**Agent 面板 → `...` → MCP Servers → Manage MCP Servers → View raw config**，然后加一段：

```json
{
  "mcpServers": {
    "yuhui": {
      "command": "node",
      "args": ["/绝对路径/dsh-yuhui/tools/mcp-server.mjs"]
    }
  }
}
```

如果库不在默认位置，再加环境变量：

```json
{
  "mcpServers": {
    "yuhui": {
      "command": "node",
      "args": ["/绝对路径/dsh-yuhui/tools/mcp-server.mjs"],
      "env": { "DSH_HOME": "/home/你的用户名/.dsh" }
    }
  }
}
```

（Antigravity 的 MCP 配置说明见官方文档与 Azure MCP 的接入示例。）

## 安全

- **只监听 127.0.0.1**，别绑 `0.0.0.0`；
- 要跨机器访问，走 **SSH 隧道 / WireGuard**，不要直接把端口开在公网；
- HTTP 模式目前**没有鉴权**，默认只给本机用。

## 已知限制

- 跨机器共享同一份库，**还没做**（要服务端模式：一个进程管库，其他走接口）；
- 两个进程同时写同一个 SQLite 文件，**可能打架**——多端共享前，先只让一个写。
