import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildListCard, renderPng } from './card.js';
import { annotateProjects } from './ai.js';
import { fetchDailyProjects } from './trending.js';
import { publishImage, buildImageUrl, waitForImage } from './publish.js';
import { sendPushPlus, buildHtml } from './push.js';
import { parseLinks, escHtml } from './links.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const OUT = join(ROOT, 'out');

function loadDotEnv() {
  const p = join(ROOT, '.env');
  if (!existsSync(p)) return;
  for (const raw of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    if (!(k in process.env)) process.env[k] = v;
  }
}

function todayInfo(tz) {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'long',
  }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t)?.value ?? '';
  const m = Number(get('month'));
  const d = Number(get('day'));
  return {
    iso: `${get('year')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    text: `${m}月${d}日 ${get('weekday')}`,
    full: `${get('year')}年${m}月${d}日 ${get('weekday')}`,
  };
}

const SAMPLE_PROJECTS = [
  { fullName: 'astral-sh/uv', language: 'Rust', stars: 58200, category: '新秀', zh: '用 Rust 写的 Python 包管理器，装依赖快到像没装过' },
  { fullName: 'microsoft/markitdown', language: 'Python', stars: 75300, category: '新秀', zh: '把 Word、PDF、PPT 一键转成 Markdown，再喂给模型' },
  { fullName: 'tldraw/tldraw', language: 'TypeScript', stars: 42100, category: '设计', zh: '能嵌进网页的无限画布白板，开源版 Figma 手感' },
  { fullName: 'charmbracelet/glow', language: 'Go', stars: 18400, category: '命令行', zh: '在终端里把 Markdown 渲染得漂漂亮亮，读 README 很舒服' },
  { fullName: 'jesseduffield/lazygit', language: 'Go', stars: 62000, category: '命令行', zh: '给 git 配了个全键盘终端界面，暂存和 rebase 不用背命令' },
  { fullName: '1Panel-dev/1Panel', language: 'Go', stars: 25100, category: '自托管', zh: '现代 Linux 服务器管理面板，装 Docker 应用像逛应用商店' },
  { fullName: 'pomber/git-history', language: 'JavaScript', stars: 13700, category: '好玩', zh: '像刷时间线一样，看某个文件在 git 里的历次版本' },
  { fullName: 'codecrafters-io/build-your-own-x', language: '', stars: 412000, category: '综合', zh: '自己动手重造 Redis、Git、Docker，练手项目大全' },
  { fullName: 'MarlinFirmware/Marlin', language: 'C++', stars: 16800, category: '硬件', zh: '3D 打印机里最常见的开源固件，折腾机器绕不开它' },
  { fullName: 'immich-app/immich', language: 'TypeScript', stars: 74100, category: '自托管', zh: '自建 Google Photos，手机照片自动备份还带人脸识别' },
].map((p) => ({ ...p, url: `https://github.com/${p.fullName}`, description: '', topics: [] }));

function loadLinks() {
  const p = join(ROOT, 'links.md');
  if (!existsSync(p)) return [];
  return parseLinks(readFileSync(p, 'utf8'));
}

function fallbackCopy(projects) {
  return {
    title: 'GitHub 今日精选：10 个值得一看的项目',
    digest: '从今天 GitHub 上挑出来的 10 个项目，热门和有趣都有。',
    footer: '今晚就逛到这儿。',
    items: projects.map((p) => ({
      repo: p.fullName,
      zh: (p.description || '暂无简介').slice(0, 46),
    })),
  };
}

async function makeCopy({ projects, dateText }) {
  const tpl = readFileSync(join(ROOT, 'prompt.md'), 'utf8');

  const baseUrl = process.env.LLM_BASE_URL;
  const apiKey = process.env.LLM_API_KEY;
  const model = process.env.LLM_MODEL;
  if (!baseUrl || !apiKey || !model) {
    throw new Error('缺少 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL，无法生成导读');
  }

  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return await annotateProjects({
        baseUrl,
        apiKey,
        model,
        promptTemplate: tpl,
        dateText,
        projects,
      });
    } catch (e) {
      lastErr = e;
      console.log(`      第 ${attempt} 次生成失败：${e.message}`);
    }
  }
  throw lastErr;
}

