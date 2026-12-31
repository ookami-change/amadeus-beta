# 13 红莉栖的日语、字幕和角色语料

2026-12-20，分支 `dev/kur-jp-voice-corpus`。只切换 `kurisu`。克劳德和小满沿用中文配置。

## 角色与语料

红莉栖是 Amadeus 中由记忆建成的牧濑红莉栖。她的记忆截止到 2010 年夏天动身去日本之前。之后的经历只从实际对话和已保存的记忆里了解。角色语气、人物事实、与用户的经历分开存放。

- [事实库](../services/agent/src/agent/prompts/knowledge/kurisu.md)保留 47 条，增加日语检索词。每轮至多取两条。
- [语气库](../services/agent/src/agent/prompts/style/kurisu.tsv)包含 103 个场景、206 组新编的中日对照短句。每行含场景、中日关键词、应答建议和两组示例。示例学习说话方式，不能当作实际发生过的事。
- [检索](../services/agent/src/agent/style.py)在本机按当前问题选一个场景。只有“然后呢”这类简短追问才参考上一轮话题。普通问候让位给具体内容。选例时避开上一句已用的表达。没有匹配的场景就不注入示例。

例如，用户说测了五次，读数都偏高。她可以先问五次偏差方向是否相同，再追问对照组和仪器条件。对方因为失败而难过时，先听对方最在意哪一步。称她为助手时，简短纠正称呼，再接住正事。刚认识时用敬体，熟悉后适当转为常体，避免每句都叫「あんた」或说「別に」。

### 覆盖依据

