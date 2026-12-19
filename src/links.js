/**
 * 链接白名单。
 *
 * 模型可以写出 [显示文字](url)，但只有出现在 links.md 里的 url 会被保留，
 * 其余一律降级成纯文字。这样每天推来的链接一定是你自己放进去的那些。
 */

export const ANY_URL =
  /\[([^\]\n]{1,80})\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s)<>"'，。；]+)/g;

const stripComments = (s) => String(s ?? '').replace(/<!--[\s\S]*?-->/g, '');

/** 从 links.md 里读出可用链接 */
export function parseLinks(md) {
  const out = [];
  const seen = new Set();
  for (const m of stripComments(md).matchAll(ANY_URL)) {
    const url = m[2] || m[3];
    const text = m[1] || url;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ text, url });
  }
  return out;
}

/** 只保留白名单内的链接，其余取文字部分；裸网址直接删掉 */
export function sanitizeLinks(text, allowed) {
  const set = allowed instanceof Set ? allowed : new Set(allowed ?? []);
  return String(text ?? '')
    .replace(ANY_URL, (_m, label, mdUrl) => (mdUrl ? (set.has(mdUrl) ? _m : label || '') : ''))
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** 完全去掉链接语法，只留显示文字（给图片卡片用） */
export function stripLinks(text) {
  return String(text ?? '')
    .replace(ANY_URL, (_m, label) => label || '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );

/** 把一段带 [文字](url) 的文本转成 HTML，链接渲染成可点 */
export function renderInlineHtml(text, allowed) {
  const set = allowed instanceof Set ? allowed : new Set(allowed ?? []);
  const src = String(text ?? '');
  let out = '';
  let last = 0;

  for (const m of src.matchAll(ANY_URL)) {
    if (m.index > last) out += esc(src.slice(last, m.index));
    const [whole, label, mdUrl] = m;

    if (mdUrl) {
      if (set.has(mdUrl)) {
        out += `<a href="${esc(mdUrl)}" style="color:#1a6fd4;text-decoration:none;border-bottom:1px solid rgba(26,111,212,0.35)">${esc(label)}</a>`;
      } else {
        out += esc(label || '');
      }
    }
    // 裸网址（正常已在 sanitize 阶段删掉）不输出

    last = m.index + whole.length;
  }

  out += esc(src.slice(last));
  return out;
}

export { esc as escHtml };
