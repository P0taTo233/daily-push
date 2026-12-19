import { sanitizeLinks } from './links.js';

const SYSTEM = `你是中文科技编辑，每天为「GitHub 今日精选 10 个项目」写导读。你只输出一个 JSON 对象，不要输出任何解释、注释或代码块标记。

JSON 结构（严格使用这些字段）：
{
  "title": "整份榜单的标题，≤18 字",
  "digest": "导语，≤50 字",
  "items": [{"repo": "owner/repo", "zh": "一句中文介绍，≤42 字"}],
  "footer": "收尾一句，≤24 字"
}

硬性约束：
- items 必须逐一覆盖用户给出的每个项目，repo 字段逐字照抄，顺序一致，数量相同。
- zh 要说清「它是什么、为什么有意思」，用具体名词，像跟朋友安利；不要翻译腔、不要营销腔、不要「本项目」这种说法。
- 英文描述太短或看不懂时，就根据名称、语言、分类合理推测它大概是什么方向，但不要编造具体数据。
- 全文中文，不使用 emoji，不写任何网址。`;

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
    .replace(/^[-*•·]\s*/, '')
    .trim();
  return s.length > max ? s.slice(0, max) : s;
};

export function normalizeAnnotation(raw) {
  const arr = Array.isArray(raw.items) ? raw.items : [];
  const items = [];
  for (const it of arr) {
    if (!it) continue;
    const repo = String(it.repo ?? it.name ?? it.full_name ?? '').trim();
    const zh = clean(sanitizeLinks(it.zh ?? it.text ?? it.summary ?? it.description ?? '', []), 46);
    if (repo && zh) items.push({ repo, zh });
  }

  return {
    title: clean(sanitizeLinks(raw.title ?? '', []), 22) || 'GitHub 今日精选',
    digest: clean(sanitizeLinks(raw.digest ?? raw.summary ?? '', []), 56),
    footer: clean(sanitizeLinks(raw.footer ?? raw.ending ?? '', []), 30),
    items,
  };
}

export async function annotateProjects({ baseUrl, apiKey, model, promptTemplate, dateText, projects }) {
  const url = baseUrl.replace(/\/+$/, '').replace(/\/chat\/completions$/, '') + '/chat/completions';

  const list = projects
    .map((p, i) => {
      const desc = (p.description || '（无描述）').replace(/\s+/g, ' ').slice(0, 180);
      return `${i + 1}. ${p.fullName} — ${p.language || '未知语言'} · ★${p.stars} · 分类:${p.category} — ${desc}`;
    })
    .join('\n');

  const prompt = `${promptTemplate.replaceAll('{{date}}', dateText)}

今天的 10 个候选项目：
${list}`;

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
      temperature: 0.85,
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

  return normalizeAnnotation(extractJson(text));
}
