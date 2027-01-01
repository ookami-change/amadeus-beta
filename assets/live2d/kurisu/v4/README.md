# Amadeus · 牧濑红莉栖 白大褂版 V4

制作其他角色时，参考[制作流程与返工案例](../../../../docs/guides/live2d-character.md)，复制[新角色制作单](../../../../docs/guides/live2d-brief.md)。

## 本地预览

在仓库根目录运行以下命令。首次下载 SDK 前请阅读 [Live2D 许可说明](../../../../apps/web/public/models/SOURCE.md)。已装好依赖和 SDK 时只需运行最后一行。

```sh
pnpm install --frozen-lockfile
pnpm download:live2d
pnpm --filter @amadeus/web kurisu:v4
```

构建脚本打印临时目录中的 `Kurisu-Portrait.html`。用支持 WebGL 2 的浏览器打开即可离线播放。页面内嵌本机安装的 SDK，仅供本地查看。仓库保留播放器源码。想先看效果可以直接播放[白大褂胸像演示](Portrait.mp4)。

预览只加载胸像。点「全部连播」看 16 组表情、点头和摇头，途中可以直接点下一种表情。点「面部特写」可检查眼睑闭合和口型。在「自然待机」菜单里选「对话排练」，可以连续看她侧耳听、思考、吸气、被打断和重新倾听。这段排练约 8.6 秒，不需要麦克风。

## 胸像线稿与 Amadeus 背景

[正面同帧对比](work/ink-before-after.jpg) · [回眸同帧对比](work/ink-return.jpg) · [新版实测](portrait-ink.md)

![左为调整前，右为新线稿和背景](work/ink-before-after.jpg)

胸像重新分层绘制了刘海、鬓发、眼睑、虹膜、下颌和白大褂。发梢沿发束收尖，刘海投影、上睫毛阴影和衣领折面分开着色。转头时可以留意眼白边缘与睫毛的衔接，以及长发落在翻领上的轮廓。

对话页和离线播放器共用 [display.ts](../../../../apps/web/src/live2d/kurisu/display.ts)。它用固定种子在人物背后绘制暗蓝底色、断续数据行和光点，只在首次加载或画布尺寸变化时绘制。PSD 和模型保留透明底，单独导入其他播放器时可另配背景。全身归档仍使用旧色板。

## 这一版的动作

