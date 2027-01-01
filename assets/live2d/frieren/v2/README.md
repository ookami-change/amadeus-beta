# 芙莉莲 · 旅途片刻 V2

[摇头对照，原速与慢放](Frieren-ears.mp4) · [12 秒表情特写](Frieren-expressions.mp4) · [28 秒含对白演示](Frieren.mp4) · [胸像检查](portrait/preview/index.html) · [全身检查](full/preview/index.html) · [浏览器实测数据](work/browser.json) · [人设与日语试音](../v1/README.md)

## 摇头与耳朵

![同一时刻的摇头对照，左为旧版，右为本轮](work/ears.png)

[摇头对照](Frieren-ears.mp4)左边是 `84752ea`，右边是本轮。两个版本都在网页的胸像模式下录制。先原速播放，再以半速看转向和回摆。手动试演时选「胸像」和「摇头」，观察耳根相对脸侧的位置，尤其是转头后反向的瞬间。

[耳部动画](../../../../apps/web/src/frieren/ears.ts)由两套模型各自的三角网格驱动。头转动时近侧耳朵展开，远侧缩短。耳根固定在脸侧，耳尖慢一点跟上。红坠以金环为支点独立摆动，头倾斜停住后逐渐垂直。倾听、发现魔法时耳尖抬起，消沉时在脸变成简笔画后才垂下。待机、对白和慢眨眼各有较小的起伏。

两套原生 `deny` 动作都更新了头部、身体和视线曲线。原绑定没有独立的耳朵参数，耳廓变形与耳坠惯性在本项目网页和通话中生效。第三方播放器只会显示绑定自带的跟随。

| 摇头时耳根到耳尖连线的角度变化 | 画面左侧 | 画面右侧 |
|---|---:|---:|
| 胸像 · 上版 | 0.45° | 0.44° |
| 胸像 · 本轮 | 17.32° | 15.29° |
| 全身 · 上版 | 0.72° | 0.79° |
| 全身 · 本轮 | 15.27° | 13.74° |

[测量数据](work/browser.json)见 `ears`。用 Cubism Core 按 60 Hz 采样 2.4 秒内的头身姿势，测量两侧连线相对水平线的最大角度与最小角度之差。以画稿中心 x = 694 为基准，取耳根 (±58, 184) 和耳尖 (±132, 169)。减去头部侧倾后，本轮胸像的变化仍有 12.09° 和 10.37°。另按 30、120 Hz 比对同一时刻，最大差异小于 0.05°。在 11 段动作、待机和快速换向测试里，两套耳朵网格均无三角形翻转。

## 动画表情

![好奇、得意、消沉与迎战的近景](work/expressions.png)

用动画剧照、官方片段封面和场景解说核对表情。两张用户提供的图仍是角色造型的依据。参考画面没有贴进模型。动作从平视开始，按对话场景重新安排停顿和复位，视频从网页的 Live2D 画面逐帧录制。

[同帧对照图](work/expression-comparison.png)记录上次眼形与表情调整，上排为 `b5d7adc`，下排为 `84752ea`。从左至右依次是宝箱、得意、消沉和迎战，每格取动作开始后的 1.4 秒。

