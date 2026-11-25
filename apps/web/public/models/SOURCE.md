# 示例模型

形象演示（L2D-1 起）用的是 Live2D 官方示例模型 **桃瀬ひより（Hiyori）**，随 Cubism SDK for Web 5-r.5 发布。

- 获取：在仓库根目录运行 `pnpm download:live2d`。脚本从 `https://cubism.live2d.com/sdk-web/bin/CubismSdkForWeb-5-r.5.zip` 下载 SDK，校验 SHA-256，把 `Samples/Resources/Hiyori` 放到 `public/models/hiyori/`。**不入库。**
- 许可：Live2D《无偿提供素材使用许可协议》（Free Material License，1.6 版，2025-02-03 修订），加上示例模型的单独条款（1.7 版，2026-01-29 更新）。
  - Hiyori 属于「Live2D 原创角色」。个人、学生、同人社团，以及最近一个财年销售额不足 1000 万日元的小企业，可以用于商业或非商业目的；中型和大型企业只能内部使用
  - Hiyori 的单独条款：**不得对角色设计做任何改动**
  - 用到的作品里必须写版权声明。页面上写的是：「This content uses sample data owned and copyrighted by Live2D Inc.」
  - 条款：<https://www.live2d.com/eula/live2d-free-material-license-agreement_en.html>、<https://www.live2d.com/eula/live2d-sample-model-terms_en.html>
- **公网托管还没确认**：协议里「Distribute」包括放到公网服务器上，2.1.3 授予了 Distribute；但 4.1.1 禁止未明确许可的「Redistribute」，而它的定义也包括放到服务器上。把测量页发布到公网之前，要负责人决定是否接受这个不确定，或者先问 Live2D。

SDK 本身（Framework、Core、着色器）的许可见 `docs/09-live2d.md` §6。

角色不是克劳德。克劳德的正式模型还没到，这里只验证渲染、待机、视线和口型。

## 已作废

M0 的 VRM 演示用的是 VRoid Studio β 的 CC0 示例 Vita（`madjin/vrm-samples` 镜像）。负责人 2026-11-25 放弃 3D 方案，VRM 演示和 `pnpm download:vrm` 已删除。
