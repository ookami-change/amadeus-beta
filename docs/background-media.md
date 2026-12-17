# macOS 后台声线和口型检查

用于 Apple Silicon 上的 VL0 初选和客户端回归。运行时无前台窗口，不播放声音，不用麦克风，不接付费接口。输入只来自 [Voicebox 指南](08-voicebox-guide.md) 的 C1–C3 和第 5 节台词。来源限制和后续人工验收见 [声线试验任务单](tasks/voice-lab.md)。

## 首次准备

使用仓库要求的 Node、pnpm、Python 3.12，以及本机 Google Chrome 和 uv。先阅读 [Live2D 许可说明](../apps/web/public/models/SOURCE.md)，同意后才运行 SDK 下载。以下命令在仓库根目录执行，工作目录应在 Git 之外。

```bash
umask 077
export AMADEUS_MEDIA_HOME="$HOME/.local/share/amadeus-background"
base="$AMADEUS_MEDIA_HOME"
rev=5c390979e4b93af5f2932f90742ca99c7dd04687
mkdir -p "$base/checks"
pnpm install --frozen-lockfile
pnpm download:live2d
uv venv --python 3.12 "$base/voice-env"
uv pip install --python "$base/voice-env/bin/python" "mlx-audio==0.6.12"
"$base/voice-env/bin/hf" download mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-4bit \
  --revision "$rev" --local-dir "$base/voicedesign/$rev" \
  --include '*.json' --include '*.txt' --include '*.safetensors' --max-workers 1
```

这里使用 [Qwen3-TTS VoiceDesign 的 MLX 社区 4 位转换版](https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-4bit/tree/5c390979e4b93af5f2932f90742ca99c7dd04687)，结果可能与原始精度权重不同。保留版本、种子和输入，比较时以实际导出的 WAV 为准。该模型不需要 Voicebox 窗口或常驻服务。

## 执行

```bash
# 一次生成三份同句样音，逐份验证
bash scripts/media-check.sh

# 只测一个候选、一句台词
bash scripts/media-check.sh --candidate C1 --line 7 --seed 3

# 只测 Live2D，可在末尾附一个本机 WAV 绝对路径，默认用仓库 sample.wav
pnpm --filter @amadeus/web check:poses "$base/checks"
```

组合脚本以低优先级串行执行，按工作目录加互斥锁。每轮在 `checks/run-*` 生成独立目录。先完成生成并退出 Python 进程释放模型，再逐一启动静音的临时 Chrome。浏览器请求由进程内拦截，只提供本轮 WAV、内存中的构建结果、Cubism 运行库和示例模型，不对外监听。无需把检查目录挂到网站。

- `vl0-*/index.html` 手动试听，默认不播放。`source.json` 记录文本、描述、种子、版本、采样率、峰值、削波样本数和 WAV 哈希。
- `C*/cubism-*/index.html` 查看中立姿势和版权声明。`report.json` 记录输入哈希、姿势与音频检查。单独执行网页检查时在指定输出目录生成 `cubism-*`。
- 每轮检查进程退出码。失败时可能留下部分样音，不能据此判定整批已通过。所有产物和权重只保存在本机。

## 检查边界

借鉴 [animate-layered-2d-puppets 固定版本](https://github.com/marko1616/marko-inochi2d/blob/4de14a9b39ca5bb1f1fa4fa852fdc50b13574cc1/skills/animate-layered-2d-puppets/SKILL.md) 的单通道隔离和 A → B → A 复现检查。现有 Cubism 渲染器每次只改变一项，冻结物理时间。张嘴、闭眼、视线、转头各自应有至少 8 个像素变化，回到中立时最多残留 2 个。任一 RGBA 分量变化超过 8 才计数。

WAV 经 OfflineAudioContext 解码，用项目的五元音估计器分析 1024 个样本的窗口，步长 20 ms。选强度最大的有效窗口驱动一次模型，检查张嘴、像素变化、归位。静音应失败。此项仅覆盖从音频到静态口型的通路，连续同步、动作自然度、声线稳定性和真机帧率还需另行验收。

自有立绘进入绑定时再做图层单显、遮挡、锚点和接缝检查。技能不含把 PSD 转成 Cubism 网格、变形器或 moc3 的工具。本检查沿用官方示例，未经确认不替换项目模型。
