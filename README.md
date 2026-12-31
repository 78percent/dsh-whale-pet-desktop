<div align="center">

<img src="https://raw.githubusercontent.com/luweiyabo/dsh-whale-pet/main/assets/plugin-logo.png" width="180" alt="WhalePet Desktop Logo">

# WhalePet Desktop

让大肥鱼住进 Windows 桌面：实时感知 Codex、Claude Code、Antigravity 与 DeepSeek Harness 工作状态，常驻陪你写代码。

[![GitHub Release](https://img.shields.io/github/v/release/78percent/dsh-whale-pet-desktop?include_prereleases&style=flat-square&logo=github&label=release&color=2ea44f)](https://github.com/78percent/dsh-whale-pet-desktop/releases)
[![GitHub Downloads](https://img.shields.io/github/downloads/78percent/dsh-whale-pet-desktop/total?style=flat-square&logo=github&label=Release%20Downloads)](https://github.com/78percent/dsh-whale-pet-desktop/releases)
[![Last Commit](https://img.shields.io/github/last-commit/78percent/dsh-whale-pet-desktop?style=flat-square&logo=github&label=Last%20Commit)](https://github.com/78percent/dsh-whale-pet-desktop/commits/main/)
[![GitHub Stars](https://img.shields.io/github/stars/78percent/dsh-whale-pet-desktop?style=flat-square&logo=github)](https://github.com/78percent/dsh-whale-pet-desktop/stargazers)
[![GitHub Issues](https://img.shields.io/github/issues/78percent/dsh-whale-pet-desktop?style=flat-square&logo=github)](https://github.com/78percent/dsh-whale-pet-desktop/issues)
[![Windows x64](https://img.shields.io/badge/Windows-x64-0078D6?style=flat-square&logo=windows&logoColor=white)](#支持范围)
[![Electron](https://img.shields.io/badge/Electron-Desktop-47848F?style=flat-square&logo=electron&logoColor=white)](#从源码构建)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow?style=flat-square)](./LICENSE)
[![Upstream](https://img.shields.io/badge/Upstream-dsh--whale--pet-2f81f7?style=flat-square)](https://github.com/luweiyabo/dsh-whale-pet)

[![Codex Supported](https://img.shields.io/badge/Codex-Supported-167D64?style=flat-square)](#接入-ai-工具)
[![Claude Code Supported](https://img.shields.io/badge/Claude_Code-Supported-C45F3B?style=flat-square)](#接入-ai-工具)
[![Antigravity Supported](https://img.shields.io/badge/Antigravity-Supported-3467D6?style=flat-square)](#接入-ai-工具)
[![DeepSeek Harness Supported](https://img.shields.io/badge/DeepSeek_Harness-Supported-4D56CE?style=flat-square)](#接入-ai-工具)

[核心特性](#核心特性) · [动作预览](#动作预览) · [支持范围](#支持范围) · [快速上手](#快速上手) · [接入 AI 工具](#接入-ai-工具) · [常见问题](#常见问题) · [从源码构建](#从源码构建) · [许可与致谢](#许可与致谢)

</div>

**WhalePet Desktop** 是基于 [luweiyabo/dsh-whale-pet](https://github.com/luweiyabo/dsh-whale-pet) 二次开发的 Windows 独立桌面端（社区维护，与 DSH Desktop 无关）。无需打开浏览器或 DSH 页面，大肥鱼即可透明置顶常驻桌面，在你的 AI 编程助手思考、写代码、调用工具、等待审批或报错时同步做出动作与气泡反馈。

## 核心特性

- **多工具状态感知**：一键配置 **Codex**、**Claude Code**、**Antigravity** 本地 Hooks，并支持通过桥接插件接入 **DeepSeek Harness**。
- **隐私优先，纯本机通信**：仅监听本机 `127.0.0.1` 随机端口 + 令牌校验，只传输状态与会话 ID，**不读取、不上传**提示词、代码和模型回复。
- **高速 Hook 传输与自检**：自动探测本机 Node.js（≥ 18，覆盖 PATH / nvm-windows / Volta / Scoop / fnm 等）走低延迟发送，无 Node 环境自动回退 PowerShell；支持失效路径检测与一键修复。
- **95 个透明动画 + 自定义动作**：完整继承上游 16 个分类、95 个 640×360 透明动画；支持自由编辑动作池、绑定工作状态映射，或导入本地 WebM / MP4。
- **桌面原生交互**：无边框透明置顶、空白区域像素级鼠标穿透、多显示器自由拖拽切屏、甩抛惯性、指路移动、可调任务动作节奏（紧凑 / 均衡 / 安静），以及休眠锁屏后交互区自动恢复。

## 动作预览

内置上游全部 **16 个分类、95 个透明动画**，鼠标悬停可看中文动作名（[查看完整 95 个动作展示](https://github.com/luweiyabo/dsh-whale-pet#动作展示)）：

<div align="center">
  <img src="https://raw.githubusercontent.com/luweiyabo/dsh-whale-pet/main/docs/images/actions/idle/breathing.gif" width="150" alt="待机呼吸休闲" title="待机呼吸休闲">
  <img src="https://raw.githubusercontent.com/luweiyabo/dsh-whale-pet/main/docs/images/actions/work/coding.gif" width="150" alt="写代码" title="写代码">
  <img src="https://raw.githubusercontent.com/luweiyabo/dsh-whale-pet/main/docs/images/actions/work/deep_thought.gif" width="150" alt="深度思考碎碎念" title="深度思考碎碎念">
  <img src="https://raw.githubusercontent.com/luweiyabo/dsh-whale-pet/main/docs/images/actions/work/taking_notes.gif" width="150" alt="轻快记录文字" title="轻快记录文字">
  <br>
  <img src="https://raw.githubusercontent.com/luweiyabo/dsh-whale-pet/main/docs/images/actions/clicks/happy_hop.gif" width="150" alt="开心跃动" title="开心跃动">
  <img src="https://raw.githubusercontent.com/luweiyabo/dsh-whale-pet/main/docs/images/actions/clicks/shy_surprise.gif" width="150" alt="害羞惊讶" title="害羞惊讶">
  <img src="https://raw.githubusercontent.com/luweiyabo/dsh-whale-pet/main/docs/images/actions/clicks/tsundere_pout.gif" width="150" alt="傲娇生气" title="傲娇生气">
  <img src="https://raw.githubusercontent.com/luweiyabo/dsh-whale-pet/main/docs/images/actions/clicks/cheerful_wave.gif" width="150" alt="元气挥手" title="元气挥手">
  <br>
  <img src="https://raw.githubusercontent.com/luweiyabo/dsh-whale-pet/main/docs/images/actions/moves/floating_steps.gif" width="150" alt="原地漂浮踏步" title="原地漂浮踏步">
  <img src="https://raw.githubusercontent.com/luweiyabo/dsh-whale-pet/main/docs/images/actions/moves/crab_walk.gif" width="150" alt="螃蟹走路" title="螃蟹走路">
  <img src="https://raw.githubusercontent.com/luweiyabo/dsh-whale-pet/main/docs/images/actions/moves/target_point_run.gif" width="150" alt="预备姿势奔跑" title="预备姿势奔跑">
  <img src="https://raw.githubusercontent.com/luweiyabo/dsh-whale-pet/main/docs/images/actions/drag/dragged_in_midair.gif" width="150" alt="被鼠标拖拽悬空反馈" title="被鼠标拖拽悬空反馈">
</div>

## 支持范围

| 项目 | 接入方式与说明 |
|---|---|
| 操作系统 | Windows 10 / 11（x64） |
| **Codex**（桌面端 / CLI） | 设置页一键配置用户级 Hooks 并完成定向授权（`~/.codex/hooks.json`） |
| **Claude Code** | 设置页一键配置用户级 Hooks（`~/.claude/settings.json`，建议 v2.1.295+） |
| **Antigravity** | 设置页一键配置用户级 Hooks（`~/.gemini/config/hooks.json`） |
| **DeepSeek Harness** | 导出桥接插件并安装到 **Web profile（`--profile web`）**，区别于 DSH Desktop 的 `desktop` profile；`engines.dsh` 覆盖 `0.1.x` / `0.2.x` / `0.3.0-rc.1` |

## 快速上手

1. 前往 [Releases](https://github.com/78percent/dsh-whale-pet-desktop/releases) 下载便携包 `WhalePet-<版本号>.exe`，双击直接运行（无需预先安装 Node.js 或 Python）。
2. 首次启动会自动打开设置页；之后**右键点击大肥鱼**或**双击系统托盘图标**都可随时打开设置。
3. 升级时先从系统托盘退出旧版，再启动新版，原有设置、动作池和自定义动画会自动保留。

### 常用操作

- **拖动与多屏切换**：按住大肥鱼随意拖拽，拖到另一块屏幕松手自动切换显示器；也可在右键菜单或设置页手动指定显示器。
- **点击与互动**：单击触发回应、双击播放特殊动作；空白透明区域自动鼠标穿透，不挡底层窗口操作。
- **指路移动**：右键 → **选择目的地** → 点击桌面任意位置让大肥鱼跑过去（按 `Esc` 取消）。
- **外观与节奏**：在 **设置 → 外观** 调整尺寸（200–800）、默认角落、活跃程度（安静 / 均衡 / 活泼）、任务动作节奏（紧凑 / 均衡 / 安静）、状态气泡与交互动效。
- **自定义动画**：在 **设置 → 动作** 搜索/预览动作、管理自主/移动/点击动作池、配置工作状态映射，或导入透明背景 WebM / MP4。

## 接入 AI 工具

所有接入操作均在 **设置 → 连接** 页面完成。修改已有配置前会自动备份原文件，并在移除接入时仅清理桌宠自身写入的条目，不影响你的其他配置。

### Codex（桌面端 / CLI）

点击 **Codex → 一键配置**，程序会自动查找本机 `codex.exe`、备份原配置、写入 Hooks 并完成对应钩子的定向授权（不使用全局跳过授权），新开会话即可生效。若为非标准安装路径，点击 **选择 codex.exe…** 手动指定即可；使用自定义 `CODEX_HOME` 时，在同一环境变量下启动桌宠即可。

### Claude Code

点击 **Claude Code → 一键配置**，程序会备份并合并 `~/.claude/settings.json`，新开会话生效。若自定义了 `CLAUDE_CONFIG_DIR`，在同一环境下启动桌宠即可。

### Antigravity

点击 **Antigravity → 一键配置**，程序会备份并在 `~/.gemini/config/hooks.json` 中写入 `whalepet-observer` 钩子，监听会话、调用与工具事件，新开会话生效。若自定义了 `ANTIGRAVITY_CONFIG_DIR`，在同一环境下启动桌宠即可。

### DeepSeek Harness（Web profile）

点击 **DeepSeek Harness → 导出桥接插件**，选择导出目录后安装命令会自动复制到剪贴板，在 DSH 终端执行：

```powershell
dsh plugin --profile web add "你的导出目录/whale-pet-dsh-bridge"
```

安装完成后重启 Web profile，并保持至少一个本机 `localhost` / `127.0.0.1` 的 DSH 页面处于连接状态即可。

> **关于 Hook 传输方式**：连接页顶部会显示本机运行环境。检测到 Node.js ≥ 18 时自动启用高速 Node 发送器（毫秒级响应）；未检测到时自动使用系统 PowerShell 兜底，无需手动折腾。

## 数据目录

配置、自定义动画与备份文件均保存在 `%APPDATA%\WhalePetDesktop`（也可通过设置页左下角「数据文件夹」一键打开，或用 `WHALEPET_DATA_DIR` 覆盖）：

- `connection.json`：本机通信端口与随机 token，**请勿分享给他人**。
- `hook-backups/`：一键配置前自动备份的原配置文件（最多保留最近 20 份，可能包含个人配置或凭据，**请勿分享**）。
- `integrations/`：持久化后的 Hook 发送脚本，避免便携版移动路径后失效。

## 常见问题

<details>
<summary><strong>Windows 弹出 SmartScreen 风险提示怎么办？</strong></summary>

便携版安装包目前未购买代码签名证书，Windows 首次运行可能弹窗拦截。可在 Release 页面核对 SHA256 校验值后，点击「更多信息 → 仍要运行」。

</details>

<details>
<summary><strong>一键配置后没有收到状态，或提示“路径已失效”？</strong></summary>

1. 先确认已在对应 AI 工具中**新开会话**（已有旧会话不会热加载新 Hooks）。
2. 如果你卸载/移动了 Node.js 或迁移过配置目录，连接页会自动检测并提示“路径已失效”，点击 **重新配置** 即可修复。
3. 可在 **设置 → 连接 → 最近活动** 观察是否收到真实会话事件。

</details>

<details>
<summary><strong>导入的自定义 MP4 动画背景是黑色的？</strong></summary>

普通 H.264 MP4 不含 Alpha 透明通道，播放时会显示黑底。建议使用带透明通道的 WebM（VP9 + `yuva420p`，推荐 640×360）。

</details>

<details>
<summary><strong>电脑休眠或锁屏回来后大肥鱼点不动了？</strong></summary>

程序已内置唤醒与解锁自动恢复机制；若偶发透明窗状态异常，可右键托盘图标选择「回家」或隐藏后再显示。

</details>

## 从源码构建

需要 Windows x64 与 Node.js 24+，在 `desktop/` 目录执行一键初始化与启动：

```powershell
cd desktop
npm run setup    # 自动检查环境、安装依赖/Electron/esbuild 并构建
npm start        # 启动开发版
```

其他常用命令：

```powershell
npm run doctor   # 仅检查本机 Node、npm、Electron/esbuild 二进制与构建产物状态
npm run check    # 语法检查
npm test         # 运行核心单元测试
npm run package  # 打包便携版 exe，产物输出到 desktop/release/
```

## 许可与致谢

- **源代码**：上游项目与桌面端原创代码均采用 MIT License（桌面端双版权与混合许可说明见 [desktop/LICENSE](./desktop/LICENSE)，上游根许可见 [LICENSE](./LICENSE)）。
- **上游致谢**：
  - 桌面端直接基于 [luweiyabo/dsh-whale-pet](https://github.com/luweiyabo/dsh-whale-pet) 适配与同步；
  - 角色动画素材源头来自 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)。
- **形象与素材许可**：大肥鱼（鲸鱼娘）为社区二创形象（非 DeepSeek 官方形象），原型「溟月」出自 B 站 [@上善无形](https://space.bilibili.com/4456176)，DeepSeek 女仆版设计出自 B 站 [@ZipZipPipe](https://space.bilibili.com/4168597)，遵循 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans)（禁止商业使用）。详见 [ASSET-LICENSE.md](./ASSET-LICENSE.md) 与 [THIRD_PARTY_ASSETS.md](./THIRD_PARTY_ASSETS.md)。
- **第三方组件**：内置 Electron、React 等开源声明见 [desktop/THIRD_PARTY_NOTICES.md](./desktop/THIRD_PARTY_NOTICES.md)。

以上许可与声明文件均随安装包一并打包在 `resources/notices/` 目录中。
