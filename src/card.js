import { Resvg } from '@resvg/resvg-js';

export const W = 1080;

const FONT_STACK =
  "'Noto Sans CJK SC','Noto Sans SC','Source Han Sans SC','Microsoft YaHei','PingFang SC','Heiti SC',sans-serif";

const C = {
  bg0: '#0F1626',
  bg1: '#1E2742',
  glow: '#F2B24B',
  accent: '#F2B24B',
  fg: '#F4F7FF',
  body: '#C7D2E8',
  lead: '#9AAACB',
  muted: '#8494B4',
  line: 'rgba(148,166,198,0.22)',
};

const PAD_X = 80;
const PAD_TOP = 88;
const PAD_BOTTOM = 96;

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );

/** 单字符宽度（em），够用的近似，保证不会横向溢出画布 */
function emWidth(ch) {
  const c = ch.codePointAt(0);
  // 全角 / CJK / 假名 / 韩文 / 全角标点
  if (
    (c >= 0x1100 && c <= 0x115f) ||
    (c >= 0x2e80 && c <= 0xa4cf) ||
    (c >= 0xac00 && c <= 0xd7a3) ||
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0xfe30 && c <= 0xfe6f) ||
    (c >= 0xff00 && c <= 0xff60) ||
    (c >= 0xffe0 && c <= 0xffe6) ||
    (c >= 0x20000 && c <= 0x3fffd)
  ) {
    return 1;
  }
  if (ch === ' ') return 0.3;
  if ("iljtrIf.,:;!'|`()[]{}".includes(ch)) return 0.33;
  if ('mwMW@%&'.includes(ch)) return 0.86;
  if (c >= 0x30 && c <= 0x39) return 0.6;
  if (c >= 0x41 && c <= 0x5a) return 0.68;
  return 0.54;
}

export function textWidth(str, size) {
  let w = 0;
  for (const ch of String(str)) w += emWidth(ch);
  return w * size;
}

