// Reusable zero-git-CLI GitHub main pusher via `gh auth token`
// Usage: node tools/push_github.mjs [--skip-gate] "<commit message>" <relPath1> [relPath2 ...]
import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const owner = 'rokayeom-ops';
const repo = 'agent-arena';

const rawArgs = process.argv.slice(2);
const skipGate = rawArgs.includes('--skip-gate');
const positional = rawArgs.filter((arg) => arg !== '--skip-gate');
const [message, ...files] = positional;

if (!message || files.length === 0) {
  console.error('Usage: node tools/push_github.mjs [--skip-gate] "<commit message>" <relPath1> [relPath2 ...]');
  process.exit(1);
}

if (!skipGate) {
  const regressionScript = path.join(root, 'tools', 'test_regression.mjs');
  console.log('[Pre-Push Gate] Running regression suite (tools/test_regression.mjs)...');
  const gate = spawnSync(process.execPath, [regressionScript], {
    cwd: root,
    stdio: 'inherit'
  });
  if (gate.error || gate.status !== 0) {
    console.error(`[Pre-Push Gate] ABORTED: regression suite failed (exit code ${gate.status ?? 'error'}).`);
    console.error('Fix failing tests before pushing, or pass --skip-gate to bypass explicitly.');
    process.exit(gate.status || 1);
  }
  console.log('[Pre-Push Gate] Regression suite passed. Proceeding to GitHub push...');
} else {
  console.warn('[Pre-Push Gate] Bypassed via --skip-gate.');
}

const token = execSync('gh auth token', { encoding: 'utf8' }).trim();
const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'Content-Type': 'application/json',
  'User-Agent': 'agent-arena-deployer'
};

async function ghApi(url, method = 'GET', body = null) {
  const res = await fetch(`https://api.github.com${url}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status}: ${text.slice(0, 300)}`);
  return data;
}

const ref = await ghApi(`/repos/${owner}/${repo}/git/ref/heads/main`);
const parentSha = ref.object.sha;
const parentCommit = await ghApi(`/repos/${owner}/${repo}/git/commits/${parentSha}`);

const treeEntries = [];
for (const rawRel of files) {
  const rel = rawRel.replace(/\\/g, '/');
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) throw new Error(`File not found: ${full}`);
  const buf = fs.readFileSync(full);
  const blob = await ghApi(`/repos/${owner}/${repo}/git/blobs`, 'POST', {
    content: buf.toString('base64'),
    encoding: 'base64'
  });
  treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha: blob.sha });
}

const tree = await ghApi(`/repos/${owner}/${repo}/git/trees`, 'POST', {
  base_tree: parentCommit.tree.sha,
  tree: treeEntries
});

const commit = await ghApi(`/repos/${owner}/${repo}/git/commits`, 'POST', {
  message,
  tree: tree.sha,
  parents: [parentSha]
});

await ghApi(`/repos/${owner}/${repo}/git/refs/heads/main`, 'PATCH', {
  sha: commit.sha,
  force: true
});

console.log('Pushed commit SHA:', commit.sha);
