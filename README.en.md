# DSH Codex Responses

[简体中文](README.md) · English

Use Codex models from your ChatGPT subscription in DeepSeek Harness Desktop `0.3.0-rc.1` and `0.3.0-rc.2`. For DSH `0.2.2-rc.3` through `0.2.2-rc.5`, keep plugin `0.5.11`. The plugin handles device-code sign-in, OAuth token refresh, and model discovery. DSH manages conversations, approvals, and tool execution.

## Installation and sign-in on Windows

1. Run `npm pack` from this directory to create `dsh-codex-responses-0.6.5.tgz`, which contains the plugin source and client bundle.
2. Run `dsh plugin --profile desktop add --ignore-scripts "<absolute-path-to-tgz>"` with the Desktop CLI. The tarball loads directly without running dependency build scripts.
3. Refresh **Plugins**, enable `dsh-codex-responses` under installed plugins, and check that its component is running.
4. Open **Settings → ChatGPT** and select **Sign in with a device code** (使用设备码登录). Copy the code, select **Open the OpenAI verification page** (打开 OpenAI 验证页面), then enter the code and authorize sign-in in your browser.
5. In the conversation's model picker, select a model and reasoning level from the **ChatGPT Subscription** group.

After sign-in, the plugin refreshes the Codex model catalog about every five minutes. **Settings → ChatGPT** shows the model count and identifies the active catalog. It can use the live catalog, the latest catalog saved for the current account, or the built-in catalog.

Codex varies the catalog by client version. Each refresh checks `client_version` in `models_cache.json` under `CODEX_HOME` (default `~/.codex`). The plugin also checks the stable `@openai/codex` release on npm every six hours without sending login credentials. Failed checks retry after about five minutes. The newest valid version from those sources and the last successful sync wins. Desktop saves only the version in the current profile's `dsh-codex-client.json`. With no version available on first load, the plugin uses its bundled catalog. The account signed in through DSH determines model access.

## Generate images with your Codex subscription

Ask for an orange kitten sticker on a transparent background or ask to change a previous kitten to blue. The unified `codex_generate_image` tool generates or edits one image per call. Earlier `codex_edit_image` results remain visible and reusable.

- Use `references` to select 1–5 ordered inputs from the current upload, latest Codex result or `recent` (the last five uploads and Codex results in this session, newest first starting at 1). Alternatively use `referenced_image_paths` for PNG, JPEG or WebP files. DSH asks before reading and uploading each file to ChatGPT. The combined limit is 24 MiB.
- `transparent_background` selects transparency and defaults to false. Experimental `gif` output accepts 2–16 frames at 20–2000 ms per frame, subject to upstream availability. Open the original GIF from its card. Chat and subsequent edits use a still preview.
- **Settings → ChatGPT → 每轮图片请求上限** allows 1–5 submissions per turn, default 1. Failed submissions count and are not retried automatically. Generation and editing use the signed-in ChatGPT subscription. Limit errors show the reset time when supplied.

DSH passes each generated or edited image to the selected vision model in the same turn, including vision models from other providers. Text-only models receive a text result. For example, ask the agent to “Create an illustration for the sign-in page, review it, and use it on the page.” When DSH supplies a readable attachment path, the agent can copy the image into the project.

## Overlay and API price estimates

Once signed in, the account card in **Settings → ChatGPT** shows your email, plan, usage, remaining allowance, and reset times. On the same page, enable **Overlay** (悬浮窗) and select what to show under **Display content** (显示内容). The overlay starts off, with the API price estimate selected by default.

- **Account and plan** (账号与套餐) shows your email and plan name.
- **Codex usage** (Codex 额度) shows the remaining percentage and reset time for each usage window. The expanded and collapsed overlay share a reading that refreshes about once per minute. Cached readings are labeled **Last recorded** (上次).
- **API price estimate** (API 标价估算) applies OpenAI's published standard API rates to token usage by model. It shows an estimate for the current conversation and a cumulative estimate for this Desktop profile. The estimate covers ChatGPT Codex subscription requests. Usage inherited by a fork is counted in the original conversation. When records or prices are missing, the display shows the subtotal for priced requests. The plugin refreshes and caches the rates automatically. [OpenAI standard API pricing](https://developers.openai.com/api/docs/pricing)

Click the title bar to collapse or expand the overlay, or drag it to move the overlay. Both the expanded panel and the collapsed pill glide to any of the four edges when released nearby. The pill is vertical on the left or right and horizontal at the top or bottom. While docked, the details panel expands inward from its edge. Drag away from the edge to place it freely. You can reset its position in Settings. Your selections and position are saved when you close the overlay or upgrade the plugin.

Release the collapsed pill near the left or right edge to slide it into a vertical dock. Click the docked pill to expand it toward the center of the window. Drag it away from the edge and release it to return to the horizontal layout.

### Rate verification

The plugin matches exact model IDs on OpenAI model pages and the Standard pricing table. It cross-checks both sources about every six hours. If one page is unavailable or its layout changes, the other can supply independently verified rates. The plugin retries after about five minutes. When prices conflict, units are unclear or a required tier is missing, the overlay shows the issue and uses previously verified rates while valid. Requests without applicable rates remain outside the subtotal until rates become available and the estimate is recalculated.

The total input count determines the context tier for the entire request. Cache writes use the default retention period. Estimates reflect API token prices and exclude tool fees. They do not measure actual subscription charges.

## Credentials and uninstallation

The DSH credential service stores the plugin's OAuth grant under the key `dsh-codex/codex-responses`. The default storage path is `$DSH_HOME/.credentials.yaml`.

To uninstall, select **Sign out** (退出登录) in **Settings → ChatGPT** to clear the plugin credentials, then uninstall the plugin from the **Plugins** page.

## Development checks

Run `npm run check` to check syntax and `npm pack --dry-run` to inspect the package contents. Install the test dependencies for the target DSH version, then run `npm test`. On Windows, you can also run the tests with the runtime bundled with DSH Desktop.

```powershell
$app = "$env:LOCALAPPDATA/Programs/DeepSeek Harness"
$env:ELECTRON_RUN_AS_NODE = '1'
$env:DSH_TEST_RUNTIME = "$app/resources/app.asar/dsh"
& "$app/DeepSeek Harness.exe" --expose-internals --require ./test/desktop-runtime.cjs --test --test-isolation=none test/*.test.mjs
```

The tests use synthetic OAuth grants and SSE responses.

## Built-in Computer Use (rc.2)

Enable Computer Use in the built-in plugin settings and select a vision model such as GPT-6-Luna. Check the target app in the DSH approval dialog. For a smoke test, ask the model to inspect a blank Paint window, select Pencil and check another window screenshot without drawing or saving.

The plugin forwards DSH tool descriptions unchanged without adding prompts. Its own image generation and editing tools still declare their purpose and parameters. DSH controls app approval, execution and screenshot storage. Repeated observations increase model input usage.
