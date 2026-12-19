import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCard, renderPng } from './card.js';
import { generateContent } from './ai.js';
import { publishImage, buildImageUrl, waitForImage } from './publish.js';
import { sendPushPlus, buildHtml } from './push.js';
import { parseLinks, stripLinks, escHtml } from './links.js';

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

const SAMPLE = {
  title: '把今天收好，明天再说',
  digest: '一天里总有几件没做完的事，它们不着急，你也不用现在解决。',
  blocks: [
    {
      type: 'p',
      text: '晚上九点之后，人的自控力会明显变弱，这也是为什么很多人一到这个点就想吃宵夜、刷手机停不下来。不是你不够自律，是这套生理机制本来就偏袒夜晚。',
    },
    { type: 'h2', text: '今晚一个小知识' },
    {
      type: 'ul',
      items: [
        '睡前 90 分钟洗个热水澡，体温回落的过程会让人更容易入睡。',
        '把「明天第一件事」写在纸上，能显著减少躺下后的反刍思维。',
        '房间温度降到 19℃ 左右，深度睡眠的时间会变长。',
      ],
    },
    {
      type: 'p',
      text: '如果今天有一件事没做完，把它写下来放进明天的清单就够了。未完成的事一旦有了位置，大脑就肯放你走。',
    },
  ],
  footer: '晚安，明天见。',
};

function loadLinks() {
  const p = join(ROOT, 'links.md');
  if (!existsSync(p)) return [];
  return parseLinks(readFileSync(p, 'utf8'));
}

async function makeContent({ sample, links }) {
  if (sample) return SAMPLE;

  const promptFile = join(ROOT, 'prompt.md');
  const tpl = readFileSync(promptFile, 'utf8');
  const info = todayInfo(process.env.TZ_NAME || 'Asia/Shanghai');
  const userPrompt = tpl.replaceAll('{{date}}', info.full);

  const baseUrl = process.env.LLM_BASE_URL;
  const apiKey = process.env.LLM_API_KEY;
  const model = process.env.LLM_MODEL;
  if (!baseUrl || !apiKey || !model) {
    throw new Error('缺少 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL，无法生成内容');
  }

  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return await generateContent({
        baseUrl,
        apiKey,
        model,
        userPrompt,
        allowLinks: links,
      });
    } catch (e) {
      lastErr = e;
      console.log(`第 ${attempt} 次生成失败：${e.message}`);
    }
  }
  throw lastErr;
}

async function main() {
  loadDotEnv();

  const dry = process.argv.includes('--dry');
  const sample = process.argv.includes('--sample') || (!dry && process.env.USE_SAMPLE === '1');
  const dateOverride = process.argv.find((a) => a.startsWith('--date='))?.split('=')[1];

  const tz = process.env.TZ_NAME || 'Asia/Shanghai';
  const info = todayInfo(tz);
  const date = dateOverride || info.iso;

  console.log(`[1/4] 生成内容（${date}）${sample ? ' — 使用示例内容' : ''}`);
  const links = loadLinks();
  if (links.length) console.log(`      白名单链接 ${links.length} 条`);
  const doc = await makeContent({ sample, links });

  const artist = {
    ...doc,
    dateText: info.text,
    brand: process.env.BRAND || '每日推送',
  };

  // 卡片只做封面：标题 + 摘要 + 要点。完整正文放在消息文字里，避免重复。
  const cardBlocks = (artist.blocks || [])
    .filter((b) => b.type !== 'p')
    .slice(0, 3)
    .map((b) =>
      b.type === 'ul'
        ? { type: 'ul', items: b.items.map(stripLinks).slice(0, 3) }
        : { type: b.type, text: stripLinks(b.text) }
    );

  if (!cardBlocks.length) {
    const first = (artist.blocks || []).find((b) => b.type === 'p');
    if (first) cardBlocks.push({ type: 'p', text: stripLinks(first.text).slice(0, 96) });
  }

  const cardDoc = {
    ...artist,
    title: stripLinks(artist.title),
    digest: stripLinks(artist.digest),
    footer: stripLinks(artist.footer),
    blocks: cardBlocks,
  };

  console.log(`[2/4] 渲染卡片：${cardDoc.title}`);
  const { svg, height } = buildCard(cardDoc);
  const png = renderPng(svg);

  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'card.svg'), svg, 'utf8');
  writeFileSync(join(OUT, 'card.png'), png);
  writeFileSync(join(OUT, 'content.json'), JSON.stringify(artist, null, 2), 'utf8');
  console.log(`      out/card.png  ${(png.length / 1024).toFixed(0)} KB  1080×${height}`);

  if (dry) {
    console.log('[dry] 已跳过发布与推送，直接看 out/card.png');
    return;
  }

  // ---------- 发布图片 ----------
  const [owner, repo] = (process.env.GITHUB_REPOSITORY || '').split('/');
  const token = process.env.GITHUB_TOKEN || process.env.GH_PUSH_TOKEN;
  let imageUrl = '';

  if (owner && repo && token) {
    try {
      console.log('[3/4] 发布图片到 assets 分支');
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
    console.log('[3/4] 没有 GITHUB_REPOSITORY / GITHUB_TOKEN，跳过图片发布，只发文字');
  }

  // ---------- 推送 ----------
  console.log('[4/4] 推送到微信');
  const html = buildHtml({
    doc,
    imageUrl,
    dateText: info.text,
    links,
  });
  await sendPushPlus({
    token: process.env.PUSHPLUS_TOKEN,
    title: doc.title,
    content: html,
  });
  console.log('      推送成功');
}

main().catch(async (err) => {
  console.error('失败：', err?.stack || err?.message || err);

  // 失败也要让你在手机上知道，否则你只会看到「今天没来」
  try {
    if (!process.argv.includes('--dry')) {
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
