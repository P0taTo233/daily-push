import { sanitizeLinks } from './links.js';

const SYSTEM = `你是一个中文图文卡片的文案作者。你只输出一个 JSON 对象，不要输出任何解释、注释或代码块标记。

JSON 结构（严格使用这些字段）：
{
  "title": "标题，8-16 字",
  "digest": "一句话摘要，20-40 字",
  "blocks": [
    {"type": "p", "text": "一个段落"},
    {"type": "h2", "text": "小标题"},
    {"type": "ul", "items": ["要点一", "要点二"]}
  ],
  "footer": "一句收尾"
}

硬性约束：
- 全文中文，不使用 emoji。
- title ≤ 20 字；digest ≤ 50 字；footer ≤ 30 字。
- blocks 数量 3-7 个；每个 p ≤ 140 字；每个 ul 最多 4 条、每条 ≤ 60 字。
- 除了链接语法 [显示文字](url) 之外，不要使用任何 Markdown 语法（不要 #、*、-）。
- 只有在用户提供了「可用链接」时才可以使用链接，且 url 必须逐字取自那份列表；没有列表就不要出现任何网址，也不要自己编造。`;

const stripFence = (s) =>
  s
    .replace(/^\s*```[a-zA-Z]*\s*/m, '')
    .replace(/```\s*$/m, '')
    .trim();

function extractJson(text) {
  const t = stripFence(text);
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error(`模型输出里找不到 JSON：${t.slice(0, 200)}`);
  return JSON.parse(t.slice(start, end + 1));
}

const clean = (v, max) => {
  const s = String(v ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^\s*[-*•·]\s*/, '')
    .replace(/^#+\s*/, '')
    .trim();
  return s.length > max ? s.slice(0, max) : s;
};

/** 把模型可能给出的几种形状都收敛成统一结构 */
export function normalize(raw, allowed = []) {
  const doc = {};
  doc.title = clean(raw.title ?? raw.heading ?? '', 22) || '每日卡片';
  doc.digest = clean(raw.digest ?? raw.subtitle ?? raw.summary ?? '', 56);
  doc.footer = clean(raw.footer ?? raw.signature ?? raw.ending ?? '', 32);

  const blocks = [];

  if (Array.isArray(raw.blocks)) {
    for (const b of raw.blocks) {
      if (!b) continue;
      if (Array.isArray(b.items)) {
        const items = b.items
          .map((x) => clean(typeof x === 'string' ? x : x?.text ?? x?.content ?? '', 62))
          .filter(Boolean)
          .slice(0, 4);
        if (items.length) blocks.push({ type: 'ul', items });
        continue;
      }
      if (b.type === 'h2' || b.type === 'h' || b.type === 'heading') {
        const t = clean(b.text ?? b.content ?? '', 30);
        if (t) blocks.push({ type: 'h2', text: t });
        continue;
      }
      const t = clean(b.text ?? b.content ?? '', 200);
      if (t) blocks.push({ type: 'p', text: t });
    }
  } else if (Array.isArray(raw.sections)) {
    for (const s of raw.sections) {
      if (!s) continue;
      if (s.heading) {
        const h = clean(s.heading, 30);
        if (h) blocks.push({ type: 'h2', text: h });
      }
      for (const p of s.paragraphs ?? []) {
        const t = clean(p, 200);
        if (t) blocks.push({ type: 'p', text: t });
      }
      const items = (s.bullets ?? []).map((x) => clean(x, 62)).filter(Boolean).slice(0, 4);
      if (items.length) blocks.push({ type: 'ul', items });
    }
  } else if (typeof raw.body === 'string' || typeof raw.content === 'string') {
    const src = String(raw.body ?? raw.content);
    for (const seg of src.split(/\n{2,}/)) {
      const t = clean(seg.replace(/\n/g, ' '), 240);
      if (t) blocks.push({ type: 'p', text: t });
    }
  }

  doc.blocks = blocks.slice(0, 7);
  return scrub(doc, allowed);
}

/** 链接白名单过滤：不在 lists 里的地址降级成纯文字 */
function scrub(doc, allowed) {
  return {
    ...doc,
    title: sanitizeLinks(doc.title, allowed),
    digest: sanitizeLinks(doc.digest, allowed),
    footer: sanitizeLinks(doc.footer, allowed),
    blocks: (doc.blocks ?? []).map((b) =>
      b.type === 'ul'
        ? { ...b, items: (b.items ?? []).map((i) => sanitizeLinks(i, allowed)) }
        : { ...b, text: sanitizeLinks(b.text, allowed) }
    ),
  };
}

export async function generateContent({ baseUrl, apiKey, model, userPrompt, allowLinks = [] }) {
  const url = baseUrl.replace(/\/+$/, '').replace(/\/chat\/completions$/, '') + '/chat/completions';

  let prompt = userPrompt;
  if (allowLinks.length) {
    prompt +=
      '\n\n可用链接（只能使用下面这些，url 必须逐字照抄，不要编造其它网址）：\n' +
      allowLinks.map((l) => `- [${l.text}](${l.url})`).join('\n') +
      '\n\n如果正文里有合适的位置，可以自然地带上 1-2 个链接；不合适就不用，不要硬塞。';
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: prompt },
      ],
      temperature: 0.95,
      max_tokens: 1600,
      stream: false,
    }),
    signal: AbortSignal.timeout(120000),
  });

  if (!res.ok) {
    throw new Error(`模型接口 ${res.status} ${res.statusText}: ${(await res.text()).slice(0, 300)}`);
  }

  const json = await res.json();
  const text = json?.choices?.[0]?.message?.content ?? '';
  if (!text) throw new Error(`模型没有返回内容：${JSON.stringify(json).slice(0, 300)}`);

  return normalize(extractJson(text), allowLinks);
}
