# 鱼洄 · 改动清单（技能蒸馏：把踩过的坑留成清单）

> 用法：动代码前看一遍「改前」，改完跑 `node tools/check.mjs`，出问题查「排错」。
> 这份清单是从真实事故里长出来的，每条后面标着日期。

## 改前

1. **备份**
   - 库：`ls -1t ~/.dsh/yuhui/backups | head -3`，超 6 小时就 `cp yuhui.db backups/yuhui-$(date +%Y%m%d-%H%M%S).db`；
   - 代码：`cp index.js index.js.bak-$(date +%H%M)`（或改哪个备哪个）。
2. **先读再改**：`grep` 到相关函数，读完再动手；不靠记忆猜行号。
3. **改一处，验一处**：别一口气改五个文件。

## 改后

```bash
node tools/check.mjs
```

它做四件事：全部 js 过语法 → 页面脚本单独 check → 严格桩 DOM 渲染 → 起实例探四个接口 → 打印数据核对。

**四项全绿才算改完。**

## 排错：这几类坑我都踩过

| 症状 | 真因 | 怎么查 |
|---|---|---|
| 页面某页报 `X is not defined` | 重构后残留的旧引用（2026-12-02 `attBox`） | 页面脚本 `node --check` + 桩 DOM 跑一遍 |
| `appendChild: parameter 1 is not of type Node` | 传进去的不是节点（`attachBlock` 返回 `{btn, thumbs}`） | 同上；桩 DOM 会直接抛在出错那行 |
| 功能“没反应”但没报错 | **静默失败**：try/catch 吞了（2026-12-02 备份少 import，两天没备成） | 加日志落文件；或手动调用一次看返回值 |
| 定时任务不跑 | ① 子进程找不到 `node`（PATH 里没有，2026-11-30）② 标记位写在成功之前（2026-12-02 渔火不重试） | 用 `process.execPath`；标记位放在成功回调里 |
| 检索“该想起却没想起” | 字面对不上、同义词缺（2026-12-02 命中率只有 23%） | 体检页的「差一点想起」 |
| 服务起不来、日志空白 | 缺 `--profile web`，或没用 pty（`script -qfc`） | 照 `tools/check.mjs` 里的启动方式 |

## 别做的事

- 别把 `node` 写死在代码里（用 `process.execPath`）；
- 别在 try 里吞掉错误却不留痕（至少写一行日志）；
- 别把“我觉得它在跑”当证据，**看时间戳、看文件、看接口**。

（2026-12-02 建）


## 发版到 npm（踩过的坑都在这）

1. 改 `package.json` 的 **version**（不能覆盖已发版本）；
2. 同步到开源副本 `/root/开源-dsh-yuhui/`，别把库、配置、备份带进去；
3. 三个字段每次都要对：`description`（别带私人称呼）、`files`（白名单）、`private`（**必须去掉**，否则 `EPRIVATE`）；
4. `npm pack --dry-run` 看一遍文件清单（21 个文件、约 80KB 是正常的）；
5. `npm publish --access public`；
6. 验证：`npm view dsh-yuhui version`（刚发完可能还是旧值，等 30–60 秒再查）；
7. **token 权限**要勾 `Bypass 2FA`，否则会跳浏览器登录；勾了 `stage` 那种会进暂存区，还得去 npm 网站点 Approve。

## 别人装不上时先查这三样

1. DSH 装了没（`dsh -v`）、Node 20+；
2. npm 装的：`dsh plugin --profile web add dsh-yuhui`；
3. GitHub 装的：先被 pnpm 拦就加 `allowBuilds: [dsh-yuhui]` 到 profile 的 `pnpm-workspace.yaml`。
