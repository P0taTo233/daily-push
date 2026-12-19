/**
 * 每天挑 10 个 GitHub 热门 / 有趣的项目。
 *
 * 数据源是 GitHub Search API（api.github.com），不抓 trending 页面，稳定且能带主题。
 * 用多组查询拼出一个候选池，再做「多样性选取」：语言不超过 3 个、同一作者不重复、
 * 同一分类不超过 2 个（新秀放宽到 4 个），保证 10 个不会全是同一个圈子。
 */

const API = 'https://api.github.com';

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

export function buildQueries() {
  const fresh = daysAgo(10);
  const active = daysAgo(45);
  return [
    { label: '新秀', q: `created:>${fresh} stars:>30 archived:false`, perPage: 12 },
    { label: '综合', q: `stars:>2000 pushed:>${active} archived:false`, perPage: 6 },
    { label: '命令行', q: `topic:cli stars:>200 pushed:>${active} archived:false`, perPage: 5 },
    { label: '游戏', q: `topic:game stars:>200 pushed:>${active} archived:false`, perPage: 5 },
    { label: '好玩', q: `topic:fun stars:>60 pushed:>${active} archived:false`, perPage: 5 },
    { label: '设计', q: `topic:design stars:>250 pushed:>${active} archived:false`, perPage: 4 },
    { label: '硬件', q: `topic:hardware stars:>120 pushed:>${active} archived:false`, perPage: 4 },
    { label: '自托管', q: `topic:selfhosted stars:>400 pushed:>${active} archived:false`, perPage: 4 },
  ];
}

export function formatStars(n) {
  const v = Number(n) || 0;
  return v >= 1000 ? `${(v / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(v);
}

async function search(q, { perPage = 5, token, retries = 1 } = {}) {
  const url =
    `${API}/search/repositories?q=${encodeURIComponent(q)}` +
    `&sort=stars&order=desc&per_page=${perPage}`;

  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'daily-push',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(25000) });

    if (res.ok) {
      const json = await res.json();
      return Array.isArray(json.items) ? json.items : [];
    }

    const body = await res.text();

    // 搜索接口未认证时限流很紧：等到重置时间再试一次
    if (res.status === 403 && /rate limit/i.test(body) && attempt < retries) {
      const resetAt = Number(res.headers.get('x-ratelimit-reset')) * 1000;
      const waitMs = Math.min(Math.max(resetAt - Date.now(), 1500), 45000);
      console.log(`      触发限流，等 ${Math.round(waitMs / 1000)}s 后重试`);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }

    throw new Error(`GitHub Search ${res.status}：${body.slice(0, 160)}`);
  }
}

// 明显不适合推送到手机的内容，直接跳过
const BLOCK = /(nsfw|uncensored|porn|sex|xxx|onlyfans)/i;
function blocked(raw) {
  const hay = [raw.full_name, raw.description, ...(raw.topics || [])].join(' ');
  return BLOCK.test(hay);
}

export function toProject(raw, label) {
  return {
    fullName: raw.full_name,
    url: raw.html_url || `https://github.com/${raw.full_name}`,
    description: (raw.description || '').replace(/\s+/g, ' ').trim(),
    language: raw.language || '',
    stars: raw.stargazers_count || 0,
    topics: raw.topics || [],
    category: label,
  };
}

/**
 * groups: [{ label, items: project[] }]
 * 轮询各分组取项目，带语言 / 作者 / 分类上限。
 */
export function pickDiverse(groups, n = 10, { maxPerLang = 3, maxPerCategory = 2, categoryCaps = { 新秀: 4 } } = {}) {
  const out = [];
  const seenRepo = new Set();
  const seenOwner = new Set();
  const langCount = new Map();
  const catCount = new Map();
  const cursor = new Map(groups.map((g) => [g.label, 0]));

  let progressed = true;
  while (out.length < n && progressed) {
    progressed = false;

    for (const g of groups) {
      if (out.length >= n) break;

      const cap = categoryCaps[g.label] ?? maxPerCategory;
      if ((catCount.get(g.label) ?? 0) >= cap) continue;

      let picked = null;
      while (cursor.get(g.label) < g.items.length) {
        const cand = g.items[cursor.get(g.label)];
        cursor.set(g.label, cursor.get(g.label) + 1);
        if (!cand || !cand.fullName) continue;

        const repoKey = cand.fullName.toLowerCase();
        const ownerKey = cand.fullName.split('/')[0].toLowerCase();
        const langKey = cand.language || '其他';

        if (seenRepo.has(repoKey) || seenOwner.has(ownerKey)) continue;
        if ((langCount.get(langKey) ?? 0) >= maxPerLang) continue;

        picked = cand;
        seenRepo.add(repoKey);
        seenOwner.add(ownerKey);
        langCount.set(langKey, (langCount.get(langKey) ?? 0) + 1);
        break;
      }

      if (!picked) continue;
      catCount.set(g.label, (catCount.get(g.label) ?? 0) + 1);
      out.push(picked);
      progressed = true;
    }
  }

  return out;
}

export async function fetchDailyProjects({ token, n = 10 } = {}) {
  const groups = [];

  for (const def of buildQueries()) {
    try {
      const items = await search(def.q, { perPage: def.perPage, token });
      const clean = items.filter((raw) => !blocked(raw)).map((raw) => toProject(raw, def.label));
      groups.push({ label: def.label, items: clean });
      console.log(`      ${def.label}: ${clean.length} 个候选`);
    } catch (e) {
      console.log(`      ${def.label}: 抓取失败（${e.message}）`);
      groups.push({ label: def.label, items: [] });
    }
  }

  return pickDiverse(groups, n);
}
