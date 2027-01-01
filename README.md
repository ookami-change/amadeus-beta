# Amadeus

> 一个"像人而不像 AI"的二次元实时语音伙伴。灵感来自《命运石之门 0》中的 Amadeus 系统：以记忆为核心的人格化智能体。

## 一句话定义

打开就能对话：她有全身形象，听你说话时会看着你、点头、走神；说话时有口型、手势和神态；她知识渊博、有自己的脾气和观点；她记得你们聊过的一切，并且会主动提起。

## 核心原则

**真实感优先于能力。** 每一个设计取舍都按这个顺序判断：

1. **节奏** — 响应延迟、抢话、被打断、附和声，比"答得对"更决定像不像人
2. **一致** — 人格、情绪、记忆前后连贯，不"失忆"、不"变脸"
3. **身体** — 动作与神态和语言同步发生，听的时候也在"演"
4. **不完美** — 会犹豫、会说"嗯…"、会不耐烦、会有不知道的事

## 文档

| 文档 | 内容 |
|---|---|
| [01 产品定义与真实感规范](docs/01-product-and-realism.md) | 目标体验、真实感的可验收行为清单、人格设计 |
| [02 系统架构](docs/02-architecture.md) | 整体架构、语音链路、大脑、表演系统、协议、技术选型 |
| [03 记忆系统](docs/03-memory.md) | 记忆分层、写入/巩固/遗忘/检索、主动回忆 |
| [04 路线图与风险](docs/04-roadmap.md) | 里程碑、验收指标、风险、已定决策 |
| [05 美术需求书](docs/05-art-brief.md) | 角色设定、画风、各需求包的规格与验收标准 |
| [06 供应商候选](docs/06-vendors.md) | 语音识别、语音合成、大模型的候选名单与首轮测试组合 |
| [07 测试服务器](docs/07-test-server.md) | 服务器规格、备案、密钥管理 |
| [08 Voicebox 上手指南](docs/08-voicebox-guide.md) | 负责人在 Mac 上用 Qwen VoiceDesign 试做克劳德声线、导出参考音频 |
| [09 Live2D 方案调研](docs/09-live2d.md) | 放弃 3D 后的形象方案：能演什么、客户端、授权、美术生产与报价 |
| [Live2D 角色制作指南](docs/guides/live2d-character.md) | 从人设、分层、试绑到对话表演，含红莉栖眼睑与发梢对照图和[新角色制作单](docs/guides/live2d-brief.md) |
| [11 产品形态（自用）](docs/11-product.md) | 只给负责人自用（2026-12-18）：多人设、使用体验、路线、最小记忆 |
| [12 人物背景与知识库](docs/12-character-knowledge.md) | 人设管怎么说话、知识库管知道什么；红莉栖的记忆截点、来源分类、关键词检索、验收（2026-12-19） |
| [14 双形态内测产品需求](docs/14-dual-mode-beta-prd.md) | 面向下班独居二次元上班族的非商用内测 PRD：桌宠伴随 + 实时通话双形态切换、通话首屏优化、打字输入、红莉栖/芙莉莲切换与内测反馈（2027-01-02） |
| [15 产品演进路线图](docs/15-product-roadmap.md) | 三阶段产品演进规划：Web 双形态内测 → 生活切片 + 透明桌宠 + 多端无缝切换 → 官方原创旗舰角色沉淀与后期开放伴随引擎（2027-01-02） |
| [16 阶段二产品需求](docs/16-stage2-presence-and-multi-device-prd.md) | 阶段二纯产品需求 PRD：角色生活切片（离线日常感）、桌面无边框透明桌宠、桌面与手机多端无缝切换及全天验收剧本（2027-01-02） |
| [生活切片素材库](docs/life-slices/README.md) | 角色离线日常内容库与编写规范，含[红莉栖](docs/life-slices/kurisu.md)与[芙莉莲](docs/life-slices/frieren.md)时段底色、连续小故事弧线及即时小插曲（2027-01-02） |
| [**项目进度**](docs/STATUS.md) | 当前阶段、已定选型、进行中的任务、待办、进度日志 |
| [开发规约](AGENTS.md) | 协作约定、工作流程、架构红线、技术约定 |
| [M0 任务单](docs/tasks/M0.md) | 技术验证阶段的四个开发任务与验收标准 |
| [M0 第二轮任务单](docs/tasks/M0-round2.md) | 第一轮结果、供应商开通清单、补测任务 |
| [M0 第三轮任务单](docs/tasks/M0-round3.md) | 试听结论、专属声线、话轮检测重测、提前开口 |
| [声线试验任务单](docs/tasks/voice-lab.md) | Voicebox 设计 → MiniMax / CosyVoice 复刻 → 盲听，决定是否替换声线 |

