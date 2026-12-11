# Orca 自研集成 Fork 上游同步、隔离验收与双端（Linux/macOS）发布 SOP

> **适用范围**：`Wintle/orca` 自研集成分支维护者、Linux 构建/验证主机（`cwt-developer` / `192.168.50.70`）与 macOS 构建/发布主机（`MacBook-Pro` / `@小微`）。
> **基准快照**：`stablyai/orca main @ 76f35ff6577d` + 7 项自研集成提交（`Wintle/orca-sync-76f35ff6 @ 79abf7006648`）。

---

## 一、自研集成分支定位与核心补丁清单

### 1.1 分支定位与演进策略

- **上游跟踪策略**：不长期在过时分支上做多路 merge，而是采用 **“定期基于上游新 `main` 基线重建干净线性集成分支”** 模式。每次同步创建新分支 `Wintle/orca-sync-<upstream-short-sha>`（如 `Wintle/orca-sync-76f35ff6`），将自研补丁按功能域原子化重放（`rebase` / `cherry-pick`）于上游最新稳定提交之上，保持提交历史清晰、可审计、可随时剔除已被上游原生吸收的补丁。
- **跨端原则**：遵循仓库 `AGENTS.md` 四大一等公民约束——所有自研改动必须兼顾 **Linux/macOS/Windows 跨平台**、**Remote Hosts（`orcad`）**、**Mobile** 与 **Folder Workspaces（非 Git Worktree 目录）**。

### 1.2 7 项自研集成提交清单（基于 `76f35ff6577`）

| 序号 | Commit SHA    | 提交标题                                            |      改动规模      | 核心职责与验收要点                                                                                                                                |
| :--: | :------------ | :-------------------------------------------------- | :----------------: | :------------------------------------------------------------------------------------------------------------------------------------------------ |
|  1   | `00937a63908` | `Keep standalone local builds on their own version` |   3 文件 (+7/-3)   | **独立版本隔离**：为本地 standalone 构建锁定独立版本号（显式带 `.standalone` 后缀），防止自动更新器误将自研版覆盖回官方发行版                     |
|  2   | `24e7ee79633` | `Add sidebar project group management to Orca CLI`  | 22 文件 (+424/-73) | **CLI 侧边栏项目分组**：新增 `repo-group` CLI 命令、RPC 契约（`rpc-params-catalog.generated.ts`）与仓储复用逻辑，支持无 UI 自动化编排侧边栏项目组 |
|  3   | `2d50104c60d` | `Add MiniMax Code ACP chat support`                 | 40 文件 (+526/-57) | **MiniMax Code ACP 聊天接入**：注册 `minimax-code` ACP 启动规范、模型发现策略、AI Vault 会话解析/恢复与 Renderer 模型选择器                       |
|  4   | `da527767805` | `Enable minimax-code as a supported Orca Bot agent` |  9 文件 (+142/-6)  | **MiniMax Code Bot 支持**：将其纳入 `bot-record-schemas`、`bot-skill-projects` 与 Bot 设置面板模型标签                                            |
|  5   | `56c5d514d27` | `Support MiniMax Code launch model and Chat effort` | 24 文件 (+238/-65) | **MiniMax 启动模型与推理深度**：打通 CLI/Worker/Chat 会话选项目录（`agent-session-option-catalog-minimax-code.ts`）及 `bundled-skill-guides`      |
|  6   | `0509481a1aa` | `Add ZCode ACP chat support`                        | 16 文件 (+118/-7)  | **ZCode ACP 聊天接入**：新增 `zcode-acp-launch-spec.ts`、ACP 注册表、模型发现、CLI 更新与权限支持                                                 |
|  7   | `79abf700664` | `Enable ZCode as an Orca Bot agent`                 |  7 文件 (+55/-7)   | **ZCode Bot 支持**：在 `acp-instructions.ts`、`bot-record-schemas.ts`、`bot-skill-projects.ts` 中放开 ZCode 作为 Bot Agent                        |

### 1.3 高频冲突文件清单与解决原则

| 冲突文件 / 目录                                                            | 冲突诱因                        | 标准解决原则                                                                                          |
| :------------------------------------------------------------------------- | :------------------------------ | :---------------------------------------------------------------------------------------------------- |
| `src/shared/bots/bot-record-schemas.ts` & `bot-skill-projects.ts`          | 上游频繁增删官方 Bot Agent 枚举 | 保留上游全部新增枚举，仅在末尾/对应字典位置追加 `minimax-code` 与 `zcode`                             |
| `src/main/acp/launch/acp-launch-registry.ts` & `acp/discovery/*`           | 上游重构 ACP 发现策略或新增方言 | 以新上游接口签名为准，同步调整 `minimax-code-acp-launch-spec.ts` 与 `zcode-acp-launch-spec.ts` 适配层 |
| `src/shared/rpc-contract/rpc-params-catalog.generated.ts`                  | 自动生成的 RPC 参数目录         | **严禁手工合并**：解决源码冲突后直接执行 `pnpm generate:rpc-params-catalog` 重新生成                  |
| `src/cli/skills/bundled-skill-guides.ts` & `skill-guides/orchestration.md` | 上游同步更新内置 Skill 指南     | 解决文档冲突后执行 `pnpm generate:bundled-skill-guides` 校验一致性                                    |
| `src/renderer/src/i18n/locales/en.json`                                    | 上游增改英文文案                | 仅保留自研 Agent 文案键，随后运行 `pnpm verify:localization-catalog`                                  |
| `src/main/updater/lifecycle/updater-*.ts`                                  | 上游调整自动更新状态机          | 严格核对 `.standalone` 判定逻辑未被覆盖，确保 `00937a63908` 的隔离语义不退化                          |

