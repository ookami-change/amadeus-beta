# Amadeus · 牧濑红莉栖 白大褂版 V4

## 本地预览

在仓库根目录运行以下命令。首次下载 SDK 前请阅读 [Live2D 许可说明](../../../../apps/web/public/models/SOURCE.md)。已装好依赖和 SDK 时只需运行最后一行。

```sh
pnpm install --frozen-lockfile
pnpm download:live2d
pnpm --filter @amadeus/web kurisu:v4
```

构建脚本在临时目录生成 `Kurisu.html` 并打印路径。页面内嵌本机安装的 SDK，仅用于本地查看。仓库保留预览源码，不包含 SDK。想先看效果可以直接播放 [视线与发束演示](Gaze.mp4)。

用支持 WebGL 2 的浏览器打开 **Kurisu.html**。先看几秒自然待机，再点「回眸」。想看清视线变化，可以用「面部特写」。切换到「全身动作」后，还可选「上半身」。切换模型会重新加载本地画面。播放器使用内嵌资源，可独立离线打开。

## 白大褂全身动作

在仓库根目录运行 `pnpm --filter @amadeus/web kurisu:v4 --full`，打开打印出的 **Kurisu-Full.html**。首次打开先显示模型首帧，等 WebGL 画好后可以选动作。点「上半身」看手指和袖口，点「全身动作」恢复全身取景。对话测试页继续使用胸像。

- 先等她自然换脚承重、把手交叠在身前。再试「思考」，观察视线先移开，食指靠近下巴，另一只手托住手肘。在她整理袖口时也可以打断，接「纠正」。
- 「生气」把手撑在腰间。「傲娇」先转头再抱臂，回看时手还没放下。「被夸」摸向衣领，视线躲开一会儿。挥手时前臂先动，手腕稍后跟上。播放 C1 样音时，手势的重拍和口型都跟随音频进度。
- 既有 PSD、CMO3 和 MOC3 保持原样。全身版在十段原生动作中写入独立的 `ParamArmLSwing`、`ParamArmRSwing` 曲线。原始网格对这两个参数没有有效位移。**完整的手臂、手指、衣摆和站姿依赖配套 Web 播放器**。在第三方播放器里只导入模型文件，无法看到这些新增效果。

在 `apps/web` 下运行 `node scripts/kurisu-v4/export-full.mjs` 可重新生成全身动作、待机和物理文件。关节与手势在 [body.ts](../../../../apps/web/src/live2d/kurisu/body.ts)，接触点、鞋底固定和衣摆在 [full.ts](../../../../apps/web/src/live2d/kurisu/full.ts)，袖口与手指的绘制在 [sleeves.ts](../../../../apps/web/src/live2d/kurisu/sleeves.ts)。[全身运行检查](full-performance.md) 分开记录首次打开、连续播放和固定帧率视频。

## 这一版的动作

- 额前碎发、脸侧短发和垂在白大褂上的长发分成三个新增图层，连同原有主发和后发共五层。每层都有独立的物理响应。长发随转头和转身产生滞后，短发先停，长发稍晚落稳。眨眼不驱动发丝。
- 待机间歇改变注视点。转移视线时，眼睛先找目标，头和肩膀依次转动。头转到位时，眼睛稍微回收，保持注视。双眼快闭慢睁，偶尔二次浅眨。保留微笑待机和关闭光标跟随的设置。
- 眼睛高光随视角轻微偏移，使用原眼白的遮罩，闭眼时一起隐藏。口型以样音播放时间为准。播放器附本机 C1 测试句，默认静音，拖动音轨可检查口型。音轨回到起点或播完后恢复表情自身的口型。
- 「回眸」长 6.25 秒。先低头一瞥，再侧过脸。约 3.1 秒时她先看回来，转正后笑一下。「连播三组表情」依次播放生气、傲娇、可爱。「播放全部」依次播放回眸、这三组表情和原有六组对话动作。

## 视频

以下视频均为静音，每秒渲染 60 帧。全身动作以 Full.mp4 为准，其余三段保留了本次关节调整前的画面。

| 文件 | 时长 | 内容 |
| --- | ---: | --- |
| [Full.mp4](Full.mp4) | 27 秒 | 全身待机、挥手、托腮思考、纠正、生气、被夸、傲娇、可爱和收势 |
| [Gaze.mp4](Gaze.mp4) | 15.5 秒 | 待机、回眸、傲娇的连续胸像，4.4 秒开始回眸 |
| [Compare.mp4](Compare.mp4) | 12 秒 | 左 V3 右 V4，对齐取景，依次演示待机、摇头、被夸和慢眨眼 |
| [Kurisu.mp4](Kurisu.mp4) | 37.4 秒 | 胸像和全身并排播放十组动作 |