## 本地跑起来

需要 Node.js 22、pnpm 10、Python 3.12、uv。全新克隆后：

```bash
pnpm install
pnpm download:live2d
uv sync --directory services/agent
uv sync --directory evals
pnpm lint
pnpm typecheck
pnpm test
```

`pnpm download:live2d` 从 Live2D 官网下载 Cubism SDK for Web（约 20MB，校验 SHA-256），取出 Framework、Core 和示例模型 Hiyori，都不入库。网页客户端的 lint、类型检查和构建都依赖它，没下载会提示。下载即表示同意 Live2D 的软件许可和示例模型许可，见 `apps/web/public/models/SOURCE.md`。

和她对话（M1-5）：一个终端起对话服务，另一个起网页。

```bash
pnpm agent --mock                               # 模拟供应商，不用密钥、不花钱
op run --env-file=.env.tpl -- pnpm agent        # 真供应商，密钥从 1Password 注入
pnpm dev
```

浏览器打开 `http://127.0.0.1:5173`，点「进店」，允许麦克风，直接说话。地址加 `?debug` 显示识别文字、T1 和往返时间；`?agent=wss://…` 指定对话服务；`?demo` 是原来的形象演示（播放录好的台词，不连服务）。

供应商时延和试听从 1Password 注入，不在磁盘上留 `.env`。仓库里的 `.env.tpl` 只有 `op://` 引用。测试机应在中国大陆。

```bash
op run --env-file=.env.tpl -- pnpm latency
op run --env-file=.env.tpl -- pnpm latency:full
op run --env-file=.env.tpl -- pnpm tts
```

`pnpm latency` 本身只跑断句，不读密钥。`latency:full` 和 `pnpm tts` 会用到注入的密钥。说明见 `evals/latency/REPORT.md`。试听页是 `evals/tts/index.html`，双击即可。

## 上海测试机上的 Python 3.12

实测机器是腾讯云 CVM，上海二区（`ap-shanghai-2`），OpenCloudOS 9.6。这不是采购建议里的北京轻量。系统自带的是 Python 3.11，不要改系统解释器。

uv 默认从 GitHub 拉 CPython 独立包，这台机器上会卡住。改用 npmmirror 上的同一份 python-build-standalone：

```bash
curl -LsSf https://astral.sh/uv/install.sh | env UV_UNMANAGED_INSTALL=1 UV_INSTALL_DIR="$HOME/.local/bin" sh
export PATH="$HOME/.local/bin:$PATH"
export UV_PYTHON_INSTALL_MIRROR=https://registry.npmmirror.com/-/binary/python-build-standalone
uv python install 3.12
uv sync --directory evals
```

`UV_PYTHON_INSTALL_MIRROR` 替换的是 `https://github.com/astral-sh/python-build-standalone/releases/download` 这个前缀。装好之后 `uv run --directory evals python -V` 应显示 3.12。测量进程用这份解释器，不动机器上别的服务。

2026-11-19 01:43（Asia/Singapore）之前，在这台机器上按这个镜像装过一次：uv 0.13.9 放进测量目录，CPython 3.12.16 的压缩包 33.1MiB，安装用了 2.66 秒。随后的首 token 测量就是这份 3.12.16。解释器和 uv 都在 `/var/tmp` 的独立目录里，测完已删除，没有改系统 Python。

## 仓库结构

```
amadeus/
├── apps/
│   └── web/              # 客户端：渲染 + 音频采集/播放 (TypeScript, Live2D Cubism SDK for Web)
├── services/
│   └── agent/            # 实时智能体：语音链路 + 大脑 + 记忆 (Python)
├── packages/
│   └── protocol/         # 客户端/服务端共享的表演事件协议 (JSON Schema → TS/Python 类型)
├── assets/
│   ├── persona/          # 人设文件（角色圣经、口癖、观点库）
│   ├── concept/          # 角色概念与设定图
│   ├── backgrounds/      # 场景背景
│   ├── avatar/           # 模型 (Live2D)
│   └── motions/          # 动作 (motion3)
├── evals/                # 延迟基准、记忆召回测试、真实感评测脚本
└── docs/
```

## 状态

见 [docs/STATUS.md](docs/STATUS.md)。
