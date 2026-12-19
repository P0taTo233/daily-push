import { renderInlineHtml, escHtml } from './links.js';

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

const P = 'margin:0 0 14px;font-size:15px;line-height:1.8;color:#3c3c3c';

/**
 * 消息正文：摘要 → 配图 → 完整正文（链接可点）
 * doc: { digest, blocks, footer }
 */
export function buildHtml({ doc, imageUrl, dateText, links = [] }) {
  const allowed = new Set(links.map((l) => l.url));
  const parts = [];

  if (doc?.digest) {
    parts.push(
      `<p style="margin:0 0 12px;font-size:15px;line-height:1.75;color:#5b6472">${renderInlineHtml(
        doc.digest,
        allowed
      )}</p>`
    );
  }

  if (imageUrl) {
    parts.push(
      `<p style="margin:0 0 16px"><img src="${escHtml(imageUrl)}" style="max-width:100%;border-radius:10px" alt="每日卡片"/></p>`
    );
  }

  for (const b of doc?.blocks ?? []) {
    if (b.type === 'h2') {
      parts.push(
        `<p style="margin:20px 0 6px;font-size:16px;font-weight:600;color:#a86a12">${renderInlineHtml(
          b.text,
          allowed
        )}</p>`
      );
    } else if (b.type === 'ul') {
      const items = (b.items ?? [])
        .map((i) => `<li style="margin:7px 0">${renderInlineHtml(i, allowed)}</li>`)
        .join('');
      parts.push(
        `<ul style="margin:6px 0 14px;padding-left:20px;font-size:15px;line-height:1.75;color:#3c3c3c">${items}</ul>`
      );
    } else {
      parts.push(`<p style="${P}">${renderInlineHtml(b.text, allowed)}</p>`);
    }
  }

  if (doc?.footer) {
    parts.push(
      `<p style="margin:18px 0 0;font-size:13px;line-height:1.7;color:#9aa3b2">${renderInlineHtml(
        doc.footer,
        allowed
      )}</p>`
    );
  }

  parts.push(
    `<p style="margin:12px 0 0;font-size:12px;color:#b6bcc7">${escHtml(dateText)}</p>`
  );

  return parts.join('\n');
}
