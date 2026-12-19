# 每日推送到微信（电脑不用开）

每天晚上到点，云端生成一条**文字（带可点链接）+ 配图**的消息，通过 PushPlus 推到你的微信。整条链路的「定时」跑在 GitHub 上，你的电脑开着关着都不影响。

```
GitHub Actions（每天 20:00）
   ├─ 调模型生成当日文案（标题 / 摘要 / 正文 / 要点）
   ├─ 渲染一张封面 PNG 卡片
   ├─ 把图片推到本仓库的 assets 分支 → 拿到公网 https 地址
   └─ PushPlus → 微信：摘要 + 卡片图 + 完整正文（正文里的链接可点）
```

> 链接只能来自 `links.md` 白名单，模型自己编的网址会被自动删掉。

## 一次性配置

### 1. 建一个**公开**仓库

`cdn.jsdelivr.net` 只读取公开仓库，所以必须是 public。仓库名随意，比如 `daily-push`。

把本目录里的所有内容（`src/`、`package.json`、`package-lock.json`、`prompt.md`、`links.md`、`.github/`）作为仓库根目录推上去。

```powershell
cd C:\Users\potat\Documents\cc\daily-push
git init
git add -A
git commit -m "init daily-push"
git branch -M main
git remote add origin https://github.com/<你的用户名>/daily-push.git
git push -u origin main
```

### 2. 拿 PushPlus token

打开 <https://www.pushplus.plus>，用微信扫码登录，进「一对一推送」页面，复制那串 token。免费额度每天 200 条，你一天用 1 条。

### 3. 填两个 Secret

仓库 → Settings → Secrets and variables → Actions：

| 类型 | 名称 | 值 |
|---|---|---|
| Secret | `PUSHPLUS_TOKEN` | 上一步复制的 token |
| Secret | `LLM_API_KEY` | 你的模型 API Key |

可选（不填就用默认的 DeepSeek）：

| 类型 | 名称 | 例子 |
|---|---|---|
| Variable | `LLM_BASE_URL` | `https://api.deepseek.com/v1` |
| Variable | `LLM_MODEL` | `deepseek-chat` |

> 任何 OpenAI 兼容的接口都能用，改 `LLM_BASE_URL` / `LLM_MODEL` 即可。例如通义 `https://dashscope.aliyuncs.com/compatible-mode/v1`，Moonshot `https://api.moonshot.cn/v1`。

### 4. 手动跑一次

Actions → daily-push → Run workflow。

成功后微信会收到消息；`out/` 里的卡片会作为 artifact 存 7 天，出问题就看那里。

### 5. 改成你想收到的内容

编辑 `prompt.md`，就是改每天的选题。`{{date}}` 会被替换成当天日期。改完推上去即可，第二天生效。

### 6. 放链接（可选）

编辑 `links.md`，按 `- [显示文字](https://...)` 每行一条列出你希望推送里能点开的链接，去掉外面的注释即可。模型只会从这份列表里挑链接用；`links.md` 为空时，推送里不会出现任何链接。

`links.md` 是白名单，原因很实际：让模型自由写 URL 会给你每天送来编造的坏链。列表里没有的地址，脚本会在推送前自动删掉，只留下显示文字。

> 图片里的文字永远不可点（位图），所以链接只出现在消息的文字正文里。

---

## 本地预览（不推送）

```powershell
cd C:\Users\potat\Documents\cc\daily-push
npm install
copy .env.example .env
# 在 .env 里填 LLM_BASE_URL / LLM_MODEL / LLM_API_KEY
node src/index.js --dry
```

生成的 `out/card.png` 直接打开看。想光看排版不想花 token：

```powershell
node src/index.js --dry --sample
```

## 改推送时间

`.github/workflows/daily.yml` 里的 cron 是 UTC 时间，北京时间 = UTC + 8：

| 北京时间 | cron |
|---|---|
| 20:00 | `0 12 * * *` |
| 21:30 | `30 13 * * *` |
| 22:00 | `0 14 * * *` |

> GitHub 免费版的定时任务在整点前后会有十几分钟延迟，晚上推送无所谓。

## 需要知道的两件事

**仓库是公开的。** 这意味着每天的卡片图片技术上别人也能翻到（在 `assets` 分支里）。内容不敏感就没问题；在意的话，把图片托管换成自己的对象存储（腾讯云 COS / 阿里云 OSS），改 `IMAGE_URL_TEMPLATE` 即可，其余不用动。

**图片地址是每次新生成的。** 每天的图片文件名带日期（`cards/2026-12-19.png`），所以不存在 CDN 缓存旧图的问题；`assets` 分支每次都是「一个孤立提交 + force push」，仓库永远不会因为攒图片而变大，代价是历史图片会被覆盖掉。

## 出问题怎么看

| 现象 | 原因 |
|---|---|
| 没收到消息 | Actions 里看那一次运行是不是红的；日志会打印到哪一步 |
| 收到但图片裂了 | 图片 URL 没生成好，日志里有 `检查 https://...` 那几行；会自动降级成纯文字推送 |
| 模型报 401 | `LLM_API_KEY` 或 `LLM_BASE_URL` 填错 |
| 模型报 404 | `LLM_MODEL` 名字不对，或者 base url 多了/少了 `/v1` |
| PushPlus 报 903 | token 不对或已失效，重新扫码复制 |
| 卡片中文变方块 | 字体没装上，确认 workflow 里 `fonts-noto-cjk` 那一步成功 |
| 链接不显示 | 先看 `links.md` 里那条是不是在注释外面；日志里会打印 `白名单链接 N 条` |
| 链接点了打不开 | 微信对部分外部域名有限制；换本域名或被收录的站点试试 |

## 目录

```
.github/workflows/daily.yml   定时任务
src/index.js                  主流程
src/ai.js                     调模型 + 收敛输出结构
src/links.js                  链接白名单：解析、过滤、渲成 HTML
src/card.js                   封面卡片排版与 PNG 渲染
src/publish.js                图片推到 assets 分支、检查 URL 可用
src/push.js                   PushPlus，组装富文本消息
prompt.md                     每天的选题（改这里）
links.md                      允许出现的链接（改这里）
```
