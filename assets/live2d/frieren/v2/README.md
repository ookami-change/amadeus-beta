# 芙莉莲 · 旅途片刻 V2

[12 秒表情特写](Frieren-expressions.mp4) · [28 秒含对白演示](Frieren.mp4) · [胸像检查](portrait/preview/index.html) · [全身检查](full/preview/index.html) · [浏览器实测数据](work/browser.json) · [人设与日语试音](../v1/README.md)

## 动画表情

![好奇、得意、委屈与迎战的近景](work/expressions.png)

按动画场景和日文解说编排下列四个反应。出场顺序和时长为这套模型单独设计，视频从网页的 Live2D 画面逐帧录制。角色图来自用户提供的两张参考图。

| 试演 | 场景依据 | 动作与表情预设 |
|---|---|---|
| 好奇 | [第 23 话「迷宫攻略」](https://frieren-anime.jp/story/1st/ep23/)与 [Animate Times 介绍的宝箱怪桥段](https://www.animatetimes.com/news/details.php?id=1768539191) | `curious` · `Magic`。目光先落在宝箱，眉毛抬起，身体前探，短暂张开小圆嘴 |
| 得意 | [第 12 话官方片段](https://www.youtube.com/watch?v=h7CbBdnY5qQ)与 [Animate Times 对「むふー」的解说](https://www.animatetimes.com/news/details.php?id=1768539191) | `proud` · `Mufu`。下巴一抬，双眼弯成笑弧，嘴角微翘，停一拍再睁眼 |
| 委屈 | [第 28 话「出禁のフリーレン」](https://www.youtube.com/watch?v=N2kKGPgvcWU)与 [ABEMA 对八字眉、线眼和「ω」嘴的描述](https://times.abema.tv/articles/-/10183257) | `dejected` · `Shoboshobo`。愣一下，眉头抬高，眼尾下垂，收起下巴 |
| 迎战 | [第 26 话「魔法的巅峰」](https://frieren-anime.jp/story/1st/ep26/)的复制体对战 | `focus` · `Focus`。眉头压低，下巴收起，视线锁定前方，嘴角放平 |

[对话逻辑](../../../../apps/web/src/frieren/dialogue.ts)在语音识别给出完整句子后，用少量中日文关键词触发短动作。例句有「这里有个宝箱」「你真厉害」「不许再开宝箱了」「准备战斗」。关键词可能误判反问、否定和转述。识别中的句子不触发，打断时淡出，开口时语音优先。对白页还可以单独试听三段预录短句。

先看「书签魔法」的特写。芙莉莲听见感兴趣的魔法，先抬一点眉毛，身体靠前，想到看书睡着的事时低头移开视线。换到「明早出发」，她会先答应，困得垂眼，最后歪头确认中午以前算不算早上。「安静一会儿」只轻轻点头，留出一段不说话的时间。

![胸像与对白](work/frieren-1366.png)

## 本机预览

装好工作区依赖和[项目使用的 SDK](../../../../docs/background-rig.md)后，在仓库根目录运行以下命令。

```sh
pnpm --filter @amadeus/web frieren
node apps/web/scripts/frieren/check.mjs
```

打开第一条命令打印的 `dist/Frieren-Live2D.html`。文件包含本机 Cubism 运行库与着色器，仅供本机预览，不提交到 Git。可以断网打开，无需麦克风。点对白切场景或重播，拖动进度换句。第一排试演好奇、得意、委屈和迎战，第二排试演倾听、回眸、摇头和慢放眨眼。回眸时用胸像看双耳，特写优先看眼睛，窄屏会裁去耳尖。全身视图给字幕独立留位。

`VITE_PERSONA=frieren pnpm dev` 启动本地客户端。加 `?demo` 使用三段预录对白。普通对话页需另启[芙莉莲服务](../v1/README.md#用同一声线复测)，使用胸像与客户端实际播放的音频。无 WebGL 时退回 V1 静态立绘。默认云端预设与演示里的本机 Qwen3-TTS 日语预设 `Ono_Anna` 不同。

## 从两张参考图到分层稿

两张参考图均由用户提供。以[多视角设定图](reference.png)中间一列确定全身比例、白色旅装、耳尖和红耳坠。按[补充的正面图](face-reference.png)绘制发型、眼形和领口。下图记录上次的发型与服装调整，从左到右分别为 `18b512c` 和 `e8f58d1`。

![发束与披肩对照](work/details-before-after.png)

- **头发**　双马尾从肩前移到披肩后，两侧鬓发垂到胸前。发顶、分缝和鬓角共用同一组明暗，发梢的长度、弧度和碎发左右略有区别。两束马尾、额发和两侧鬓发各自绑定，眉部保留透发效果。
- **衣装**　改为对开立领，领口原来的红宝石换成双金扣和 36 环细链。肩章、袖扣与耳坠仍用红色。披肩褶皱从领根和扣子向下展开，裙摆、袖口及皮靴增加收边、明暗和缝线。见[全身对照](work/full-before-after.png)。
- **眼形**　保留[上次缩小的虹膜](work/eyes-before-after.png)，横向半径仍为 7.68，瞳距和眼宽不变。抬高上眼睑和睫毛外缘，增加瞳孔上方的受光点，平视时能看到完整瞳孔。左图为 `e8f58d1`，右图为本轮重新绑定后的中立帧。

![左为上一版，右为抬起上眼睑后的中立帧](work/awake.png)

| 资产 | 胸像 | 全身 |
|---|---|---|
| 分层源稿 | [2048 × 2048，27 层](portrait/frieren.psd) · [SVG](portrait/frieren.svg) | [3584 × 3584，29 层](full/frieren.psd) · [SVG](full/frieren.svg) |
| 编辑工程 | [CMO3](portrait/model/avatar.cmo3) · [CAN3](portrait/model/avatar.can3) | [CMO3](full/model/avatar.cmo3) · [CAN3](full/model/avatar.can3) |
| 播放入口 | [avatar.model3.json](portrait/model/avatar.model3.json) | [avatar.model3.json](full/model/avatar.model3.json) |
| 绑定记录 | [34 个可绘制对象](portrait/source.json) · [原始物理](portrait/original.physics3.json) | [36 个可绘制对象](full/source.json) · [原始物理](full/original.physics3.json) |
| 眨眼与五元音 | [面部十帧](portrait/preview/face.png) | [面部十帧](full/preview/face.png) |
| 独立通道与复位 | [表格](portrait/preview/report.md) · [JSON](portrait/preview/report.json) | [表格](full/preview/report.md) · [JSON](full/preview/report.json) |

两套工程均有 90 个参数、41 个变形器、两页 2048 纹理，网格间距 48。播放时保留每套 `model/` 内的相对路径。每套清单有 11 个表情和 22 组动作，包含 24 秒循环待机、3 个对白场景、8 个独立动作、4 个基础动作和 6 个兼容旧播放器的别名。手脚用于全身站姿与重心变化，未制作行走或手指表演。

- **分层**　左右以角色自身为准。每套有五个名为 `front hair` 的图层，前两个位于披肩下方，末三个在面部上方。名称供 PSD2Live 识别物理分组，显示顺序由图层位置决定。眼白、虹膜、睫毛和眉分开。嘴内补了舌头和上齿，PSD 保留开口并露出完整虹膜。闭嘴中立帧和眼白遮罩见绑定后的预览。
- **原生播放**　长发、刘海、鬓发采用不同的物理响应。头和身体的角度驱动发束，单独呼吸或眨眼不会扯动发尾。原生动作保留独立的头脸和身体曲线，口型由播放器的音频输入控制。
- **网页表现**　[表演逻辑](../../../../apps/web/src/frieren/perform.ts)保留远侧耳尖的不透明度，围绕金色连接处计算红坠摆动。[预览](../../../../apps/web/src/frieren/stage.ts)用音频播放位置采样五元音、字幕和对白动作。普通通话按倾听、准备回应、播放和打断状态调整姿势。[表情修正](../../../../apps/web/src/frieren/expression.ts)让短线眼和「ω」嘴随面部网格一起动。第三方播放器支持原生动作和表情参数，但没有网页的嘴部双弧、眼尾和耳饰修正，大角度转脸时远耳可能变淡。

## 重画、绑定和录制

[绘图脚本](../../../../apps/web/scripts/frieren/draw.cjs)用同套路径生成两组分层源稿。以下示例将新稿写入临时目录。绑定在 Apple Silicon Mac 上使用 PSD2Live 3.15.0。先按[制作指引](../../../../docs/guides/live2d-character.md)准备本机工具。

```sh
out=$(mktemp -d)
for part in portrait full
do
  node apps/web/scripts/frieren/draw.cjs "$part" "$out/$part"
  uv run --no-project --python 3.12 python scripts/rig-local.py "$out/$part/frieren.psd" --mesh 48 --wav assets/live2d/frieren/v1/bookmark.wav
done
```

复核每轮目录的 `source.json`、`model/`、中立帧、口型和转头。采纳新稿时同步替换本目录对应的 PSD、SVG、绑定记录、模型和预览，先将生成的 `model/avatar.physics3.json` 另存为同组的 `original.physics3.json`。最后用下列命令重新导出并复测。调校脚本会改写两组运行模型的物理、动作、表情与清单。录制另需 FFmpeg，使用现有对白与[山谷背景](../v1/valley.png)。

```sh
node apps/web/scripts/frieren/tune.mjs
pnpm --filter @amadeus/web test
pnpm --filter @amadeus/web frieren
cd apps/web
node scripts/frieren/build.mjs --film
node scripts/frieren/film.mjs
```

## 验证记录

| 项目 | 结果 |
|---|---|
| 原生运行模型 | Cubism SDK for Web 5-r.5 实际渲染。以 5.72 秒「书签魔法」检查两套模型。嘴、眨眼、视线、转头、语音帧与播放轨迹均有可见变化，复位差异均为 0 像素 |
| 绑定工具与编辑器 | 原脚本生成了工程，随后在后台姿势检查阶段超时。复测只在临时副本中将姿势和播放器启动等待从 45、12 秒延长到 165、120 秒，未改判定条件。每套 12 条生成提示包含同名图层、嘴部闭合、刘海顺序和图集未重组。未在 Cubism Editor 里复开、保存和再导出 |
| 帧率与口型 | Apple M4 Pro，Chrome 159，1366 × 768 窗口，812 × 768 画布。本轮离线页连播三段，记录 1130 个帧间隔，平均 57.6 fps，帧间隔 P95 为 16.8 ms。见 `work/browser.json` 的 `expressionOffline`。动作另按 30、60、120 Hz 步进检查闭眼。视频是 1280 × 720、30 fps 的逐帧导出 |
| 浏览器 | [桌面](work/frieren-1366.png)、[390 × 844](work/subtitle-390.png)、[360 × 640](work/full-360.png) 验证三种取景、切句、暂停、拖动、续播、重播、动作切换、口型归零，另测无 WebGL 回退。竖屏由桌面 Chrome 模拟 |
| 本轮模拟通话 | 本地正式构建、静音输入和模拟识别。两轮均收到播放和停止事件，停止后字幕清空、口型归零。停在 5173.3 ms 和 3269.3 ms 是两轮各自的播放位置，测试中包含截图等待，不能据此判断打断延迟。见 [8 帧对照](work/call.png)及 [expressionCalls](work/browser.json) |
| 模拟对话（上版记录） | 模拟输入、断句、识别和回复，本机真实合成，走 WebSocket 和浏览器音频队列。初测有附和未能恢复及打断偏晚的情况，一次播至 5364 ms 才停止，已进入第三句。预热后复测附和续播，打断在 4026.6 ms 停止，字幕清空，下一轮完整播放 4600 ms。两轮首音为 2677.3、2240.1 ms，超过 800 ms 目标，发生三次音频停顿。数据见[浏览器记录](work/browser.json) |
| 其他角色与范围 | 红莉栖加载 V4，小满和基准模式加载 Hiyori。未使用真人麦克风，未验证云端识别、自由生成、手机真机或第三方播放器，未部署 |

[通话帧](work/call.png)从左到右，第一行依次为识别中、听完夸奖、打断复位、发现宝箱。第二行依次为被禁止开箱、委屈时开口、语音停止、迎战。
