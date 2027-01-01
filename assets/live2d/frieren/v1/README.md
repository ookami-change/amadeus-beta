# 芙莉莲 · 旅途片刻

[角色制作单](../../../../docs/guides/live2d-brief.md)的第一轮交付。网页可以用静态胸像通话，离线页可以试听三段对白。没有可动模型、分层 PSD、Cubism 工程或动作视频。

可动版沿用[红莉栖的制作流程](../../../../docs/guides/live2d-character.md#开工时需要什么图)。用户上传一张芙莉莲的清晰立绘或截图即可，助手负责补画、分层和导出 PSD。当前胸像由助手生成，用于静态展示。

## 先试听

```sh
pnpm --filter @amadeus/web frieren
```

打开命令打印的 `Frieren.html`。这个文件包含图片、音频和字幕，可以单独拷走，不需要网络、麦克风、API 密钥或 Cubism。选择一行听她的反应。可以暂停、拖动进度、从头重播或在句中换场景。先只听语气，再和立绘一起看。

<img src="mobile.png" width="260" alt="手机尺寸下的书签魔法对白与双语字幕">

## 第一轮

| 项目 | 选择 |
|---|---|
| 人物与时期 | [frieren](../../../../services/agent/src/agent/prompts/personas/frieren.md)，休塔尔克刚入队，三人向北旅行。参考[官网人物介绍](https://frieren-anime.jp/character/chara_group1/1-1/)与[村落一战](https://frieren-anime.jp/story/1st/ep06/) |
| 知道的事 | [12 条背景](../../../../services/agent/src/agent/prompts/knowledge/frieren.md)。过去的十年、半世纪后的重逢、旧友和北行的目的，参考[第 1 话](https://frieren-anime.jp/story/1st/ep01/)、[第 2 话](https://frieren-anime.jp/story/1st/ep02/)、[第 4 话](https://frieren-anime.jp/story/1st/ep04/)和[第 5 话](https://frieren-anime.jp/story/1st/ep05/)。不预知以后的事 |
| 说话方式 | [21 个场景和 42 组新写的例句](../../../../services/agent/src/agent/prompts/style/frieren.tsv)。日语常体，简体中文字幕。用对方提供的称呼，不把旅伴的事记到对方身上 |
| 静态稿 | [透明胸像](portrait.png)保留半垂的绿眼、银白双马尾和红耳坠。双耳入画，视线朝前。独立[山谷背景](valley.png)和[图片生成记录](art.md) |
| 对话页 | 使用独立记忆标识，按音频采样点换中文字幕。不开红莉栖的表情和动作，不加载样例模型。原有角色和 R4 基准保留原来的资源 |

### 三句话

| 对方说什么 | 她在意的事 | 重音与停顿 | 试听 |
|---|---|---|---|
| 明天一早就出发，好吗？ | 要赶路，也想多睡一会儿 | 先答应，再认真确认「お昼より前」算不算早。尾音稍抬 | [明早出发](dawn.wav) |
| 有个魔法，能让书自己翻到上次读的那一页。 | 立刻想到睡着时能用得上 | 「教えて」说得直接，理由放在后面 | [书签魔法](bookmark.wav) |
| 今天好累，不想说话。 | 留在对方身边，继续看书 | 「そっか」后留白，最后才想到翻书也可能吵到对方，不再追问 | [安静一会儿](quiet.wav) |

[逐句台本](../../../../evals/tts/frieren/lines.tsv)是合成输入。首轮比较四种读法，第一版说「じゃあ、ここにいるよ」时音调突然升高，选更平稳的第二版。把想学魔法改成直接开口讨教，同一预设再比较三次，选较短的一次。「教えて」「覚えたい」「習いたい」用种子 41，其余 178。没有使用动画录音、角色声纹或声优克隆，也没有做用户盲听。

## 用同一声线复测

本机试听使用 Qwen3-TTS 12Hz 1.7B CustomVoice 的日语预设 `Ono_Anna` 和 `mlx-audio==0.6.12`。模型快照见[实测 JSON](../../../../evals/tts/frieren/report.json)。[实时适配器](../../../../services/agent/src/agent/vendors/tts_local.py)使用 temperature 0.68、top_p 0.9 和 0.24 秒分块，32 kHz 单声道、增益 4 dB。每句末尾补入 180 毫秒可随打断撤销的静音。无参考音文件。

从仓库根目录运行。将 `MLX_PYTHON` 指向装好服务端依赖和 mlx-audio 的 Python 3.12，将 `FRIEREN_LOCAL_DIR` 指向 CustomVoice 快照根目录，其中应包含 config.json、权重和 speech_tokenizer。

```sh
# 复测使用新目录，不覆盖现有试听
PYTHONPATH=services/agent/src "$MLX_PYTHON" evals/tts/frieren/audition.py "$FRIEREN_LOCAL_DIR" "$(mktemp -d)/takes"
# 复测离线页面，需先构建试听文件并安装 Chrome
node apps/web/scripts/frieren/check.mjs

# 在两个终端分别启动前后端。真实语音识别与回复需要已有凭据。
VITE_PERSONA=frieren pnpm dev
PYTHONPATH=services/agent/src FRIEREN_LOCAL_DIR="$FRIEREN_LOCAL_DIR" op run --env-file=.env.tpl -- "$MLX_PYTHON" -m agent.server --persona frieren
```

网页地址加 `?demo` 只试听，加 `?nomemory` 可用匿名会话实测。若没有设置 `FRIEREN_LOCAL_DIR`，常规服务使用 [MiniMax 的 Japanese_CalmLady 预设](https://platform.minimax.io/docs/guides/speech-voice-management)，与本机试音不同。指定本地目录后，模型不匹配会报错。不会读取红莉栖的声纹、专用套接字和私有音色 ID。

## 检查结果

| 检查 | 观察 |
|---|---|
| 三段试音 | Apple M4 Pro，7 句共 18.94 秒，预热后合成首包中位数 169 ms，削波 0 个采样。见[表格](../../../../evals/tts/frieren/report.md)与[数据](../../../../evals/tts/frieren/report.json) |
| 离线页 | 桌面 Chrome 1366 × 768，模拟竖屏 390 × 844、360 × 640。检查图片边界、切换、拖动、暂停、恢复、重播和双语切句。已修正重播时短暂保留末句的问题 |
| 网页通话 | [本机联调记录](../../../../evals/tts/frieren/playback.json)。模拟语音输入、断句信号、识别结果和回复文本，真实本机合成、WebSocket 和浏览器音频队列。附和后恢复，打断时停止旧语音并清字幕，下一轮完整播放。两次客户端 T1 为 1954.7 和 1597.3 ms，均高于 800 ms 目标。没有验证真人口语延迟或录下扬声器声音 |
| 角色切换 | 红莉栖仍选 V4，小满和基准模式仍选 Hiyori。芙莉莲试听页与对话页不需要 WebGL |
| 未验证 | 云端识别、自由生成回复、云端预设、用户听感、手机真机和断网恢复。静态稿没有可测的眨眼、口型、转头、发束或动画帧率 |