---

## 二、上游同步标准流程

### 2.1 分支准备与基线拉取

1. 在独立工作树（Worktree）中拉取上游最新提交，**切勿在正在运行生产服务的目录操作**：
   ```bash
   git fetch upstream main
   UPSTREAM_SHA=$(git rev-parse --short=8 upstream/main)
   git checkout -b "Wintle/orca-sync-${UPSTREAM_SHA}" upstream/main
   ```
2. 导出上一轮集成分支的待迁移提交列表并逐个 `cherry-pick`（推荐按上述 1→7 顺序，先底层隔离、再 CLI、再 MiniMax、最后 ZCode）：
   ```bash
   git cherry-pick 00937a63908 24e7ee79633 2d50104c60d da527767805 56c5d514d27 0509481a1aa 79abf700664
   ```
3. 若某项自研能力已被上游原生合并，直接跳过对应提交并在本 Playbook 清单中标注 retired。

### 2.2 代码生成物同步与必跑门禁清单

每次重放完成后，按以下顺序执行本地门禁（**严禁使用 `--no-verify` 绕过**）：

| 阶段                    | 命令                                                                                                                 | 验收标准                                                          |
| :---------------------- | :------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------- |
| **1. 依赖与工作区构建** | `pnpm install --frozen-lockfile && pnpm run build:packages`                                                          | 无 lockfile 漂移、子包全部编译通过                                |
| **2. 自动生成物校验**   | `pnpm run verify:rpc-params-catalog && pnpm run verify:bundled-skill-guides && pnpm run verify:localization-catalog` | 0 diff；若失败先跑对应 `generate:*` / `sync:*` 再提交             |
| **3. 变更快速门禁**     | `pnpm run check:changed`                                                                                             | Format (`oxfmt`)、Lint (`oxlint`)、Typecheck、受影响单测全绿      |
| **4. 全量类型与单测**   | `pnpm run typecheck && pnpm run test`                                                                                | 全量类型 0 error；单测全绿（基线参考：2547 tests + 47/47 checks） |
| **5. 静态策略棘轮**     | `pnpm run check:reliability-gates && pnpm run check:ratchets`                                                        | 进程边界、Daemon 协议、Renderer 状态棘轮全绿                      |

---

## 三、Linux（`192.168.50.70`）打包与生产零影响隔离验收 SOP

### 3.1 生产安全红线（严禁触碰）

在 `cwt-developer`（`192.168.50.70`）上执行构建与验收时，必须遵守 **“三不碰”原则**：

1. **不碰生产进程**：严禁重启、停止或覆盖当前在线的 `orcad` 服务（当前运行态负责远程开发 MCP 与 Bot 通信）。
2. **不碰生产数据目录**：严禁读写 `~/.orca-remote/` 及生产用户的 `~/.config/orca*` 配置目录。
3. **不碰生产监听端口**：严禁占用或探测端口 `6800`；所有验收实例必须绑定随机空闲临时端口（如 `16890`）。

### 3.2 Linux 全产物构建命令

```bash
# 1. 构建 Linux Desktop AppImage（内部串联 build:desktop + ensure:electron-runtime + build-linux-local）
ORCA_BACKGROUND_LAUNCH=1 pnpm run build:linux

# 2. 构建独立 headless orcad 服务端与 CLI 产物
pnpm run build:orcad
pnpm run build:cli
pnpm run verify:cli-bin
pnpm run verify:built-skills-cli
```

- **预期产物核验**（参考 `79abf7006648` 实测基线）：
  - `dist/orca-linux.AppImage`（或带版本号的 `.AppImage`，约 `267 MB`）存在且具可执行权限；
  - `orcad` 版本字符串包含最新 commit hash（如 `0.1.0+a91266d83d67`）；
  - `package.json` 或打包清单中确认版本号带 `.standalone` 后缀（防更新覆盖）。

### 3.3 零影响隔离验收四步法

1. **沙盒环境变量隔离**：创建一次性临时 `HOME` 与运行目录，彻底与 `~/.orca-remote/` 隔离：
   ```bash
   SANDBOX_ROOT=$(mktemp -d /tmp/orca-verify-XXXXXX)
   export HOME="$SANDBOX_ROOT/home"
   export XDG_CONFIG_HOME="$SANDBOX_ROOT/config"
   export XDG_DATA_HOME="$SANDBOX_ROOT/data"
   export ORCA_BACKGROUND_LAUNCH=1
   mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME"
   ```
