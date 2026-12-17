# 后台自动绑定实验

L2D-3 的本地试验入口。用分层 PSD 构建可由现有 Cubism Web 运行时加载的模型，并在无头 Chrome 检查动作。不会更改客户端的默认模型，不会发送素材，也不会启动常驻服务。初始准备需要联网，后续可离线运行。

## 首次准备

适用于 Apple Silicon macOS、Python 3.12、Node 22、pnpm 10 和 Chrome。仓库根目录执行。先按 [Live2D 许可说明](../apps/web/public/models/SOURCE.md) 确认是否可下载 SDK。工具安装在 Git 之外，默认使用 `~/.local/share/amadeus-background/autorig`。可在准备前将 `AMADEUS_MEDIA_HOME` 设为本机专用目录。

```bash
pnpm install --frozen-lockfile
pnpm download:live2d
uv run --no-project --python 3.12 python scripts/rig-local.py --setup
```

使用 [PSD2Live v3.15.0](https://github.com/tsunehimatoi/psd2live/releases/tag/v3.15.0) 的独立命令行工具。该版 macOS 无头包会提示缺少 `/algorithm-plugins/body-arms/runtime.jar`。安装器对两个发行包做 SHA-256 校验，从同版本完整发行包补齐与无头工具内置清单哈希匹配的 7 个 Java 模块。只运行 macOS 无头包附带的 Java，不调用 Linux 可执行程序。第三方程序和资产都不进 Git。发行前须另行核对原画、模型、工具和 SDK 的许可。

## 运行

优先使用原图层，分离眉、眼白、瞳孔、睫毛和口型，保留正确堆叠关系。自动识别依赖图层命名，扁平合并的整张立绘需要先拆层。仅处理可信来源的 PSD 和短 WAV。

```bash
uv run --no-project --python 3.12 python scripts/rig-local.py /path/to/layered.psd --wav /path/to/line.wav
```

不传 `--wav` 时用仓库的 sample.wav。也可传入 [本地 VoiceDesign](background-media.md) 生成的 C1.wav。工作目录与声线批处理共用一把锁，限制 Java 并行度为 2，堆上限 2400 MiB。编译器禁网，Chrome 使用独立的静音无头进程。无需登录、麦克风或前台桌面。

### 仅用于 See-through 闭嘴线稿的试验选项

- 全身、已分左右眼的 PSD 可追加 `--guide-mouth --mesh 48`。
- 头部、两个眼睛共用图层的 PSD 可追加 `--guide-mouth --split-eyes`。在蒙版的低透明度间隙拆分眼白、瞳孔、睫毛和眉毛，保留画布坐标。实测可避开该版 FittedEyeMotion.sideAt 的浮点区间错误。
- `--guide-mouth` 只对扁平图层列表中的单个可见 mouth 图层生效。由深色唇线估计位置、宽度和倾斜，在独立绑定输入中以参数化的唇缘、口腔、牙齿和舌面占位替代闭嘴线。占位层不是原稿，不用于正式交付。已有完整嘴部素材时省略这两个选项。
- 不论采用哪个方案，原 PSD 均不被改写。脚本拒绝无法可靠定位的特殊输入，请保留报错并复核图层。

## 查看结果

每次独立建目录 `autorig/jobs/bind-*/`，命令成功后打印离线预览位置。

| 文件 | 用途 |
| --- | --- |
| `source.json`、`compiler.log` | 输入和输出哈希、试验选项、绑定摘要、导出警告 |
| `work/avatar.psd` | 实际送入绑定工具的分层文件 |
| `model/avatar.cmo3` | 供 Cubism Editor 另行复核的工程候选 |
| `model/avatar.model3.json` | 运行时入口。保留同目录的 moc3、纹理、物理和其他资源 |
| `cubism-*/index.html` | 六个姿势及检查报告 |
| `cubism-*/player.html` | 离线 WebGL 预览。可缩放、暂停、跟随鼠标视线。音频默认静音，手动播放时测试口型 |

预览文件内嵌本机模型、测试 WAV 和 Cubism 运行库，**不要上传或发布**。手工复查面部遮挡、闭眼、口型开合、侧转露底与发根。检查使用单通道变化及回到中立姿势的像素偏差，同时实际播放一遍离线页面的静音音轨，检查嘴部权重升高并回落。仅有像素变化不保证嘴巴确实张开。Editor 工程未做图形界面往返验证，需关注中立姿势偏差、眉毛遮挡和图集重组警告。