async function main() {
  loadDotEnv();

  // 自检：只发一条最短的纯文本消息，用来判断 PushPlus 通道本身通不通
  if (process.argv.includes('--selftest')) {
    console.log('PushPlus 自检：发送一条纯文本消息');
    const r = await sendPushPlus({
      token: process.env.PUSHPLUS_TOKEN,
      title: 'PushPlus 自检',
      content: '如果你看到这条消息，说明 PushPlus 通道是通的。',
      template: 'txt',
    });
    console.log('自检通过：', JSON.stringify(r));
    return;
  }

  const dry = process.argv.includes('--dry');
  const sample = process.argv.includes('--sample');
  const dateOverride = process.argv.find((a) => a.startsWith('--date='))?.split('=')[1];

  const tz = process.env.TZ_NAME || 'Asia/Shanghai';
  const info = todayInfo(tz);
  const date = dateOverride || info.iso;

  // ---------- 1. 抓项目 ----------
  console.log(`[1/4] 抓取 GitHub 今日项目（${date}）${sample ? ' — 使用示例数据' : ''}`);
  let projects;
  if (sample) {
    projects = SAMPLE_PROJECTS;
  } else {
    projects = await fetchDailyProjects({
      token: process.env.GITHUB_TOKEN || process.env.GH_PUSH_TOKEN,
    });
  }
  if (!projects.length) throw new Error('没抓到任何项目（检查 Actions 日志里的抓取失败原因）');
  console.log(`      选出 ${projects.length} 个：${projects.map((p) => p.fullName).join(', ')}`);

  // ---------- 2. AI 写导读 ----------
  console.log('[2/4] 生成中文导读');
  let copy;
  let usedFallback = false;
  if (sample) {
    copy = {
      title: '今天这十个，值得挨个点开',
      digest: '从装依赖到自建相册，今天的榜单从工具链一路排到硬件。',
      footer: '挑一个今晚试试，明天见。',
      items: projects.map((p) => ({ repo: p.fullName, zh: p.zh })),
    };
  } else {
    try {
      copy = await makeCopy({ projects, dateText: info.full });
    } catch (e) {
      usedFallback = true;
      console.log(`      导读生成失败，降级用英文原简介：${e.message}`);
      copy = fallbackCopy(projects);
    }
  }

  const zhByRepo = new Map();
  for (const it of copy.items || []) {
    if (it?.repo) zhByRepo.set(String(it.repo).toLowerCase(), it.zh);
  }

  const rich = projects.map((p) => ({
    ...p,
    zh: zhByRepo.get(p.fullName.toLowerCase()) || (p.description || '暂无简介').slice(0, 46),
  }));

  // ---------- 3. 渲染榜单卡片 ----------
  const cardDoc = {
    brand: process.env.BRAND || 'GitHub 每日精选',
    dateText: info.text,
    title: copy.title,
    digest: copy.digest,
    footer: copy.footer,
    projects: rich.map((p) => ({
      fullName: p.fullName,
      language: p.language,
      stars: p.stars,
      category: p.category,
      zh: p.zh,
    })),
  };

  console.log(`[3/4] 渲染榜单卡片：${copy.title}`);
  const { svg, height } = buildListCard(cardDoc);
  const png = renderPng(svg);

  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'card.svg'), svg, 'utf8');
  writeFileSync(join(OUT, 'card.png'), png);
  writeFileSync(join(OUT, 'content.json'), JSON.stringify({ ...cardDoc, projects: rich }, null, 2), 'utf8');
  console.log(`      out/card.png  ${(png.length / 1024).toFixed(0)} KB  1080×${height}`);

  if (dry) {
    console.log('[dry] 已跳过发布与推送，直接看 out/card.png');
    return;
  }

  // ---------- 4. 发布图片 ----------
  const [owner, repo] = (process.env.GITHUB_REPOSITORY || '').split('/');
  const token = process.env.GITHUB_TOKEN || process.env.GH_PUSH_TOKEN;
  let imageUrl = '';

  if (owner && repo && token) {
    try {
      console.log('[4/4] 发布图片到 assets 分支');
      const path = publishImage({ file: join(OUT, 'card.png'), date, owner, repo, token });

      const candidates = [
        buildImageUrl({
          template: process.env.IMAGE_URL_TEMPLATE,
          owner,
          repo,
          branch: 'assets',
          path,
        }),
        `https://raw.githubusercontent.com/${owner}/${repo}/assets/${path}`,
      ].filter(Boolean);

      for (const url of candidates) {
        console.log(`      检查 ${url}`);
        if (await waitForImage(url)) {
          imageUrl = url;
          break;
        }
        console.log('      这个地址还没生效，试下一个');
      }
      if (!imageUrl) throw new Error('图片地址一直不可用');
      console.log(`      可用：${imageUrl}`);
    } catch (e) {
      console.log(`      发布失败，降级为纯文字推送：${e.message}`);
      imageUrl = '';
    }
  } else {
    console.log('[4/4] 没有 GITHUB_REPOSITORY / GITHUB_TOKEN，跳过图片发布，只发文字');
  }

  // ---------- 推送 ----------
  console.log('      推送到微信');
  const links = [...loadLinks(), ...rich.map((p) => ({ text: p.fullName, url: p.url }))];
  const html = buildHtml({
    digest: copy.digest,
    projects: rich,
    imageUrl,
    dateText: info.text,
    footer: copy.footer,
    links,
  });
  await sendPushPlus({
    token: process.env.PUSHPLUS_TOKEN,
    title: copy.title,
    content: html,
  });
  console.log(`      推送成功${usedFallback ? '（导读为降级版本）' : ''}`);
}

main().catch(async (err) => {
  console.error('失败：', err?.stack || err?.message || err);

  // 失败也要让你在手机上知道，否则你只会看到「今天没来」
  try {
    if (!process.argv.includes('--dry') && !process.argv.includes('--selftest')) {
      await sendPushPlus({
        token: process.env.PUSHPLUS_TOKEN,
        title: '今日卡片生成失败',
        content: `<p style="color:#c0392b">${escHtml(String(err?.message || err).slice(0, 200))}</p>
<p style="color:#888;font-size:12px">去看一下 Actions 日志。</p>`,
      });
    }
  } catch (e2) {
    console.error('告警推送也失败了：', e2?.message);
  }

  process.exit(1);
});