- 回眸时，画面左侧较厚的鬓发收在肩后，两缕细发落在白大褂前。后发边线和右肩发束的阴影限定在各自的发片内。分层稿、绑定工程、纹理和 MOC3 已同步更新。网页播放器还会沿左侧细发取三段位移，让发梢两边一起弯曲。
- 额前碎发、脸侧短发和垂在白大褂上的长发分成三个新增图层，连同原有主发和后发共五层。每层都有独立的物理响应。长发随转头和转身产生滞后，短发先停，长发稍晚落稳。眨眼不驱动发丝。
- 待机间歇改变注视点。转移视线时，眼睛先找目标，头和肩膀依次转动。头转到位时，眼睛稍微回收，保持注视。双眼快闭慢睁，偶尔二次浅眨。保留微笑待机和关闭光标跟随的设置。
- 眼睛高光随视角轻微偏移，使用原眼白的遮罩，闭眼时一起隐藏。口型以样音播放时间为准。播放器附本机 C1 测试句，默认静音，拖动音轨可检查口型。音轨回到起点或播完后恢复表情自身的口型。
- 「回眸」长 6.25 秒。听见动静时先看向一旁，肩膀随后转过去。约 3.1 秒时视线先回到对方身上，转正后才露出笑意。
- 「三组经典」播放生气、傲娇、可爱。反驳时先收下巴，再仰头开口。别过脸后会偷偷看回来，随后才低头。眨单眼时两边眉毛和嘴角分别运动。
- 「六组新动作」播放惊讶、吐槽、慌忙否认、得意、轻叹、忍笑。另有倾听、追问、纠正、思考、被夸、陪伴六组对话表情。
- 表演参考[仓库人设](../../../../services/agent/src/agent/prompts/personas/kurisu.md)和[动画配音访谈中今井麻美对红莉栖的描述](https://www.animatetimes.com/news/details.php?id=1292547446)。动作按白大褂设定图重新编排，嘴硬时的回避和关心对方时的回望错开半拍。

## 视频

视频均为静音，每秒渲染 60 帧。第一段为本次胸像演示，下面三段保留了早期版本的效果。

| 文件 | 时长 | 内容 |
| --- | ---: | --- |
| [Portrait.mp4](Portrait.mp4) | 63.4 秒 | 18 段胸像动作，26.8 秒惊讶，33.1 秒反驳，43.1 秒傲娇，55 秒忍笑 |
| [Gaze.mp4](Gaze.mp4) | 15.5 秒 | 待机、回眸、傲娇的连续胸像，4.4 秒开始回眸 |
| [Compare.mp4](Compare.mp4) | 12 秒 | 左 V3 右 V4，对齐取景，依次演示待机、摇头、被夸和慢眨眼 |
| [Kurisu.mp4](Kurisu.mp4) | 37.4 秒 | 胸像和全身并排播放十组动作 |

对比视频使用相同随机种子和按键时刻。两版待机逻辑不同，各自的自发眨眼和视线变化不会一一对齐。4.05 秒触发摇头，6.42 秒触发被夸，10.2 秒触发慢眨眼。

## 工程和运行时

| 模型 | 运行入口 | 分层稿 | 编辑工程 |
| --- | --- | --- | --- |
| 胸像 | portrait/model/avatar.model3.json | portrait/kurisu.psd，2048 × 2048，24 层 | portrait/model/avatar.cmo3 |
| 全身 | full/model/avatar.model3.json | full/kurisu.psd，3360 × 3360，26 层 | full/model/avatar.cmo3 |

每套模型有 88 个参数、40 个变形器。运行时需保留 model 目录里的纹理和依赖文件。调校后的物理存放在 avatar.physics3.json。原生 Idle 组为 27 秒的待机循环。Blink 组是单次双眼眨眼。胸像和归档全身模型共用十个动作名，分别为 ReactReturn、ReactAngry、ReactTsundere、ReactCute、ReactListen、ReactQuestion、ReactCorrect、ReactReflect、ReactDeflect、ReactStay。胸像另有 ReactStartle、ReactDry、ReactDeny、ReactProud、ReactSigh、ReactLaugh 以及重做的 Nod 和 Shake。第三方播放器要自行选择动作，关闭其自身的鼠标跟随，并避免在手动闭眼期间覆盖眼睛开合参数。

本地构建的 Kurisu-Portrait.html 实时生成待机变化，绘制眼部反光和脸红，协调语音与表情，并根据头肩运动调整领带和发梢。压眉时，播放器沿各自眼角的连线校正上眼睑，把同一处调整应用到睫毛、眼褶和眼白遮罩。闭眼和笑眼时会平滑退出。其他播放器只加载模型时，这些效果会有所不同。重新从编辑工程导出模型前，请单独保留调好的运行时物理和动作文件，它们是在自动绑定之后制作的。

## 源码与复现

[预览与绘制源码](../../../../apps/web/scripts/kurisu-v4) 使用 Web 项目已有的依赖。`player.ts` 和 `preview.html` 负责播放与控制。预览与对话页共用[角色动画](../../../../apps/web/src/live2d/kurisu)，其中 `life.ts` 生成视线和眨眼，`face.ts` 处理眼部高光、脸红、表情过渡和口型，`portrait.ts` 处理对话状态、衣领和搭在肩上的发束。修改源码后需重新构建预览。

测试页按部署时的人设选择形象。`kurisu` 使用白大褂胸像，保持微笑待机和独立视线。竖屏会随屏幕宽度调整取景，给头发摆动留出空间。运行 `VITE_PERSONA=kurisu pnpm dev` 可在本机查看对话页，打开 `?demo` 可用内置台词检查口型。对话页根据倾听、思考、准备开口、播放语音和打断状态驱动动作。嘴型和重音使用播放时钟。

离线预览可以手动选择动作、连播或用模拟台词试验预设门槛。实时对话收到服务端表情标记后，在对应语音起播时[选择表演](../../../../apps/web/src/live2d/kurisu/acting.ts)。预设可用且契合度达到门槛（默认 0.75）时播放预设，结束后保留部分情绪。其余情况由[八种连续情绪](../../../../apps/web/src/live2d/kurisu/emotion.ts)混合驱动。

- 从一个空目录运行 `node /path/to/Amadeus-beta/apps/web/scripts/kurisu-v4/draw.cjs`，加参数 `full` 绘制全身。需要本机 Chrome，分层 PSD、SVG 和 PNG 会写入当前目录下的 `redraw/`。绑定步骤见[后台自动绑定实验](../../../../docs/background-rig.md)。
- 调整胸像曲线用 `portrait.mjs`，发束物理用 `physics.mjs`，原生待机与眨眼用 `idle.mjs`。在仓库根目录运行 `pnpm --filter @amadeus/web exec node scripts/kurisu-v4/export-portrait.mjs` 重新生成胸像运行文件，再执行 `pnpm --filter @amadeus/web test` 核对两套模型、PSD、物理和动作。全身模型的十段旧动作保留在 `expressions.mjs`。

## 已做的检查

[新线稿与背景实测](portrait-ink.md) · [测量数据](portrait-ink.json) · [上一版胸像动作实测](portrait-performance.md)

早期版本另有以下记录。

[发束和视线](motion.md) · [帧率](fps.md) · [表情连播](expressions-fps.md) · [基础模型](checks.md) · [光标独立性](pointer.md) · [原生待机](native-idle.md) · [语音联动](overlap.md) · [视频](video.md)

每份检查附同名 JSON。各模型的 motions.md 和 motions.json 是早期十个动作的逐段渲染统计。preview 目录的静态图与 report.json 来自初次绑定检查，运行效果以新版播放器为准。

## 来源与验证范围

- 角色为《命运石之门》的牧濑红莉栖。白大褂造型根据项目负责人提供的 [reference.jpg](reference.jpg) 重新分层绘制，使用 PSD2Live 3.15.0 绑定，在 Cubism Web SDK 5-r.5 上预览。参考图和角色的权利归原权利人，仓库未附第三方角色或参考图的独立授权。
- [C1.wav](C1.wav) 是用[本机 Qwen3-TTS VoiceDesign](../../../../docs/background-media.md) 合成的中文口型测试句「等一下，这个数字不对」。仅包含测试音频，未附模型权重或单独的音频许可。

每套自动导出各有 12 条提示，涉及同名图层、闭嘴与张嘴底稿的差异、前发绘制顺序和编辑图集未重排，记录在 source.json。已验证 Web 运行时，尚未在 Cubism Editor 验证打开、保存和再次导出。
