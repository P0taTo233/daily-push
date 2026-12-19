import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * 把 PNG 推到仓库的 assets 分支。
 * 每次都是「一个孤立提交 + force push」，所以分支永远只有一天的内容，
 * 仓库不会因为每天一张图而膨胀；文件名带日期，URL 每天都是新的。
 */
export function publishImage({ file, date, owner, repo, token, branch = 'assets' }) {
  if (!owner || !repo) throw new Error('缺少 GITHUB_REPOSITORY（形如 owner/repo）');
  if (!token) throw new Error('缺少 GITHUB_TOKEN');

  const dir = mkdtempSync(join(tmpdir(), 'card-pub-'));
  const git = (args) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  try {
    git(['init', '-q', '-b', branch]);
    git(['config', 'user.name', 'daily-push-bot']);
    git(['config', 'user.email', 'daily-push-bot@users.noreply.github.com']);

    mkdirSync(join(dir, 'cards'), { recursive: true });
    copyFileSync(file, join(dir, 'cards', `${date}.png`));

    git(['add', '-A']);
    git(['commit', '-q', '-m', `card ${date}`]);

    const remote = `https://x-access-token:${token}@github.com/${owner}/${repo}.git`;
    git(['push', '-f', remote, `HEAD:${branch}`]);
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }

  return `cards/${date}.png`;
}

export function buildImageUrl({ template, owner, repo, branch, path }) {
  const t = template || 'https://cdn.jsdelivr.net/gh/{owner}/{repo}@{branch}/{path}';
  return t
    .replaceAll('{owner}', owner)
    .replaceAll('{repo}', repo)
    .replaceAll('{branch}', branch)
    .replaceAll('{path}', path);
}

/** 轮询直到图片真的能访问（新提交的 CDN 需要一点时间生效） */
export async function waitForImage(url, { attempts = 10, delayMs = 6000 } = {}) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'cache-control': 'no-cache' },
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        // PNG magic number，避免把错误页当成功
        if (buf.length > 2000 && buf[0] === 0x89 && buf[1] === 0x50) return true;
      }
    } catch {}
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return false;
}
