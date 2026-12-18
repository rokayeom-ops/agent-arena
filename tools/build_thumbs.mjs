import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AGENTS } from '../src/data/agents.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const imgDir = path.join(rootDir, 'assets', 'images');
const thumbDir = path.join(imgDir, 'thumbs');
fs.mkdirSync(thumbDir, { recursive: true });

const THUMB_SIZE = 256;
const WEBP_QUALITY = 0.84;

function findBrowserBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);

  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error('No local Chromium/Chrome/Edge executable found.');
}

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'application/octet-stream';
}

function startLocalAssetServer() {
  const html = `<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;background:transparent;">
<canvas id="c" width="${THUMB_SIZE}" height="${THUMB_SIZE}"></canvas>
<script>
window.renderThumb = async function(url, size, quality) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error('Failed to load ' + url));
    img.src = url;
  });
  const canvas = document.getElementById('c');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const scale = Math.max(size / iw, size / ih);
  const nw = iw * scale;
  const nh = ih * scale;
  // Centered horizontally; top-biased (22%) vertically when tall so faces/logos are never clipped
  const dx = (size - nw) / 2;
  const dy = nh > size ? (size - nh) * 0.22 : (size - nh) / 2;
  ctx.drawImage(img, dx, dy, nw, nh);

  return {
    width: iw,
    height: ih,
    dataUrl: canvas.toDataURL('image/webp', quality)
  };
};
</script>
</body>
</html>`;

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      if (urlPath === '/' || urlPath === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }
      if (urlPath.startsWith('/img/')) {
        const relName = path.basename(urlPath.slice('/img/'.length));
        const fullPath = path.join(imgDir, relName);
        if (!fs.existsSync(fullPath)) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': getMimeType(fullPath) });
        fs.createReadStream(fullPath).pipe(res);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function launchHeadlessBrowser(browserBin, userDataDir) {
  return new Promise((resolve, reject) => {
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-extensions',
      '--disable-background-networking',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank'
    ];
    const proc = spawn(browserBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderrBuf = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { proc.kill(); } catch {}
        reject(new Error(`Timed out waiting for DevTools WebSocket. Stderr: ${stderrBuf}`));
      }
    }, 15000);

    const onData = (chunk) => {
      stderrBuf += chunk.toString('utf8');
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/[^\s]+)/);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ proc, debugPort: Number(m[2]), browserWsUrl: m[1] });
      }
    };

    proc.stderr.on('data', onData);
    proc.stdout.on('data', onData);
    proc.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    proc.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Browser exited early (${code}). Stderr: ${stderrBuf}`));
      }
    });
  });
}

async function getPageWsUrl(debugPort) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
  const targets = await res.json();
  const page = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
  if (page) return page.webSocketDebuggerUrl;
  const created = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`).then(r => r.json());
  if (!created?.webSocketDebuggerUrl) throw new Error('Failed to open CDP page target.');
  return created.webSocketDebuggerUrl;
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const listeners = new Map();

    ws.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          const id = nextId++;
          return new Promise((res, rej) => {
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        once(eventName) {
          return new Promise((res) => {
            const arr = listeners.get(eventName) || [];
            arr.push(res);
            listeners.set(eventName, arr);
          });
        },
        close() {
          try { ws.close(); } catch {}
        }
      });
    });

    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(`${msg.error.code}: ${msg.error.message}`));
        else res(msg.result);
      } else if (msg.method && listeners.has(msg.method)) {
        const arr = listeners.get(msg.method);
        listeners.delete(msg.method);
        for (const fn of arr) fn(msg.params);
      }
    });

    ws.addEventListener('error', (err) => reject(err));
  });
}

async function main() {
  const browserBin = findBrowserBinary();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-thumbs-'));
  const { server, port } = await startLocalAssetServer();
  let proc = null;
  let cdp = null;

  try {
    console.log(`Building ${AGENTS.length} thumbnails (${THUMB_SIZE}x${THUMB_SIZE} WebP q=${WEBP_QUALITY}) using ${path.basename(browserBin)}...`);
    const launched = await launchHeadlessBrowser(browserBin, userDataDir);
    proc = launched.proc;

    const wsUrl = await getPageWsUrl(launched.debugPort);
    cdp = await connectCdp(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    const loadDone = cdp.once('Page.loadEventFired');
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await loadDone;

    let totalOrig = 0;
    let totalThumb = 0;

    for (const agent of AGENTS) {
      const srcFile = path.basename(agent.img);
      const srcPath = path.join(imgDir, srcFile);
      if (!fs.existsSync(srcPath)) {
        throw new Error(`Missing source image for ${agent.id}: ${srcPath}`);
      }
      const origBytes = fs.statSync(srcPath).size;
      totalOrig += origBytes;

      const expr = `window.renderThumb(${JSON.stringify(`/img/${encodeURIComponent(srcFile)}`)}, ${THUMB_SIZE}, ${WEBP_QUALITY})`;
      const evalRes = await cdp.send('Runtime.evaluate', {
        expression: expr,
        awaitPromise: true,
        returnByValue: true
      });
      if (evalRes.exceptionDetails) {
        throw new Error(`Canvas render error for ${agent.id}: ${JSON.stringify(evalRes.exceptionDetails)}`);
      }
      const val = evalRes.result?.value;
      if (!val?.dataUrl || !val.dataUrl.startsWith('data:image/webp;base64,')) {
        throw new Error(`Browser did not return WebP dataUrl for ${agent.id}`);
      }

      const b64 = val.dataUrl.slice('data:image/webp;base64,'.length);
      const buf = Buffer.from(b64, 'base64');
      if (buf.length < 32 || buf.subarray(0, 4).toString('ascii') !== 'RIFF' || buf.subarray(8, 12).toString('ascii') !== 'WEBP') {
        throw new Error(`Invalid WebP header for ${agent.id}`);
      }

      const outPath = path.join(thumbDir, `${agent.id}.webp`);
      fs.writeFileSync(outPath, buf);
      totalThumb += buf.length;

      const pct = ((1 - buf.length / origBytes) * 100).toFixed(1);
      console.log(`  ${agent.id}.webp  ${(origBytes / 1024).toFixed(1).padStart(6)} KB -> ${(buf.length / 1024).toFixed(1).padStart(5)} KB  (${pct}% saved, src ${val.width}x${val.height})`);
    }

    const totalPct = ((1 - totalThumb / totalOrig) * 100).toFixed(1);
    console.log(`\nSummary: ${AGENTS.length} WebP thumbnails generated.`);
    console.log(`Total: ${(totalOrig / 1024).toFixed(1)} KB (${(totalOrig / (1024 * 1024)).toFixed(2)} MB) -> ${(totalThumb / 1024).toFixed(1)} KB (${(totalThumb / (1024 * 1024)).toFixed(2)} MB) [${totalPct}% reduction]`);
  } finally {
    if (cdp) cdp.close();
    if (proc) {
      try { proc.kill(); } catch {}
    }
    server.close();
    setTimeout(() => {
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    }, 200);
  }
}

main().catch((err) => {
  console.error('build_thumbs failed:', err);
  process.exit(1);
});