对比视频使用相同随机种子和按键时刻。两版待机逻辑不同，各自的自发眨眼和视线变化不会一一对齐。4.05 秒触发摇头，6.42 秒触发被夸，10.2 秒触发慢眨眼。

## 工程和运行时

| 模型 | 运行入口 | 分层稿 | 编辑工程 |
| --- | --- | --- | --- |
| 胸像 | portrait/model/avatar.model3.json | portrait/kurisu.psd，2048 × 2048，24 层 | portrait/model/avatar.cmo3 |
| 全身 | full/model/avatar.model3.json | full/kurisu.psd，3360 × 3360，26 层 | full/model/avatar.cmo3 |

每套模型有 88 个参数、40 个变形器。运行时需保留 model 目录里的纹理和依赖文件。调校后的物理存放在 avatar.physics3.json。原生 Idle 组为 27 秒的待机循环。Blink 组是单次双眼眨眼。十组动作在 model3.json 中分别登记为 ReactReturn、ReactAngry、ReactTsundere、ReactCute、ReactListen、ReactQuestion、ReactCorrect、ReactReflect、ReactDeflect、ReactStay。第三方播放器要自行选择动作，关闭其自身的鼠标跟随，并避免在手动闭眼期间覆盖眼睛开合参数。

本地构建的 Kurisu.html 使用实时生成的待机变化，另外绘制眼部反光和脸红、协调语音与表情。其他播放器只加载模型时，这些效果会有所不同。重新从编辑工程导出模型前，请单独保留调好的运行时物理和动作文件，它们是在自动绑定之后制作的。

## 源码与复现

[预览与绘制源码](../../../../apps/web/scripts/kurisu-v4) 使用 Web 项目已有的依赖。`player.ts` 和 `preview.html` 负责播放与控制。预览与对话页共用[角色动画](../../../../apps/web/src/live2d/kurisu)，其中 `life.ts` 生成视线和眨眼，`face.ts` 处理眼部高光、脸红和口型。修改源码后需重新构建预览。

测试页按部署时的人设选择形象。`kurisu` 使用白大褂胸像，保持微笑待机和独立视线。竖屏会随屏幕宽度调整取景，给头发摆动留出空间。运行 `VITE_PERSONA=kurisu pnpm dev` 可在本机查看对话页，打开 `?demo` 可用内置台词检查口型。离线预览保留胸像、全身像和十组表情动作的单独播放与连播。

- 从一个空目录运行 `node /path/to/Amadeus-beta/apps/web/scripts/kurisu-v4/draw.cjs`，加参数 `full` 绘制全身。需要本机 Chrome，分层 PSD、SVG 和 PNG 会写入当前目录下的 `redraw/`。绑定步骤见[后台自动绑定实验](../../../../docs/background-rig.md)。
- `physics.mjs` 从 `work/*-stock.json` 调校发束物理，`expressions.mjs` 与原有六组对话动作生成十段表演，`idle.mjs` 采样原生待机和眨眼。运行 `pnpm --filter @amadeus/web test` 可在内存中重新生成这些数据，逐项核对模型、PSD、物理和动作文件。

## 已做的检查

[发束和视线](motion.md) · [帧率](fps.md) · [表情连播](expressions-fps.md) · [基础模型](checks.md) · [光标独立性](pointer.md) · [原生待机](native-idle.md) · [语音联动](overlap.md) · [视频](video.md)

每份检查附同名 JSON。各模型的 motions.md 和 motions.json 是十个动作的逐段渲染统计。preview 目录的静态图与 report.json 来自初次绑定检查，运行效果以新版播放器为准。

## 来源与验证范围

- 角色为《命运石之门》的牧濑红莉栖。白大褂造型根据项目负责人提供的 [reference.jpg](reference.jpg) 重新分层绘制，使用 PSD2Live 3.15.0 绑定，在 Cubism Web SDK 5-r.5 上预览。参考图和角色的权利归原权利人，仓库未附第三方角色或参考图的独立授权。
- [C1.wav](C1.wav) 是用[本机 Qwen3-TTS VoiceDesign](../../../../docs/background-media.md) 合成的中文口型测试句「等一下，这个数字不对」。仅包含测试音频，未附模型权重或单独的音频许可。

每套自动导出各有 12 条提示，涉及同名图层、闭嘴与张嘴底稿的差异、前发绘制顺序和编辑图集未重排，记录在 source.json。已验证 Web 运行时，尚未在 Cubism Editor 验证打开、保存和再次导出。