使用 [Makise_Kurisu_Voice 的三个日语元数据分区](https://huggingface.co/datasets/starrydark/Makise_Kurisu_Voice/tree/301a7feda75e517657c7cb8cccbfaf2f3d274f5e)和 [steinsgate-voice 两个游戏的八个分区](https://huggingface.co/datasets/ntaquan0125/steinsgate-voice/tree/13fea3628fdd0b190db3a469509cc6c2677a091c)。第二套只读文件名、说话人、转写。保留单人日语对白，排除歌曲、隔离区、低质量分级和纯声音标签。用 NFKC 归一化，去除标点和发声标签后按文字去重。第一套的来源名沿用数据标签。

统计覆盖电视动画两部、OVA、剧场版、Divide By Zero、Cognitive Computing 和 SG、SG0、SGRE、PHENO 游戏分组。电视动画两部各出现 24、16 个集标签。标签数不代表每集完整。尚未独立核实《比翼恋理的爱人》、ELITE 新增片段、全部分支和未配音邮件。转写和角色标注也可能漏标、误标。

共扫描 13,765 条，清洗后 13,273 条，跨来源去重后 7,075 条，第二套游戏数据补入 134 条。Amadeus 和本人分组中，包含「です」或「ます」的比例分别约 28.1% 和 4.7%。这是字符串频率，用于选择敬体出现的场合。Amadeus 的 859 条独立对白里只有 6 条出现「別に」。详见[按来源统计](../evals/knowledge/results/kurisu-jp-corpus.md)和[明细计数](../evals/knowledge/results/kurisu-jp-corpus.json)。

在仓库根目录复算，`data` 指向本机 JSONL 导出目录。脚本只生成统计，场景和双语例句由人工编写。

```bash
python3 services/agent/scripts/kurisu_corpus.py \
  --metadata "$data"/*-metadata.jsonl \
  --game "$data"/steinsgate*-train-*.jsonl \
  --out evals/knowledge/results/kurisu-jp-corpus
```

## 声线选择

1. 默认沿用 MiniMax `speech-2.8-turbo`，语言设为 `Japanese`，情绪设为 `calm`。优先读 `KURISU_VOICE_ID`，其次读 `services/agent/models/kurisu/voice-id`。本次音色来自负责人提供的今井麻美试音集，取连续 15.2 秒单人日语。它是合成音色，试音集含不同角色。仅在没有启用 Mac 连接的纯云端环境，缺少私有配置时使用 `Japanese_IntellectualSenior` 预设。
2. 设置 `KURISU_LOCAL_DIR` 可在 Apple Silicon 上改用本机合成。目录里放 `base/`、`ref.wav`、`ref.txt` 和独立的 `.venv/`。模型为 [Qwen3-TTS 1.7B Base 4bit](https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-1.7B-Base-4bit/tree/37e955a1deb861c088ae5f3a67043185f3d1a60c)，使用 `mlx-audio==0.6.12`。参考音选用游戏标注的 Amadeus 单人片段，时长 6.30 秒。模型在单独线程预热，边生成边送出 32 kHz PCM，打断时终止旧任务。ASR 和聊天仍使用各自的服务。
3. 复刻原始录音、模型、转写和个人音色 ID 均不提交。部署脚本的 `keys` 步骤将自定义 ID 随运行时配置传给服务器，跳过参考音及模型。切换音色无需修改其他角色。部署仍按项目的 main 流程执行。

在仓库根目录启动。先按 [agent README](../services/agent/README.md) 准备 VAD 和运行环境。

```bash
# 在本机用模拟供应商检查双语消息
pnpm agent --mock --persona kurisu
# 使用既有云端服务
op run --env-file=.env.tpl -- pnpm agent --persona kurisu
# 仅语音合成在本地执行，默认目录为 services/agent/models/kurisu
op run --env-file=.env.tpl -- services/agent/scripts/kurisu_local.sh
```

### 让测试机调用 Mac 第六轮声线

红莉栖使用第六轮的两套参考语气和同一份平均声纹。日常、解释和道歉使用 normal，部分反驳使用 retort。模型、说话人向量、参考录音和对应转写只留在 Mac。启动时核对模型、声纹、两段录音的摘要，并在同一条推理线程上预热两种语气。沿用第六轮的日语采样参数和均衡曲线，保留开头约 45 毫秒的余量，实时固定增益 4 dB。在线对话不能预先逐句挑选、裁切或按整句响度做归一化。

测试机继续负责识别、对话、记忆、字幕和网页。启用 `KURISU_TTS_SOCKET` 后，每个完整日语句子通过私有 Unix 套接字和 SSH 反向转发发给 Mac，返回 32 kHz 单声道 PCM。两端均无需新增 TCP 监听。断开当前连接即可中止合成。先在等待用户或上一句播放时预连。Mac 返回就绪信号才算可用，单凭服务器上有套接字无法判断。握手限时 550 ms，超过 5 秒的备用连接重新检查。Mac 合盖后若心跳中断 7 秒，转发端撤下监听。测试机只用第六轮。即使环境中保存了 MiniMax 音色 ID，Mac 模式也不会切到该音色或通用预设。接通前检查推理进程，失败就不建立记忆会话。通话中每 5 秒检查，连续两次失败或合成断线时结束会话，页面释放麦克风并提示「红莉栖声线离线。请唤醒 Mac，联网后点『继续』重连。」勿同时设置 `KURISU_LOCAL_DIR`。

从已推送的 main 工作区执行以下两步。Mac 需要原有模型目录（含 `base/` 和独立的 Apple Silicon Python 3.12 环境，含 MLX Audio 0.6.12、NumPy、SciPy），以及第五轮参考目录与第六轮选用配置。通过 `KURISU_REFS`、`KURISU_SELECTION` 分别指定两个包含 manifest 的私有目录。`KURISU_HOST` 使用已核实主机指纹的测试机 SSH 目标，需具备现有部署权限。登录密钥默认沿用本机 id_ed25519，可用 `KURISU_KEY` 指定已有文件。不会添加远端登录密钥。

```bash
bash services/agent/deploy/kurisu-mac.sh prepare
bash services/agent/deploy/kurisu-mac.sh activate
```

- prepare 从远端已核实的提交提取源码，安装到 `~/.local/share/amadeus-tts`。登录用户的两个 LaunchAgent 分别管理推理与隧道，失败自动重启。电脑睡眠、关机或用户退出登录时，测试页会提示重连。恢复登录及网络后，隧道自动恢复，点击「继续」重新通话。
- activate 先以 amadeus 用户验证一整句音频。已有会话、依赖变化或首包超时都会阻止切换。只替换测试机智能体源码并增加一个 systemd 配置，保留原有密钥、网页和记忆。启动失败恢复旧源码及配置。两端版本记录分别在本机工作目录的 revision 和服务端的 `/opt/amadeus/agent-revision`。
- 排查时检查 `launchctl print gui/$(id -u)/local.amadeus.kurisu-tts` 和 `local.amadeus.kurisu-tunnel`。云端日志中的 `Mac TTS first PCM` 表示走本机。保持测试机的 `kurisu-tts.conf` 生效，避免进入独立的纯云端模式。

[本机实测原始数据](../evals/tts/kurisu/mac-worker.json)以请求发出到第一块含语音的 PCM 为准，未包含公网、识别、对话模型和浏览器缓冲。

| Mac M4 Pro 单路预热后 | 请求数 | 首包中位数 | 范围 | 削波采样点 |
|---|---:|---:|---:|---:|
| 两种语气，含一次首包后打断并立即续答 | 7 | 301 ms | 286–362 ms | 0 |

### 2026-12-31 初版部署与验收（历史记录，自动回退已取消）

Mac 和上海测试机分别安装远端 main 的 `c3260e0`。网页入口、协议、密钥和个人记忆库保持原状。重复安装时若 launchd 尚未完全释放原任务，安装工具会短暂重试，并在本机套接字可连接后写入版本记录。

| 验证 | 结果 |
|---|---|
| 测试机经过隧道请求 5 次 | 首包中位数 502 ms，范围 369–838 ms。第三句主动打断，第四句完整返回 |
| 切换前以服务账号验收 | 首包 637 ms，10 个音频块，共 2.03 秒 |
| 切换后通过 HTTPS 页面对应的 WebSocket 发起匿名合成麦克风测试 | 识别中文问题，返回 10.31 秒日语。两句均由 Mac 生成，首包分别 477、412 ms。字幕在 0、4216 ms 处切换，表情消息 1 条 |
| 独立使用不可用的套接字，再恢复真实路径 | MiniMax 首包 600 ms，恢复后 Mac 首包 754 ms，恢复请求没有消耗云端语音额度 |

首包时间从测试机提交日语句子算起，不能代替用户说完到听见回复的整段时延。回退测试在独立进程中使用同一适配器和服务账号，全程保留线上连接。

### 短问候的延迟与 Mac 离线提示

ASR 的大小写和句末标点修正不再触发推翻重算，内容改变仍按原有标准判断。在 Mac 模式下，静音 220 ms 且已有识别文本后可开始准备回答。首行先给简短回应，解释放在后续行。允许在断句点前 850 ms 开始合成，仍然等断句后才播放。空闲超过 90 秒后，下一次预连接会先在本机用一个极短的句子唤醒 GPU。预热音频不传给用户，真实请求优先。服务端不为 Mac 模式创建 MiniMax 合成器。仅当 Mac 可用时才能通话。

### 2026-12-31 第六轮独占模式复测

远端 main `9d54e68` 上，通话期间断开 Mac 隧道，浏览器在 5.53 秒后提示唤醒 Mac 并重连。离线重试时仍提示重连，隧道恢复后点「继续」可再次通话。随后两端更新至远端 main `877f8ec`，核对全部 40 个服务源码文件一致。末次复测的合成请求全部由 Mac 处理。

在同一无界面 Chromium 中使用同一段模拟麦克风问候，每次新建匿名通话。网页 T1 从客户端检测到用户最后一帧语音算到音频开始播放，未计入实体扬声器延迟。[各次计时](../evals/tts/kurisu/mac-latency.json)来自网页上报的 `client_turn.t1_ms`。

| 已部署版本 | 第一次 | 第二次 | 第三次 | 中位数 |
|---|---:|---:|---:|---:|
| `9d54e68` 仅用第六轮，已消除大小写重算 | 2165 ms | 2661 ms | 2421 ms | 2421 ms |
| `877f8ec` 提前准备，缩短首句 | 1621 ms | 2864 ms | 1973 ms | 1973 ms |

新版三次都没有重算。最慢一次从发起对话模型请求到收到首个 token 用了 1599 ms，其余两次分别为 486 和 521 ms。每版只有 3 次问候，样本不足以估算 P95。当前 1400/1800 ms 的断句等待保留，仍未达到 T1 中位数 800 ms 的目标。

另用匿名 WebSocket 输入两段合成提问。新版从服务端检测到语音结束，到客户端收到首个有声采样点的估计时间分别为 1911 ms（短问候）和 1823 ms（普通中文问题）。后者收到 11.55 秒日语和 3 条中文字幕。此项没有经过浏览器播放，单独统计。

## 从双语句对到播放

模型流式生成 `中文：字幕|日语：口语`。每个完整句对交给独立的语音任务，同时继续读后续 token，提前打开下一路语音连接。只把日语送入合成器。收到首块音频时在这块 PCM 前发送对应的中文 `speak_text`，沿用现有协议。跨句逐词时间戳按累计音频长度平移。

客户端在 AudioWorklet 中把字幕绑定到下一块 PCM 的首个采样点。暂停时冻结，继续时随播放推进，打断时丢弃尚未播放的字幕。记忆服务只收到实际说出的日语，当前对话中完整的回复可在下轮推理时恢复双语格式。旧的中文开场作为话题重新生成，原记忆库无需迁移。双语解析失败不会把中文交给日语音色。

## 验证范围

- [14 个场景](../evals/tts/kurisu/lines.tsv) × 四组声线的[首包测量](../evals/tts/kurisu/timings.md)包含 42 条本机和 14 条云端样音。三组本机使用相同生成参数。云端逐句建连，分别记录连接、首包和逐词时间戳数，见[原始测量值](../evals/tts/kurisu/measurements.json)。试听文件独立做过响度匹配，测量使用原始音频。
- 本机语音集成测试用模拟文本生成器暂停第二句，等首句送出音频再放行。两条字幕位于 0 和 880 ms，总音频 2,320 ms，打断后能继续合成。浏览器播放测试覆盖暂停、继续和丢弃。
- [离线文本复测](../evals/knowledge/results/kurisu-jp-dialogue.md)单独列出知识、跨轮和语气检索检查。离线模型、分段合成和单元测试的结果不能代替测试机上的真实麦克风、完整链路延迟与人物听感验收。
