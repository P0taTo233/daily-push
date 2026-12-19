# 每日推送到微信（电脑不用开）

每天晚上 20:00，云端挑出 **10 个 GitHub 热门 / 有趣的项目**，生成一条带链接的文字 + 配图消息，通过 PushPlus 推到你的微信。整条链路的「定时」跑在 GitHub 上，你的电脑开着关着都不影响。

```
GitHub Actions（每天 20:00，北京时间）
   ├─ 用 GitHub Search API 拉候选（新秀 / 命令行 / 游戏 / 好玩 / 设计 / 硬件 / 自托管 / 综合）
   ├─ 多样性选取 10 个：每种语言 ≤3、同一作者不重复、同一分类 ≤2（新秀 ≤4）
   ├─ 调模型给每个项目写一句中文介绍 + 榜单标题和导语
   ├─ 渲染一张榜单 PNG 卡片，推到 assets 分支拿公网地址
   └─ PushPlus → 微信：导语 + 卡片图 + 10 条项目（仓库名可点）
```

> 项目链接来自抓取到的数据本身，不是模型编的；`links.md` 里可以额外加固定链接。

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

### 5. 调整文案风格

编辑 `prompt.md`，改的是 AI 写标题、导语和每项一句中文时的指令。`{{date}}` 会被替换成当天日期。改完推上去即可，第二天生效。

选哪些项目、选几个、怎么保证范围广，写在 `src/trending.js` 的 `buildQueries()` 和 `pickDiverse()` 里，想改分类或比例改那里。

### 6. 放额外链接（可选）

`links.md` 里的链接会被加入白名单，可以配合 `prompt.md` 在导语里引用。不加也没关系，10 个项目的仓库链接本来就会自动带上。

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
| 抓取报 403 rate limit | 没带 `GITHUB_TOKEN` 或同一时间请求太多；脚本会等重置后重试一次。Actions 里自带 token，限额 30 次/分钟 |
| 选不满 10 个 | 看日志里每个分类的候选数；可以把 `buildQueries()` 里的 `stars:>` 阈值调低 |
| 导读变成英文 | 模型调用失败了，会自动降级用英文原简介；看日志里 `导读生成失败` 那行原因 |

## 目录

```
.github/workflows/daily.yml   定时任务
src/index.js                  主流程
src/trending.js               拉 GitHub 候选 + 多样性选取 10 个
src/ai.js                     调模型写中文导读
src/links.js                  链接白名单：解析、过滤、渲成 HTML
src/card.js                   榜单卡片排版与 PNG 渲染
src/publish.js                图片推到 assets 分支、检查 URL 可用
src/push.js                   PushPlus，组装富文本消息
prompt.md                     文案风格与选题指令（改这里）
links.md                      额外的固定链接（可选）
```