| 试演 | 场景依据 | 动作与表情预设 |
|---|---|---|
| 好奇 | [第 23 话「迷宫攻略」](https://frieren-anime.jp/story/1st/ep23/)与[宝箱前的连续剧照](https://forums.obsidian.net/topic/132475-anime-and-manga-how-do-you-live-edition/page/10/) | `curious` · `Magic`。先俯身端详锁口，目光先转向同伴，头随即侧转。嘴唇微张，说起那百分之一的可能时再露出一点笑 |
| 得意 | [第 12 话官方短片](https://www.youtube.com/watch?v=h7CbBdnY5qQ)与[举药瓶的画面](https://x.com/croooozin/status/1728186590306914401) | `proud` · `Mufu`。抬下巴，短暂合眼。下眼睑托起，睁眼后留一线绿色，浅浅的笑向两侧展开 |
| 消沉 | [第 28 话「出禁のフリーレン」](https://www.youtube.com/watch?v=N2kKGPgvcWU)与 [ABEMA 对线眼和「ω」嘴的描述](https://times.abema.tv/articles/-/10183257?page=1)。笔触借鉴[第 18 话的简笔脸](https://otakusinh.com/2024/01/14/frieren-fern-are-forced-apart-frieren-beyond-journeys-end-season-1-episode-18-review/) | `dejected` · `Shoboshobo`。愣半拍，眉头抬高，眼睛收成两道厚短线，鼻影隐去。嘴抿成小小的「ω」，脸颊变圆，耳尖随后垂下 |
| 迎战 | [第 26 话「魔法的巅峰」](https://frieren-anime.jp/story/1st/ep26/)与[官方战斗剧照](https://x.com/Anime_Frieren/status/1766116678679630247) | `focus` · `Focus`。先移目光，再收下巴。眉头近乎放平，眼里带一点冷色，肩膀向反方向稳住 |

[对话逻辑](../../../../apps/web/src/frieren/dialogue.ts)在语音识别给出完整句子后，用少量中日文关键词触发短动作。例句有「这里有个宝箱」「你真厉害」「不许再开宝箱了」「准备战斗」。关键词可能误判反问、否定和转述。识别中的句子不触发，打断时淡出，开口时语音优先。对白页还可以单独试听三段预录短句。

先看「书签魔法」的特写。芙莉莲听见感兴趣的魔法，先抬一点眉毛，身体靠前，想到看书睡着的事时低头移开视线。换到「明早出发」，她会先答应，困得垂眼，最后歪头确认中午以前算不算早上。「安静一会儿」只轻轻点头，留出一段不说话的时间。

![胸像与对白](work/frieren-1366.png)

## 本机预览

装好工作区依赖和[项目使用的 SDK](../../../../docs/background-rig.md)后，在仓库根目录运行以下命令。

```sh
pnpm --filter @amadeus/web frieren
node apps/web/scripts/frieren/check.mjs
```

打开第一条命令打印的 `dist/Frieren-Live2D.html`。文件包含本机 Cubism 运行库与着色器，仅供本机预览，不提交到 Git。可以断网打开，无需麦克风。点对白切场景或重播，拖动进度换句。第一排试演好奇、得意、消沉和迎战，第二排试演倾听、回眸、摇头和慢放眨眼。回眸时用胸像看双耳，特写优先看眼睛，窄屏会裁去耳尖。全身视图给字幕独立留位。

`VITE_PERSONA=frieren pnpm dev` 启动本地客户端。加 `?demo` 使用三段预录对白。普通对话页需另启[芙莉莲服务](../v1/README.md#用同一声线复测)，使用胸像与客户端实际播放的音频。无 WebGL 时退回 V1 静态立绘。默认云端预设与演示里的本机 Qwen3-TTS 日语预设 `Ono_Anna` 不同。

## 从两张参考图到分层稿

两张参考图均由用户提供。以[多视角设定图](reference.png)中间一列确定全身比例、白色旅装、耳尖和红耳坠。按[补充的正面图](face-reference.png)绘制发型、眼形和领口。下图记录上次的发型与服装调整，从左到右分别为 `18b512c` 和 `e8f58d1`。

![发束与披肩对照](work/details-before-after.png)

- **头发**　双马尾从肩前移到披肩后，两侧鬓发垂到胸前。发顶、分缝和鬓角共用同一组明暗，发梢的长度、弧度和碎发左右略有区别。两束马尾、额发和两侧鬓发各自绑定，眉部保留透发效果。
- **衣装**　改为对开立领，领口原来的红宝石换成双金扣和 36 环细链。肩章、袖扣与耳坠仍用红色。披肩褶皱从领根和扣子向下展开，裙摆、袖口及皮靴增加收边、明暗和缝线。见[全身对照](work/full-before-after.png)。
- **眼形**　保留[上次缩小的虹膜](work/eyes-before-after.png)，横向半径仍为 7.68，瞳距和眼宽不变。抬高上眼睑和睫毛外缘，增加瞳孔上方的受光点，平视时能看到完整瞳孔。左图为 `e8f58d1`，右图为 `b5d7adc` 重新绑定后的中立帧。本轮沿用该绑定，调整动作、表情和网页绘制。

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
- **网页表现**　[表演逻辑](../../../../apps/web/src/frieren/perform.ts)保留远侧耳尖的不透明度，围绕金色连接处计算红坠摆动。[预览](../../../../apps/web/src/frieren/stage.ts)用音频播放位置采样五元音、字幕和对白动作。普通通话按倾听、准备回应、播放和打断状态调整姿势。[表情修正](../../../../apps/web/src/frieren/expression.ts)让虹膜、眼白和睫毛沿同一弧线眯起，按头部角度调整脸颊和耳尖。[简笔表情](../../../../apps/web/src/frieren/ink.ts)跟随睫毛与嘴唇网格，开口时让出嘴形，元音保持在同一高度。第三方播放器可读原生动作和表情参数。粗线眼、小「ω」嘴、脸形、眼色和耳饰等额外修正仅在本项目网页生效，大角度转脸时第三方播放器中的远耳可能变淡。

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
| 帧率与口型 | Apple M4 Pro，Chrome 159，1366 × 768 窗口，812 × 768 画布。本轮离线页连播三段，记录 1073 个帧间隔，平均 51.7 fps，帧间隔 P95 为 16.8 ms。见 `work/browser.json` 的 `ears.offline`。动作另按 30、60、120 Hz 步进检查闭眼。对白和表情视频均按 1280 × 720、30 fps 逐帧导出 |
| 浏览器 | [桌面](work/frieren-1366.png)、[390 × 844](work/subtitle-390.png)、[360 × 640](work/full-360.png) 验证三种取景、切句、暂停、拖动、续播、重播、动作切换、口型归零，另测胸像和全身双向摇头、全身简笔脸和无 WebGL 回退。与录制同时运行的首次检查在验证首句时读到了末句，原样复测通过。竖屏由桌面 Chrome 模拟 |
| 本轮模拟通话 | 模拟识别和静音输入，播放现有试音，在元音 ee 时检查耳朵和口型。播放到 4778.7 ms 收到停止事件，字幕清空、口型归零，未出现页面错误。见 [8 帧对照](work/call.png)和 [ears.call](work/browser.json) |
| 上版模拟通话 | 本地正式构建，静音输入和模拟识别。首次打断后检查时口型已归零，字幕仍保留，原因未确定。另两轮收到停止事件后字幕清空、口型归零。播放分别停在 3477.3 ms 和 2474.7 ms，含采样等待，不代表打断延迟。末轮在元音 ee 的强度达到 1.00 时记录开口，粗线眼保留，「ω」嘴让出口型。见 [sceneCalls](work/browser.json) |
| 模拟对话（上版记录） | 模拟输入、断句、识别和回复，本机真实合成，走 WebSocket 和浏览器音频队列。初测有附和未能恢复及打断偏晚的情况，一次播至 5364 ms 才停止，已进入第三句。预热后复测附和续播，打断在 4026.6 ms 停止，字幕清空，下一轮完整播放 4600 ms。两轮首音为 2677.3、2240.1 ms，超过 800 ms 目标，发生三次音频停顿。数据见[浏览器记录](work/browser.json) |
| 其他角色与范围 | 红莉栖加载 V4，小满和基准模式加载 Hiyori。未使用真人麦克风，未验证云端识别、自由生成、手机真机或第三方播放器，未部署 |

[通话帧](work/call.png)从左到右，第一行依次为识别中、听完夸奖、打断复位、发现宝箱。第二行依次为被禁止开箱、消沉时开口、语音停止、迎战。
