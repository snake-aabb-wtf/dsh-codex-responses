# DSH Codex Responses

简体中文 · [English](README.en.md)

在 DeepSeek Harness Desktop 中使用 ChatGPT 订阅的 Codex 模型。DSH `0.2.2-rc.1` 起的 0.2 系列和 `0.3.0-rc.1` 起的 0.3 系列共用一个安装包。使用插件 `0.5.11` 的用户可以直接升级，保留原有登录凭据和悬浮窗设置。插件负责设备码登录、OAuth 刷新和模型目录，DSH 负责对话、审批和工具执行。

## 安装与登录（Windows Desktop）

1. 在本目录运行 `npm pack`，生成包含源码和客户端 bundle 的 `dsh-codex-responses-0.7.0.tgz`。
2. 使用 Desktop 自带的 CLI 运行 `dsh plugin --profile desktop add --ignore-scripts "<tgz 的绝对路径>"`。本地包可直接加载，无需批准依赖的构建脚本。
3. 在 **插件** 页点击 **刷新**，在 **已安装插件** 中启用 `dsh-codex-responses`，确认组件显示 **运行中**。
4. 打开 **设置 → ChatGPT**，点 **使用设备码登录**。复制设备码，点 **打开 OpenAI 验证页面**，在浏览器中输入设备码并授权。
5. 在会话的模型选择器中，从 **ChatGPT Subscription** 分组选择模型和推理档位。

登录后，插件约每五分钟同步一次 Codex 模型目录。**设置 → ChatGPT** 显示模型数量和目录来源，包括在线目录、当前账号上次同步的目录和内置目录。

模型目录会按客户端版本变化。插件每次同步时读取 `CODEX_HOME`（默认 `~/.codex`）下 `models_cache.json` 的 `client_version`，每六小时向 npm 查询一次 `@openai/codex` 的稳定版，并与上次成功同步时使用的版本比较，选取最新的有效版本。npm 请求不携带登录凭据，查询失败后约五分钟重试。桌面端在当前配置的 `dsh-codex-client.json` 中仅保存版本号。没有可用版本时，首次加载使用内置目录。模型和访问权限始终由 DSH 当前登录的账号决定。

## 用 Codex 订阅生图

生图需要 Standard 等允许使用插件工具的模式。DSH 0.3.0-rc.4 的内置 Chat 模式只开放可用的网页搜索和抓取工具。没有工作目录时，本地参考图须使用绝对路径。

可以说「生成一张透明背景的橙色小猫贴纸」或「把之前的小猫改成蓝色」。统一工具 `codex_generate_image` 每次生成或编辑一张图片。旧版 `codex_edit_image` 的结果仍可查看和引用。

- 编辑时可按顺序选 1–5 张参考图。references 支持本轮上传、最近一次 Codex 结果和 recent（本会话最近五张上传图及 Codex 结果，1 表示最新）。也可单独用 `referenced_image_paths` 指定 PNG、JPEG 或 WebP 文件。DSH 逐个询问是否允许读取并上传到 ChatGPT，合计最多 24 MiB。
- `transparent_background` 可显式指定透明背景，默认不透明。实验性 `gif` 支持 2–16 帧、每帧 20–2000 毫秒，取决于上游账号权限。返回的路径指向 GIF 动图原件。通过会话引用再次编辑时使用静态帧。
- 在 **设置 → ChatGPT → 每轮图片请求上限** 选择 1–5 次，默认 1 次。每次提交都会占用本轮次数，失败不自动重试。生成和编辑使用当前 ChatGPT 账号额度。服务端提供重置时间时，限额提示会显示该时间。

生成或编辑成功后，工具只返回完成消息和原件保存路径。插件不显示图片卡片，也不自动把图片发给对话模型。模型需要查看图片时，可按 DSH 权限读取该路径。

## 悬浮窗与 API 标价估算

登录后，**设置 → ChatGPT** 的登录管理卡显示邮箱、套餐、已用和剩余额度以及重置时间。在同一页面开启 **悬浮窗**，并从 **显示内容** 里勾选要查看的项目。悬浮窗默认关闭，API 标价估算默认勾选。