2. **Headless `--serve` 能力面验收**：使用独立端口启动新构建的 `orcad` / AppImage headless 服务，验证健康接口与能力数（基线：`471 capabilities`），确认新注册的 `repo-group`、`minimax-code`、`zcode` 能力均在线，随后优雅终止临时进程（仅杀本次 PID，严禁 `pkill orcad`）。
3. **Docker CLI 启动契约测试**：运行仓库自带的容器化 Linux CLI 契约套件（天然与宿主机隔离）：
   ```bash
   pnpm run test:linux-cli-contract
   ```
4. **终端冒烟与沙盒清理**：
   ```bash
   pnpm run smoke:orcad-terminal
   rm -rf "$SANDBOX_ROOT"
   ```
   清理前再次确认 `ss -tlnp | grep 6800` 与生产 `orcad` PID 保持原样未受任何扰动。

---

## 四、跨机协同与 macOS（`@小微`）打包发布及回滚预案

### 4.1 跨机协同分工（`cwt-developer` → `MacBook-Pro`）

- **Linux 端（`@一一`）负责**：上游 `rebase/cherry-pick`、全量门禁测试、Linux AppImage/`orcad`/CLI 隔离验收、推送集成分支至远端 `Wintle/orca` 并向 `@小微` 发起构建 `handoff`。
- **macOS 端（`@小微`）负责**：拉取同一 commit SHA、执行 macOS 原生模块编译与打包（`.app` / `.dmg`）、校验 entitlements 与 `.standalone` 版本号。

### 4.2 macOS 端标准构建与校验命令

```bash
git fetch origin
git checkout -B "Wintle/orca-sync-${UPSTREAM_SHA}" "origin/Wintle/orca-sync-${UPSTREAM_SHA}"
pnpm install --frozen-lockfile

# 本地 standalone 打包（含 build:desktop + build:native + ensure:electron-runtime + build-mac-local）
ORCA_BACKGROUND_LAUNCH=1 pnpm run build:mac

# 校验 macOS entitlements 与 standalone 版本号后缀
pnpm run verify:macos-entitlements
```

- **强制核对项**：
  - 产物版本字符串**必须显式包含 `.standalone`**（例如 `1.4.214-local.1796808818719.79abf7006648.standalone`），以激活 `00937a63908` 的独立版本保护逻辑，避免被官方更新频道降级/覆盖。
  - 验证 `MiniMax Code` 与 `ZCode` 在 Mac 端新建 Chat 与新建 Bot 列表均可见、可正常拉起且无桌面抢焦点行为。

### 4.3 跨机 `handoff` 标准模板（`@一一` → `@小微`）

```markdown
[Handoff] Orca Fork 同步构建请求：Wintle/orca-sync-<short-sha>

- 目标分支与 SHA：origin/Wintle/orca-sync-<short-sha> @ <full-sha>
- 上游基线：stablyai/orca main @ <upstream-sha>
- Linux 端已完成门禁：
  - check:changed / typecheck / unit tests (xxxx passed)
  - Linux AppImage (<size> bytes) + headless --serve (<N> capabilities) + test:linux-cli-contract 全部绿灯
- 请 Mac 端执行：
  1. 拉取上述精确 SHA，执行 `ORCA_BACKGROUND_LAUNCH=1 pnpm run build:mac`；
  2. 核验产物版本号显式包含 `.standalone` 后缀，运行 `pnpm run verify:macos-entitlements`；
  3. 回复打包产物路径、完整版本号及抽检结果（不要覆盖正在使用的稳定版 .app，先旁路验证）。
```

### 4.4 双端上线切换与应急回滚预案

| 环节               | Linux（`192.168.50.70`）                                                                                          | macOS（`MacBook-Pro`）                                                                |
| :----------------- | :---------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------ |
| **升级前备份**     | 备份当前正在运行的 `orcad` 二进制与 `~/.orca-remote/` 快照至 `/home/cwt/backups/orca-<date>/`                     | 将现有 `/Applications/Orca.app` 重命名保留为 `Orca-prev-<date>.app`                   |
| **上线窗口切换**   | 避开定时任务（早/午/晚三班）窗口，停止旧 `orcad` → 替换新二进制/AppImage → 拉起并校验 `6800` 端口及 `orca_status` | 拖入新 standalone `.app` → 启动验证配对 `cwt-developer` 远端连接、Bot 列表与 ACP 会话 |
| **触发回滚条件**   | `orcad` 启动失败、跨机配对断开、`repo-group` / MCP 协议异常或核心 Bot 失联                                        | 启动闪退、自动更新器异常提示覆盖、SSH/远端服务器断连或终端 PTY 异常                   |
| **5 分钟快速回滚** | 停止新进程 → 还原备份二进制与 `~/.orca-remote/` → 重启旧版 `orcad` 并运行 `orca_status` 确认 `ready / connected`  | 退出新版 → 删/移走新版 `.app` → 将 `Orca-prev-<date>.app` 改回 `Orca.app` 启动恢复    |
