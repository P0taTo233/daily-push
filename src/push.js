import { renderInlineHtml, escHtml } from './links.js';
import { formatStars } from './trending.js';

const ENDPOINT = 'https://www.pushplus.plus/send';

/**
 * PushPlus 的 html 模板：微信里点开是一个网页，正文里的 <a> 可以点。
 * 图片必须是公网 https 地址。
 */
export async function sendPushPlus({ token, title, content, template = 'html' }) {
  if (!token) throw new Error('缺少 PUSHPLUS_TOKEN');

  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json;charset=utf-8' },
    body: JSON.stringify({ token, title, content, template }),
    signal: AbortSignal.timeout(30000),
  });

  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`PushPlus 返回了非 JSON：${text.slice(0, 200)}`);
  }

  if (json.code !== 200) {
    throw new Error(`PushPlus 推送失败 code=${json.code} msg=${json.msg ?? ''}`);
  }
  return json;
}

const META = 'margin:2px 0 0;font-size:12px;line-height:1.5;color:#8a94a6';
const ZHTXT = 'margin:4px 0 0;font-size:15px;line-height:1.65;color:#3c3c3c';

/**
 * 消息正文：导语 → 10 条项目（每条仓库名可点）→ 配图 → 收尾
 * projects: [{ fullName, url, language, stars, category, zh, description }]
 */
export function buildHtml({ digest, projects = [], imageUrl, dateText, footer, links = [] }) {
  const allowed = new Set(links.map((l) => l.url));
  const parts = [];

  if (digest) {
    parts.push(
      `<p style="margin:0 0 12px;font-size:15px;line-height:1.75;color:#5b6472">${renderInlineHtml(
        digest,
        allowed
      )}</p>`
    );
  }

  projects.forEach((p, i) => {
    const url = p.url && allowed.has(p.url) ? p.url : '';
    const name = escHtml(p.fullName);
    const nameHtml = url
      ? `<a href="${escHtml(url)}" style="color:#1a6fd4;font-weight:600;text-decoration:none">${name}</a>`
      : `<strong>${name}</strong>`;

    const meta = escHtml(
      [p.language || '其他', `★ ${formatStars(p.stars)}`, p.category].filter(Boolean).join(' · ')
    );

    const zh = renderInlineHtml(p.zh || p.description || '', allowed);

    parts.push(
      `<div style="margin:0 0 14px">` +
        `<p style="margin:0;font-size:15px;line-height:1.6;color:#2b2b2b">${i + 1}. ${nameHtml}</p>` +
        `<p style="${META}">${meta}</p>` +
        `<p style="${ZHTXT}">${zh}</p>` +
        `</div>`
    );
  });

  if (imageUrl) {
    parts.push(
      `<p style="margin:16px 0 0"><img src="${escHtml(imageUrl)}" style="max-width:100%;border-radius:10px" alt="每日卡片"/></p>`
    );
  }

  if (footer) {
    parts.push(
      `<p style="margin:18px 0 0;font-size:13px;line-height:1.7;color:#9aa3b2">${renderInlineHtml(
        footer,
        allowed
      )}</p>`
    );
  }

  parts.push(`<p style="margin:12px 0 0;font-size:12px;color:#b6bcc7">${escHtml(dateText)}</p>`);

  return parts.join('\n');
}