- **账号与套餐**显示邮箱和套餐名称。
- **Codex 额度**显示各用量窗口的剩余百分比和重置时间。额度约每分钟刷新一次，悬浮窗展开和折叠时共用同一读数。缓存读数标为「上次」。
- **API 标价估算**按模型的 token 用量和 OpenAI Standard API 标价，计算当前会话和此桌面配置下的累计金额。计入范围为 ChatGPT Codex 订阅请求，分叉继承的用量归入原会话。出现未计价请求或缺失记录时，金额显示为已计价小计。插件自动同步并缓存费率。[OpenAI Standard API 标价](https://developers.openai.com/api/docs/pricing)

点击标题栏折叠或展开，拖动标题栏移动窗口。展开面板和折叠胶囊都可以在松手时平滑吸附到左、右、上、下四边。折叠时左右贴边为竖向胶囊，上下贴边为横向胶囊。贴边后，详情从所贴边缘向窗口内侧展开，拖离边缘可恢复自由摆放。设置页可以重置位置。关闭悬浮窗或升级插件时会保留勾选和位置。

将折叠胶囊拖到左边缘或右边缘附近松手，它会滑到窗边并切换为竖排。点击竖胶囊向窗内展开详情，拖离窗边再松手即可恢复横排。

### 费率核验

插件用精确模型 ID 查询 OpenAI 模型页和 Standard 价格表。两份资料齐全时交叉核对，约每六小时刷新。单页暂不可用或版式无法识别时，另一页如能独立提供有效费率，插件会先使用该费率，约五分钟后重试。遇到价格冲突、计价单位不明或缺少必要档位时，悬浮窗提示原因，并在有效期内沿用已验证的费率。没有适用价格的请求暂不计入金额，费率恢复后自动重算。

估算按整笔请求的输入量选择上下文档位，缓存写入按默认保留时长计价。金额仅供对照 API 标价，不代表订阅实际扣费，也不包含工具调用附加费。

## 凭据与卸载

DSH 凭据服务以 `dsh-codex/codex-responses` 为键保存插件的 OAuth grant，默认存放在 `$DSH_HOME/.credentials.yaml`。

卸载时，在 **设置 → ChatGPT** 点击 **退出登录** 清除该插件的登录凭据，再从 **插件** 页卸载。

## 版本差异与验证

DSH 0.2.2 通过工具注册条件控制生图工具的可见性，0.3 使用按 Agent 注册的工具目录。两条路径遵循宿主审批。0.2.2 的 Pi-AI 适配器使用宿主通用的图片输入 Token 估算。悬浮窗仍按请求实际返回的用量与模型费率估算金额。

发布前使用同一份源码打包测试 0.2.2-rc.1、0.2.2-rc.5、0.3.0-rc.1 和 0.3.0-rc.4。定期检查还会测试 npm 的 `@deepseek-ai/dsh-tools@next` 对应版本。

`npm run check` 检查语法，`npm pack --dry-run` 检查发布内容。安装目标版本的 DSH 测试依赖后，运行 `npm test`。在 Windows 上也可以用 Desktop 内置运行时执行测试。

```powershell
$app = "$env:LOCALAPPDATA/Programs/DeepSeek Harness"
$env:ELECTRON_RUN_AS_NODE = '1'
$env:DSH_TEST_RUNTIME = "$app/resources/app.asar/dsh"
& "$app/DeepSeek Harness.exe" --expose-internals --require ./test/desktop-runtime.cjs --test --test-isolation=none test/*.test.mjs
```

测试使用合成 OAuth grant 和 SSE 响应。

## 内置自动电脑操作（DSH 0.3.0-rc.2 起）

rc.4 在 Windows 和 macOS 上默认开启电脑操作，并由 DSH 提供内置 computer-use 技能。已有显式设置继续生效。请在 **插件 → 内置插件配置 → 自动电脑操作** 中核对开关，用 Standard 模式新建会话，选择支持图片输入的模型，例如 GPT-6-Luna。首次操作应用时请核对 DSH 的审批对象。可以用空白画图窗口测试，让模型只截取该窗口，切换铅笔后再次截图核实，不绘制或保存。

插件原样传递 DSH 的工具描述，不追加提示词。插件自带的图片生成和编辑工具仍会声明各自的用途及参数。DSH 仍负责应用审批、工具执行和截图存储。多次观察会增加模型输入用量。
