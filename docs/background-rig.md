# 后台自动绑定实验

L2D-3 的本地试验入口。用分层 PSD 构建可由现有 Cubism Web 运行时加载的模型，并在无头 Chrome 检查动作。不会更改客户端的默认模型，不会发送素材，也不会启动常驻服务。初始准备需要联网，后续可离线运行。

已绑定的[白大褂版 Kurisu V4](../assets/live2d/kurisu/v4/README.md) 包含胸像、全身、分层 PSD 和预览说明。查看这两套模型可直接构建本地预览，无需重复绑定。

## 首次准备

适用于 Apple Silicon macOS、Python 3.12、Node 22、pnpm 10 和 Chrome。仓库根目录执行。先按 [Live2D 许可说明](../apps/web/public/models/SOURCE.md) 确认是否可下载 SDK。工具安装在 Git 之外，默认使用 `~/.local/share/amadeus-background/autorig`。可在准备前将 `AMADEUS_MEDIA_HOME` 设为本机专用目录。

```bash
pnpm install --frozen-lockfile
pnpm download:live2d
uv run --no-project --python 3.12 python scripts/rig-local.py --setup
```

使用 [PSD2Live v3.15.0](https://github.com/tsunehimatoi/psd2live/releases/tag/v3.15.0) 的独立命令行工具。该版 macOS 无头包会提示缺少 `/algorithm-plugins/body-arms/runtime.jar`。安装器对两个发行包做 SHA-256 校验，从同版本完整发行包补齐与无头工具内置清单哈希匹配的 7 个 Java 模块。只运行 macOS 无头包附带的 Java，不调用 Linux 可执行程序。PSD2Live 和 Cubism SDK 由本机安装。发行前须另行核对原画、模型、工具和 SDK 的许可。

## 运行

优先使用原图层，分离眉、眼白、瞳孔、睫毛和口型，保留正确堆叠关系。自动识别依赖图层命名，扁平合并的整张立绘需要先拆层。仅处理可信来源的 PSD 和短 WAV。

```bash
uv run --no-project --python 3.12 python scripts/rig-local.py /path/to/layered.psd --wav /path/to/line.wav
```

不传 `--wav` 时用仓库的 sample.wav。也可传入 [本地 VoiceDesign](background-media.md) 生成的 C1.wav。工作目录与声线批处理共用一把锁，限制 Java 并行度为 2，堆上限 2400 MiB。编译器禁网，Chrome 使用独立的静音无头进程。无需登录、麦克风或前台桌面。

### 仅用于 See-through 闭嘴线稿的试验选项

- 全身、已分左右眼的 PSD 可追加 `--guide-mouth --mesh 48`。嘴部只有二三十像素时，可再加 `--double-resolution`。在生成唇线前将试绑副本的坐标、像素和蒙版扩大两倍，使拟合网格和唇缘有更多采样点。仅用于小尺寸、各层已裁边的栅格稿。实测全身样稿 2048 图集从 1 页增加到 3 页，放大不能补回原画缺失的细节。
- 头部、两个眼睛共用图层的 PSD 可追加 `--guide-mouth --split-eyes`。在蒙版的低透明度间隙拆分眼白、瞳孔、睫毛和眉毛，保留画布坐标。实测可避开该版 FittedEyeMotion.sideAt 的浮点区间错误。
- 如果深色睫毛和浅灰眼皮褶线画在一层，可追加 `--clean-lashes`。它在左右睫毛图层各自的蒙版上沿连续粗笔画裁去上方阴影。每眼有效深色范围至少宽 70、高 15 像素。带眼妆、多重睫毛或原本已分层时请省略。
- `--guide-mouth` 只对扁平图层列表中的单个可见 mouth 图层生效。由深色唇线估计位置、宽度和倾斜，在独立绑定输入中以参数化的唇缘、口腔、牙齿和舌面占位替代闭嘴线。占位层不是原稿，不用于正式交付。已有完整嘴部素材时省略全部试验选项。
- 不论采用哪个方案，原 PSD 均不被改写。脚本拒绝无法可靠定位的特殊输入，请保留报错并复核图层。

### 持书全身稿和发带头像稿

已知图层布局的试绑副本可以显式启用两套配置。以下命令从仓库根目录执行，输入路径替换为本地文件。

```bash
uv run --no-project --python 3.12 python scripts/rig-local.py /path/to/normal.psd --guide-mouth --double-resolution --mesh 48 --outfit book
uv run --no-project --python 3.12 python scripts/rig-local.py /path/to/head.psd --guide-mouth --split-eyes --clean-lashes --outfit portrait
```

- `book` 的披肩边缘使用当前 1280 × 1280 全身稿的坐标。试绑前沿披肩的下缘修整袖子蒙版。渲染时肩部跟随披肩附近的网格，手腕和指尖跟随书，肘部平滑过渡。挥手时仅角色右臂（画面左侧）松书，保留原袖子和另一只手的书角约束。转腕时收起原握姿，换成程序绘制的掌心，落下后恢复握姿。暂不支持翻页。
- `portrait` 的白色发带和衣服共用一层，发带位于该网格上方的独立区域。发带沿头顶弧面投影，花饰和后发里画出的半个蝴蝶结共用固定点处的切面，最后跟随前发根部的平移和歪头。左右转脸和俯仰会改变饰物的可见宽度和倾角。耳坠与后发重叠处共用局部约束。
- 两套配置都衰减远端后发对头部的跟随。独立微风使用三段阻尼弹簧，长发比刘海更容易被风吹动。切到「固定姿势看风动」后开关「微风」观察收敛，切到「左右歪头」复查遮挡。全身版可以选择「上半身」。要单看发带和花饰的透视，选「左右转脸」，此模式不叠加歪头。
- 「挥手」「点头致意」「摇头」各播放一次，可暂停，结束后回到所选模式。动作按已播放的秒数采样，保留原有语音口型。两版的张开手掌及头像稿画面外的衣袖由 Web 运行时补绘，手指随手腕摆动。挥手时若面部特写会裁掉手，画面会切回头像全图或持书稿上半身。切换握姿时的轮廓、袖口及手指细节需目视复查。
- 生成的 `model3.json` 增加 `AmadeusOutfit` 字段。只有标记过的模型在 Amadeus Web 运行时和离线预览中启用这些约束。单独用第三方播放器打开 moc3 不包含这部分行为。更换立绘、构图或分层后需要重新校准袖口、发带和耳坠的位置，其他稿件请省略 `--outfit`。

### 对话动作

给独立分层稿追加 `--reactions`，在本次导出的模型目录写入六个标准 Cubism 动作，注册到 `avatar.model3.json` 的 `FileReferences.Motions`。例如：

```bash
uv run --no-project --python 3.12 python scripts/rig-local.py /path/to/portrait.psd --reactions --guide-mouth --mesh 48 --wav /path/to/line.wav
```

示例用于只有闭嘴线稿的 PSD。已有完整口型时去掉 `--guide-mouth`。对话动作和 `--outfit` 分开试绑，旧稿的发带、书和手腕约束依赖程序姿势，无法直接跟随外部动作曲线。

| 动作组 | 播放器按钮 | 观察点 |
| --- | --- | --- |
| ReactListen | 倾听 | 轻点头，视线保持在说话人附近 |
| ReactQuestion | 追问 | 单眉抬起，头部稍后偏向一侧 |
| ReactCorrect | 纠正 | 短促摇头，接一个落点明确的点头 |
| ReactReflect | 思考 | 看向斜上方，先把视线移回来再转正 |
| ReactDeflect | 被夸 | 先移开眼神，再别过脸，最后回看 |
| ReactStay | 陪伴 | 收下巴，放松眉眼，身体微微前倾 |

动作曲线按本次导出的 `avatar.cdi3.json` 过滤。缺少眉角、嘴角或脸颊等参数时会省略对应曲线。即使模型有参数，也需要检查是否绑定了可见的图层。六个动作均不占用眨眼、呼吸和元音控制参数。

在离线预览中手动选择动作，切到「固定姿势」可以排除待机影响。播放语音时可叠加动作，拖动音轨只定位口型。预览器直接读取导出的动作文件，未改动实时会话的默认模型或动作触发逻辑。

## 查看结果

每次独立建目录 `autorig/jobs/bind-*/`，命令成功后打印离线预览位置。

| 文件 | 用途 |
| --- | --- |
| `source.json`、`compiler.log` | 输入和输出哈希、试验选项、绑定摘要、导出警告 |
| `work/avatar.psd` | 实际送入绑定工具的分层文件 |
| `model/avatar.cmo3` | 供 Cubism Editor 另行复核的工程候选 |
| `model/avatar.model3.json` | 运行时入口。保留同目录的 moc3、纹理、物理和其他资源 |
| `cubism-*/index.html` | 六个姿势、面部特写对照与检查报告 |
| `cubism-*/face.png` | 由眼睑和嘴部的实际变化定位并重新渲染。上排为眨眼的五个时刻，下排为五个独立元音 |
| `cubism-*/tilt.png` | 启用服饰配置时渲染左右歪头和中立姿势。报告同时记录后发位移、饰物或持书锚点间距变化 |
| `cubism-*/turn.png` | 发带头像左右转脸 26° 和正面。花饰跨度取两个网格标记点的横向间距。歪头时在相同侧转角度下检查固定点距离，并单测无侧转的歪头 |
| `cubism-*/wave.png` | 抬手与挥手的两个方向。以同姿势、未抬手的画面为基线检查手掌区域，另测动作结束后与中立姿势的像素差 |
| `cubism-*/report.json`、`report.md` | 姿势及语音轨迹的像素变化与复位结果 |
| `cubism-*/player.html` | 离线 WebGL 预览。默认静音。可切到面部特写、四分之一速看眨眼、半速播放语音或拖动音轨停在指定口型 |

### 口型与眨眼

- 开合与唇形按五元音权重混合，共用攻放曲线。检测到 `ParamMouthPuckerWiden` 才使用试绑映射，按可用参数叠加圆唇和下眼睑动作。普通模型保留标准开合和嘴型控制。
- 实时通路按音频播放时钟逐帧更新，暂停、跳转或结束会清掉残留权重。离线播放器用已解码的短音轨按 10 ms 计算控制点，在播放时钟上插值，拖动到同一位置能复现相同口型。元音来自音频估计，无法精确区分所有辅音和每个音素。
- 眨眼采用快闭、短暂停留、缓开，左右眼相差 6 ms。长句后遇到短暂停顿时，可以把即将发生的眨眼略微提前。可执行 `pnpm --filter @amadeus/web test` 复测多种帧率、短停顿、跳播、图层坐标与蒙版。
- 视觉复核时先看完全闭眼时眼白和瞳孔是否遮住，再看 U 和 O 的收拢程度、换音时嘴角变化、句尾是否收口。全身稿放大后重点看内眼角碎线和唇缘折点。

预览文件内嵌本机模型、测试 WAV 和 Cubism 运行库，**不要上传或发布**。手工复查面部遮挡、闭眼、口型开合、侧转露底与发根。检查使用单通道变化及回到中立姿势的像素偏差，同时实际播放一遍离线页面的静音音轨，检查嘴部权重升高并回落。仅有像素变化不保证嘴巴确实张开。Editor 工程未做图形界面往返验证，需关注中立姿势偏差、眉毛遮挡和图集重组警告。