/** 切成排版单元：CJK 逐字断行，拉丁按词断行 */
function tokenize(str) {
  const out = [];
  let buf = '';
  for (const ch of str) {
    const c = ch.codePointAt(0);
    if (c >= 0x2e80) {
      if (buf) {
        out.push(buf);
        buf = '';
      }
      out.push(ch);
    } else if (ch === ' ') {
      buf += ch;
      out.push(buf);
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (buf) out.push(buf);
  return out;
}

export function wrap(text, maxWidth, size) {
  const src = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!src) return [''];
  const lines = [];
  let cur = '';
  let curW = 0;

  const flush = () => {
    const t = cur.trim();
    if (t) lines.push(t);
    cur = '';
    curW = 0;
  };

  for (const tok of tokenize(src)) {
    let tw = textWidth(tok, size);

    // 单个超长单元（长英文词、链接）硬切
    if (tw > maxWidth) {
      if (cur) flush();
      let piece = '';
      for (const ch of tok) {
        if (piece && textWidth(piece + ch, size) > maxWidth) {
          lines.push(piece);
          piece = '';
        }
        piece += ch;
      }
      cur = piece;
      curW = textWidth(piece, size);
      continue;
    }

    if (curW + tw > maxWidth && cur) {
      flush();
      cur = tok;
      curW = tw;
    } else {
      cur += tok;
      curW += tw;
    }
  }
  flush();
  if (!lines.length) return [''];
  return fixWidows(lines, maxWidth, size);
}

/** 避免最后一行只剩一两个字（孤字），从上一行末尾搬字过来 */
function fixWidows(lines, maxWidth, size) {
  if (lines.length < 2) return lines;
  const out = lines.slice();
  const minLast = maxWidth * 0.26;

  for (let guard = 40; guard > 0; guard--) {
    const last = out[out.length - 1];
    if (textWidth(last, size) >= minLast) break;

    const prev = out[out.length - 2];
    const prevChars = [...prev];
    if (!prev || prevChars.length <= 4) break;
    if (textWidth(prev, size) - size < maxWidth * 0.45) break;

    const ch = prevChars.pop();
    out[out.length - 2] = prevChars.join('').trimEnd();
    out[out.length - 1] = ch + last;
  }
  return out;
}

/**
 * 生成整张卡片的 SVG。
 * doc: { title, digest, blocks:[{type:'p'|'h2'|'ul', text?, items?}], footer, dateText, brand }
 */
export function buildCard(doc) {
  const inner = W - PAD_X * 2;
  const out = [];
  let top = PAD_TOP;

  const txt = (x, baseline, s, size, fill, weight = 400, anchor = 'start') =>
    `<text x="${Number(x).toFixed(1)}" y="${baseline.toFixed(1)}" font-family="${FONT_STACK}" ` +
    `font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`;

  // ---------- 页眉 ----------
  const headSize = 27;
  const headBase = top + headSize * 0.78;
  out.push(txt(PAD_X, headBase, doc.brand || '每日推送', headSize, C.muted, 600));
  out.push(txt(W - PAD_X, headBase, doc.dateText || '', headSize, C.muted, 400, 'end'));
  top = headBase + headSize * 0.5 + 28;
  out.push(`<rect x="${PAD_X}" y="${top.toFixed(1)}" width="${inner}" height="1" fill="${C.line}"/>`);
  top += 58;

  // ---------- 标题 ----------
  out.push(
    `<rect x="${PAD_X}" y="${top.toFixed(1)}" width="54" height="5" rx="2.5" fill="${C.accent}"/>`
  );
  top += 5 + 44;

  const titleSize = 66;
  const titleLh = 92;
  for (const line of wrap(doc.title, inner, titleSize).slice(0, 3)) {
    out.push(txt(PAD_X, top + titleSize * 0.8, line, titleSize, C.fg, 700));
    top += titleLh;
  }
  top += 8;

  // ---------- 摘要 ----------
  if (doc.digest) {
    const dSize = 35;
    const dLh = 56;
    for (const line of wrap(doc.digest, inner, dSize).slice(0, 3)) {
      out.push(txt(PAD_X, top + dSize * 0.8, line, dSize, C.lead, 400));
      top += dLh;
    }
    top += 26;
  }
  top += 30;

  // ---------- 正文 ----------
  for (const b of doc.blocks || []) {
    if (top > 3000) break;

    if (b.type === 'h2') {
      top += 22;
      const s = 40;
      for (const line of wrap(b.text, inner, s).slice(0, 2)) {
        out.push(txt(PAD_X, top + s * 0.8, line, s, C.accent, 600));
        top += 62;
      }
      top += 8;
    } else if (b.type === 'ul') {
      const s = 35;
      const lh = 58;
      for (const item of (b.items || []).slice(0, 4)) {
        const lines = wrap(item, inner - 34, s).slice(0, 4);
        lines.forEach((line, i) => {
          if (i === 0) {
            out.push(
              `<circle cx="${(PAD_X + 9).toFixed(1)}" cy="${(top + s * 0.36).toFixed(1)}" r="4.5" fill="${C.accent}"/>`
            );
          }
          out.push(txt(PAD_X + 32, top + s * 0.8, line, s, C.body, 400));
          top += lh;
        });
        top += 8;
      }
      top += 12;
    } else {
      const s = 37;
      const lh = 62;
      for (const line of wrap(b.text, inner, s).slice(0, 8)) {
        out.push(txt(PAD_X, top + s * 0.8, line, s, C.body, 400));
        top += lh;
      }
      top += 22;
    }
  }

  // ---------- 页脚 ----------
  top += 30;
  out.push(`<rect x="${PAD_X}" y="${top.toFixed(1)}" width="${inner}" height="1" fill="${C.line}"/>`);
  top += 46;
  if (doc.footer) {
    const s = 30;
    for (const line of wrap(doc.footer, inner, s).slice(0, 2)) {
      out.push(txt(PAD_X, top + s * 0.8, line, s, C.muted, 400));
      top += 46;
    }
  }

  const height = Math.round(Math.max(top + PAD_BOTTOM, 1080));

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${C.bg0}"/>
      <stop offset="1" stop-color="${C.bg1}"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.82" cy="0.05" r="0.6">
      <stop offset="0" stop-color="${C.glow}" stop-opacity="0.22"/>
      <stop offset="1" stop-color="${C.glow}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${W}" height="${height}" fill="url(#bg)"/>
  <rect width="${W}" height="${height}" fill="url(#glow)"/>
  ${out.join('\n  ')}
</svg>`;

  return { svg, width: W, height };
}

export function renderPng(svg) {
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: W },
    font: {
      loadSystemFonts: true,
      defaultFontFamily: 'Noto Sans CJK SC',
    },
  });
  return resvg.render().asPng();
}
