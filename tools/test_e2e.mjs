// Zero-Dependency Headless Chrome/Edge CDP 4-Viewport & 4-Mode + Chaos E2E Gate (AGENT ARENA v3.5)
// Usage: node tools/test_e2e.mjs [--screenshots=<dir>]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const screenshotArg = process.argv.find(a => a.startsWith('--screenshots='));
const screenshotDir = screenshotArg ? screenshotArg.slice('--screenshots='.length) : null;
if (screenshotDir) fs.mkdirSync(screenshotDir, { recursive: true });

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('No Chrome/Edge executable found for headless E2E QA');
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function waitForHttp(url, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {}
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
      } else if (msg.method) {
        const list = this.listeners.get(msg.method) || [];
        for (const fn of list) fn(msg.params);
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (res.exceptionDetails) {
      const text = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval error';
      throw new Error(`Page eval exception: ${text}`);
    }
    return res.result?.value;
  }

  async screenshot(name) {
    if (!screenshotDir) return;
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(screenshotDir, `${name}.png`), Buffer.from(data, 'base64'));
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

async function run() {
  const PORT = 4189;
  const CDP_PORT = 9333;
  const baseUrl = `http://127.0.0.1:${PORT}`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-e2e-'));

  const serverProc = spawn(process.execPath, [path.join(root, 'server.mjs')], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let chromeProc = null;
  let cdp = null;

  try {
    await waitForHttp(`${baseUrl}/`);
    console.log(`[E2E] Local server ready at ${baseUrl}`);

    const browserExe = findBrowserExecutable();
    chromeProc = spawn(browserExe, [
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      '--headless=new',
      '--disable-gpu-sandbox',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      'about:blank'
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    const verRes = await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/list`, 12000);
    const targets = await verRes.json();
    const pageTarget = targets.find(t => t.type === 'page') || targets[0];
    assert.ok(pageTarget?.webSocketDebuggerUrl, 'Could not find Chrome page target');

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Log.enable');

    const consoleErrors = [];
    const pageErrors = [];
    const failedRequests = [];
    const requestedUrls = new Set();

    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        const msg = (p.args || []).map(a => a.value ?? a.description ?? '').join(' ');
        consoleErrors.push(msg);
      }
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'Uncaught exception');
    });
    cdp.on('Network.requestWillBeSent', (p) => {
      if (p.request?.url) requestedUrls.add(p.request.url);
    });
    cdp.on('Network.responseReceived', (p) => {
      if (p.response?.status >= 400) {
        failedRequests.push(`${p.response.status} ${p.response.url}`);
      }
    });
    cdp.on('Network.loadingFailed', (p) => {
      if (!p.canceled) failedRequests.push(`FAILED ${p.errorText}`);
    });

    async function setViewport(w, h, mobile = false) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: w,
        height: h,
        deviceScaleFactor: mobile ? 2 : 1,
        mobile
      });
    }

    async function loadPage(seedScript = null) {
      if (seedScript) {
        await cdp.send('Page.navigate', { url: `${baseUrl}/` });
        await sleep(800);
        await cdp.eval(seedScript);
      }
      await cdp.send('Page.navigate', { url: `${baseUrl}/` });
      await sleep(1600);
      // Dismiss quick tutorial if visible
      await cdp.eval(`
        const skip = document.getElementById('btnSkipTutorial');
        if (skip && !document.getElementById('tutorialModal')?.classList.contains('hidden')) skip.click();
      `);
      await sleep(300);
    }

    // ==================== 1. DESKTOP (1280x800) FULL CHECK ====================
    await setViewport(1280, 800, false);
    await loadPage(`localStorage.clear(); localStorage.setItem('aa_tutorial_seen', '1');`);

    const desktopInfo = await cdp.eval(`({
      title: document.title,
      badge: document.querySelector('.brand-badge')?.textContent?.trim(),
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      rosterCount: document.querySelectorAll('#rosterGrid .roster-item').length,
      thumbSrcs: [...document.querySelectorAll('#rosterGrid img')].slice(0, 3).map(i => i.getAttribute('src')),
      hasQuote: !!document.querySelector('#agentDetailBox .detail-quote'),
      hasSynergyChips: document.querySelectorAll('#agentDetailBox .detail-syn-badge').length,
      fxOverlayZ: Number(getComputedStyle(document.getElementById('fxOverlay')).zIndex),
      mobileTabsHidden: getComputedStyle(document.getElementById('mobileLobbyTabs')).display === 'none',
      modeShortHidden: getComputedStyle(document.querySelector('.mode-short')).display === 'none',
      mobileBtnHidden: getComputedStyle(document.getElementById('btnBattleMenu')).display === 'none'
    })`);

    assert.ok(desktopInfo.title.includes('v4.1'), `Expected v4.1 title, got ${desktopInfo.title}`);
    assert.equal(desktopInfo.overflowX, false, 'Desktop 1280x800 must have zero horizontal overflow');
    assert.equal(desktopInfo.rosterCount, 20, 'Desktop roster must show all 20 agents');
    assert.ok(desktopInfo.thumbSrcs.every(s => s && s.includes('/thumbs/') && s.endsWith('.webp')), 'Roster must use 1:1 WebP thumbs');
    assert.equal(desktopInfo.hasQuote, true, 'Agent detail box must display flavor.quote');
    assert.ok(desktopInfo.hasSynergyChips >= 1, 'Agent detail box must display synergy badges');
    assert.equal(desktopInfo.fxOverlayZ, 24, '#fxOverlay z-index must be 24 (above .screen z-index 10)');
    assert.equal(desktopInfo.mobileTabsHidden, true, 'Desktop must hide .mobile-lobby-tabs');
    assert.equal(desktopInfo.modeShortHidden, true, 'Desktop must hide .mode-short');
    assert.equal(desktopInfo.mobileBtnHidden, true, 'Desktop must hide .mobile-only-btn');

    // Verify lazy GLTFLoader was NOT fetched (142KB saved!)
    const loadedGltf = [...requestedUrls].some(u => u.includes('GLTFLoader.js'));
    assert.equal(loadedGltf, false, 'GLTFLoader.js must NOT be loaded when manifest.json has no .glb models');
    await cdp.screenshot('01_desktop_lobby');
    console.log('PASS [E2E 1/7]: Desktop 1280x800 lobby, WebP thumbs, lazy GLTFLoader, #fxOverlay z-index=24 verified.');

    // ==================== 2. CODEX MODAL + EXPORT/IMPORT + MIXER ====================
    await cdp.eval(`document.getElementById('btnCodexLobby').click();`);
    await sleep(300);
    const codexCheck = await cdp.eval(`({
      visible: !document.getElementById('codexModal').classList.contains('hidden'),
      agentCards: document.querySelectorAll('#codexTabAgents .codex-agent-card').length,
      hasExport: !!document.getElementById('btnExportSave'),
      hasImport: !!document.getElementById('btnImportSave')
    })`);
    assert.equal(codexCheck.visible, true);
    assert.equal(codexCheck.agentCards, 20);
    assert.equal(codexCheck.hasExport, true);
    assert.equal(codexCheck.hasImport, true);
    // Switch to Codex Plugins tab (4th tab) & verify 8 plugin cards + 14 achievements
    await cdp.eval(`document.querySelector('#codexTabs [data-ctab="plugins"]').click();`);
    await sleep(200);
    const codexPlugins = await cdp.eval(`({
      pluginCards: document.querySelectorAll('#codexTabPlugins .codex-plugin-card').length,
      achTabLabel: document.querySelector('#codexTabs [data-ctab="achievements"]')?.textContent?.trim()
    })`);
    assert.equal(codexPlugins.pluginCards, 8, 'Codex plugins tab must display all 8 MCP plugins');
    assert.ok(codexPlugins.achTabLabel.includes('14'), `Expected 14 achievements in tab label, got: ${codexPlugins.achTabLabel}`);
    await cdp.screenshot('02_desktop_codex');
    await cdp.eval(`document.getElementById('btnCloseCodexModal').click();`);
    await sleep(200);

    // Audio mixer 27 WAV text + defeat button
    await cdp.eval(`document.getElementById('btnAudioMixerLobby').click();`);
    await sleep(250);
    const mixerCheck = await cdp.eval(`({
      title: document.querySelector('.track-preview-title')?.textContent?.trim(),
      tracks: [...document.querySelectorAll('#trackPreviewGrid button')].map(b => b.dataset.track)
    })`);
    assert.ok(mixerCheck.title.includes('27종 WAV'), `Expected 27종 WAV in mixer, got: ${mixerCheck.title}`);
    assert.ok(mixerCheck.tracks.includes('defeat'), 'Audio mixer must include defeat preview track');
    await cdp.eval(`document.getElementById('btnCloseAudioModal').click();`);
    await sleep(200);
    console.log('PASS [E2E 2/8]: Codex modal (20 agents + 8 plugins + 14 achievements + Export/Import) and Audio Mixer (27 WAV + defeat) verified.');

    // ==================== 3. 3vs3 SYNERGY BATTLE & ENEMY SYNERGY HUD CHIP ====================
    await cdp.eval(`
      document.querySelector('.mode-btn[data-mode="team3v3"]').click();
      // Configure player team (K-AI National: pickle + naver_bird + kakao) & enemy team (Deep Research: gemini + manus + perplexity)
      const app = window.__agentArenaApp;
      app.store.playerTeamIds = ['02_pickle', '18_naver_bird', '19_kakao_toktokbaksa'];
      app.store.enemyTeamIds = ['04_google_gemini_agent', '09_manus', '11_perplexity'];
      app.lobby.renderLobby();
    `);
    await sleep(300);
    const synPreview = await cdp.eval(`document.getElementById('lobbySynergyPreview')?.textContent?.trim()`);
    assert.ok(synPreview.includes('K-AI 국가대표'), `Expected lobby synergy preview, got: ${synPreview}`);

    await cdp.eval(`document.getElementById('btnStartBattle').click();`);
    await sleep(1600);
    const battle3v3 = await cdp.eval(`({
      inBattle: !document.getElementById('battleScreen').classList.contains('hidden'),
      playerSynPills: document.querySelectorAll('#modeStatusBar .mode-syn-pill.syn-player').length,
      enemySynPills: document.querySelectorAll('#modeStatusBar .mode-syn-pill.syn-enemy').length,
      guardSubLines: document.querySelector('#btnGuard .guard-sub')?.getClientRects().length || 0
    })`);
    assert.equal(battle3v3.inBattle, true, 'Should enter 3vs3 battle screen');
    assert.ok(battle3v3.playerSynPills >= 1, 'HUD must show player active synergy pill');
    assert.ok(battle3v3.enemySynPills >= 1, 'HUD must show enemy active synergy pill');
    await cdp.screenshot('03_desktop_3v3_battle');

    // Open Switch modal & close
    await cdp.eval(`document.getElementById('btnSwitch').click();`);
    await sleep(250);
    const switchVisible = await cdp.eval(`!document.getElementById('switchModal').classList.contains('hidden')`);
    assert.equal(switchVisible, true, '3vs3 Switch modal should open');
    await cdp.eval(`document.getElementById('btnCloseSwitchModal').click();`);
    await sleep(200);
    // Exit to lobby
    await cdp.eval(`document.getElementById('btnExitLobby').click();`);
    await sleep(400);
    console.log('PASS [E2E 3/7]: 3vs3 synergy preview, battle HUD (player+enemy synergy pills), and switch modal verified.');

    // ==================== 4. TOURNAMENT MODE ENTRY ====================
    await cdp.eval(`
      document.querySelector('.mode-btn[data-mode="tournament"]').click();
    `);
    await sleep(250);
    await cdp.eval(`document.getElementById('btnStartBattle').click();`);
    await sleep(1400);
    const tourneyBar = await cdp.eval(`document.getElementById('modeStatusBar')?.textContent?.trim()`);
    assert.ok(tourneyBar.includes('ROUND 1 / 5'), `Expected tournament ROUND 1 / 5, got: ${tourneyBar}`);
    await cdp.eval(`document.getElementById('btnExitLobby').click();`);
    await sleep(400);
    console.log('PASS [E2E 4/7]: Tournament mode ROUND 1 / 5 entry verified.');

    // ==================== 5. MOBILE PORTRAIT (390x844 & 360x780) + BATTLE-LOG NON-COLLISION ====================
    for (const [vw, vh, tag] of [[390, 844, '04_mobile_390x844'], [360, 780, '05_mobile_360x780']]) {
      await setViewport(vw, vh, true);
      await loadPage(`localStorage.setItem('aa_tutorial_seen', '1');`);
      const lobbyMob = await cdp.eval(`({
        overflowX: document.documentElement.scrollWidth > window.innerWidth
      })`);
      assert.equal(lobbyMob.overflowX, false, `Mobile ${vw}x${vh} lobby must have zero horizontal overflow`);

      // Enter 1vs1 battle & toggle battle-log to prove ZERO collision with top utility bar!
      await cdp.eval(`document.getElementById('btnStartBattle').click();`);
      await sleep(1400);
      await cdp.eval(`document.getElementById('btnLogToggle').click();`);
      await sleep(350);
      const logCheck = await cdp.eval(`(() => {
        const logEl = document.getElementById('battleLog');
        const utilEl = document.querySelector('.battle-utility');
        const dockEl = document.getElementById('commandDock');
        const lr = logEl.getBoundingClientRect();
        const ur = utilEl.getBoundingClientRect();
        const dr = dockEl.getBoundingClientRect();
        return {
          hidden: logEl.classList.contains('hidden'),
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
          logTop: Math.round(lr.top),
          logBottom: Math.round(lr.bottom),
          utilBottom: Math.round(ur.bottom),
          dockTop: Math.round(dr.top)
        };
      })()`);
      assert.equal(logCheck.hidden, false, `Battle log should open on ${vw}x${vh}`);
      assert.equal(logCheck.overflowX, false, `Battle screen ${vw}x${vh} must have zero horizontal overflow`);
      assert.ok(logCheck.logTop >= logCheck.utilBottom - 2, `Mobile ${vw}x${vh} .battle-log (top=${logCheck.logTop}) MUST NOT overlap .battle-utility (bottom=${logCheck.utilBottom})!`);
      assert.ok(logCheck.logBottom <= logCheck.dockTop + 6, `Mobile ${vw}x${vh} .battle-log (bottom=${logCheck.logBottom}) MUST sit above #commandDock (top=${logCheck.dockTop})!`);
      await cdp.screenshot(`${tag}_battle_log`);
    }
    console.log('PASS [E2E 5/7]: Mobile portrait 390x844 & 360x780 zero overflow & .battle-log zero top-bar collision verified.');

    // ==================== 6. MOBILE LANDSCAPE (844x390) ====================
    await setViewport(844, 390, true);
    await loadPage(`localStorage.setItem('aa_tutorial_seen', '1');`);
    const landLobby = await cdp.eval(`({
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      modeShortVisible: getComputedStyle(document.querySelector('.mode-short')).display !== 'none',
      modeFullHidden: getComputedStyle(document.querySelector('.mode-full')).display === 'none'
    })`);
    assert.equal(landLobby.overflowX, false, 'Landscape 844x390 lobby must have zero horizontal overflow');
    assert.equal(landLobby.modeShortVisible, true, 'Landscape 844x390 should keep .mode-short visible');
    assert.equal(landLobby.modeFullHidden, true, 'Landscape 844x390 should keep .mode-full hidden');

    await cdp.eval(`document.getElementById('btnStartBattle').click();`);
    await sleep(1400);
    await cdp.eval(`document.getElementById('btnLogToggle').click();`);
    await sleep(300);
    const landLog = await cdp.eval(`(() => {
      const lr = document.getElementById('battleLog').getBoundingClientRect();
      const er = document.getElementById('enemyHud').getBoundingClientRect();
      return { width: Math.round(lr.width), left: Math.round(lr.left), top: Math.round(lr.top), enemyBottom: Math.round(er.bottom) };
    })()`);
    assert.ok(landLog.width <= 380 && landLog.left > 350, `Landscape .battle-log should be compact right-anchored panel, got ${JSON.stringify(landLog)}`);
    assert.ok(landLog.top >= landLog.enemyBottom - 2, `Landscape .battle-log (top=${landLog.top}) MUST sit below #enemyHud (bottom=${landLog.enemyBottom})!`);
    await cdp.screenshot('06_landscape_844x390_battle_log');
    console.log('PASS [E2E 6/7]: Mobile landscape 844x390 compact header & right-anchored .battle-log verified.');

    // ==================== 7. CHAOS BOOT (CORRUPTED LOCALSTORAGE + WEBGL CONTEXT LOST/RESTORED) ====================
    await setViewport(1280, 800, false);
    await loadPage(`
      localStorage.setItem('aa_save_v3', '{corrupt-json!!!');
      localStorage.setItem('aa_tourney_best', 'null');
      localStorage.setItem('aa_tutorial_seen', '1');
    `);
    const chaosCheck = await cdp.eval(`(() => {
      const canvas = document.getElementById('arenaCanvas');
      const lostEv = new Event('webglcontextlost', { cancelable: true });
      canvas.dispatchEvent(lostEv);
      const restEv = new Event('webglcontextrestored');
      canvas.dispatchEvent(restEv);
      return {
        rosterCount: document.querySelectorAll('#rosterGrid .roster-item').length,
        appAlive: !!window.__agentArenaApp
      };
    })()`);
    assert.equal(chaosCheck.rosterCount, 20, 'Chaos boot with corrupt localStorage must still render full lobby');
    assert.equal(chaosCheck.appAlive, true, 'App must stay alive after WebGL context lost/restored events');
    console.log('PASS [E2E 7/8]: Chaos boot (corrupt localStorage + WebGL context lost/restored) verified.');

    // ==================== 8. IN-BATTLE MCP PLUGIN HOT-PLUG E2E FLOW ====================
    await setViewport(1280, 800, false);
    await loadPage(`localStorage.clear(); localStorage.setItem('aa_tutorial_seen', '1');`);
    // Pick slow MS Copilot (player) vs fast Cursor (enemy) so player hits 2 CP on Turn 1!
    await cdp.eval(`
      const app = window.__agentArenaApp;
      app.store.mode = 'single';
      app.store.playerAgentId = '08_microsoft_copilot';
      app.store.enemyAgentId = '16_cursor';
      app.lobby.renderLobby();
      document.getElementById('btnStartBattle').click();
    `);
    await sleep(1400);
    // Speed up battle animations to 2x & play Turn 1 (Guard) so player gets 2+ CP cleanly
    await cdp.eval(`
      document.getElementById('btnSpeed').click();
      document.getElementById('btnGuard').click();
    `);
    // Wait until Turn 2 command dock is unlocked and CP >= 2
    for (let i = 0; i < 30; i++) {
      await sleep(300);
      const ready = await cdp.eval(`(() => {
        const app = window.__agentArenaApp;
        const btn = document.getElementById('btnPlugin');
        return !app.store.busy && app.store.battleState && app.store.battleState.cp.player >= 2 && btn && !btn.disabled;
      })()`);
      if (ready) break;
    }

    const pluginReadyState = await cdp.eval(`({
      cp: window.__agentArenaApp.store.battleState?.cp?.player,
      turn: window.__agentArenaApp.store.battleState?.turn,
      btnDisabled: document.getElementById('btnPlugin')?.disabled,
      btnReadyClass: document.getElementById('btnPlugin')?.classList.contains('plugin-ready'),
      cpPipsCount: document.querySelectorAll('#playerHud .cp-pip').length,
      cpFilledCount: document.querySelectorAll('#playerHud .cp-pip.filled').length
    })`);
    assert.ok(pluginReadyState.cp >= 2, `Expected player CP >= 2 after Turn 1 Guard/2nd-mover, got ${JSON.stringify(pluginReadyState)}`);
    assert.equal(pluginReadyState.btnDisabled, false, '#btnPlugin must be enabled when CP >= 2');
    assert.equal(pluginReadyState.btnReadyClass, true, '#btnPlugin must have .plugin-ready glow class');
    assert.equal(pluginReadyState.cpPipsCount, 3, 'Fighter HUD must render 3 CP pips');
    assert.ok(pluginReadyState.cpFilledCount >= 2, 'At least 2 CP pips must be filled');

    // Open #pluginModal
    await cdp.eval(`document.getElementById('btnPlugin').click();`);
    await sleep(300);
    const modalState = await cdp.eval(`({
      visible: !document.getElementById('pluginModal').classList.contains('hidden'),
      draftCards: document.querySelectorAll('#pluginDraftGrid .plugin-draft-card').length,
      skillCards: document.querySelectorAll('#pluginSkillGrid .plugin-skill-card').length
    })`);
    assert.equal(modalState.visible, true, '#pluginModal must open');
    assert.equal(modalState.draftCards, 3, '#pluginModal must show 3 draft plugin cards');
    assert.equal(modalState.skillCards, 4, '#pluginModal must show 4 skill cards');

    // Select first enabled skill card & verify Before->After preview bar + confirm button enabled
    await cdp.eval(`
      const firstSkill = document.querySelector('#pluginSkillGrid .plugin-skill-card:not(:disabled)');
      if (firstSkill) firstSkill.click();
    `);
    await sleep(250);
    const previewCheck = await cdp.eval(`({
      previewVisible: !document.getElementById('pluginPreviewBar').classList.contains('hidden'),
      confirmDisabled: document.getElementById('btnConfirmPlugin').disabled
    })`);
    assert.equal(previewCheck.previewVisible, true, '#pluginPreviewBar must display Before->After preview');
    assert.equal(previewCheck.confirmDisabled, false, '#btnConfirmPlugin must be enabled after selecting skill');
    await cdp.screenshot('07_desktop_plugin_modal');

    // Install plugin (Free Action — must NOT advance turn!)
    const turnBeforeInstall = pluginReadyState.turn;
    await cdp.eval(`document.getElementById('btnConfirmPlugin').click();`);
    await sleep(600);
    const afterInstall = await cdp.eval(`({
      modalClosed: document.getElementById('pluginModal').classList.contains('hidden'),
      sameTurn: window.__agentArenaApp.store.battleState?.turn === ${turnBeforeInstall},
      cpAfter: window.__agentArenaApp.store.battleState?.cp?.player,
      installedCount: window.__agentArenaApp.store.battleState?.pluginsInstalledCount?.player,
      hasPluginBtnCount: document.querySelectorAll('#skillGrid .skill-btn.has-plugin').length,
      pluginChipCount: document.querySelectorAll('#skillGrid .sb-plugin-chip').length
    })`);
    assert.equal(afterInstall.modalClosed, true, '#pluginModal must close after install');
    assert.equal(afterInstall.sameTurn, true, 'Plugin install must be a Free Action (same turn!)');
    assert.equal(afterInstall.installedCount, 1, 'pluginsInstalledCount must be 1');
    assert.equal(afterInstall.cpAfter, pluginReadyState.cp - 2, 'Plugin install must deduct exactly 2 CP');
    assert.equal(afterInstall.hasPluginBtnCount, 1, 'Command dock must highlight upgraded skill with .has-plugin');
    assert.equal(afterInstall.pluginChipCount, 1, 'Command dock must display .sb-plugin-chip badge');
    await cdp.screenshot('08_desktop_plugin_installed_hud');
    console.log('PASS [E2E 8/9]: In-battle MCP Plugin Hot-Plug (CP>=2 -> #pluginModal 3-draft -> Before/After preview -> Free Action install -> HUD chip) verified.');

    // ==================== 9. v4.1 POLISH GATE (ENEMY HUD CHIPS, 360px MODAL ABOVE-THE-FOLD, 844px ZERO-CLIP, 4-STEP TUTORIAL) ====================
    // 9a) Verify Player & Enemy HUD persistent plugin chips on desktop
    const hudChipsCheck = await cdp.eval(`(() => {
      const a = window.__agentArenaApp;
      a.store.battleState.fighters.enemy.plugins[0] = 'siphon_webhook';
      a.hud.renderHud();
      return {
        playerHudChips: document.querySelectorAll('#playerHud .hud-plugin-chip').length,
        enemyHudChips: document.querySelectorAll('#enemyHud .hud-plugin-chip').length
      };
    })()`);
    assert.ok(hudChipsCheck.playerHudChips >= 1, 'Player HUD must display persistent .hud-plugin-chip');
    assert.ok(hudChipsCheck.enemyHudChips >= 1, 'Enemy HUD must display persistent .hud-plugin-chip');
    await cdp.screenshot('09_v41_desktop_enemy_hud_plugins');

    // 9b) Verify 4-step Quick Tutorial includes CP & MCP Plugin slide
    await cdp.eval(`document.getElementById('btnExitLobby').click();`);
    await sleep(300);
    await cdp.eval(`document.getElementById('btnTutorialLobby').click();`);
    await sleep(200);
    const tutCheck = await cdp.eval(`({
      slides: document.querySelectorAll('#tutSteps .tut-slide').length,
      dots: document.querySelectorAll('#tutDots .tdot').length,
      hasPluginStep: document.getElementById('tutSteps')?.textContent?.includes('MCP')
    })`);
    assert.equal(tutCheck.slides, 4, 'Quick tutorial must have 4 steps');
    assert.equal(tutCheck.dots, 4, 'Quick tutorial must have 4 dot indicators');
    assert.equal(tutCheck.hasPluginStep, true, 'Quick tutorial must explain MCP plugins');
    await cdp.eval(`document.getElementById('btnSkipTutorial').click();`);
    await sleep(200);

    // 9c) Mobile 360x780 #pluginModal STEP 1 + STEP 2 + Confirm ABOVE THE FOLD
    await setViewport(360, 780, true);
    await loadPage(`localStorage.setItem('aa_tutorial_seen', '1');`);
    await cdp.eval(`(() => {
      const a = window.__agentArenaApp;
      a.store.mode = 'team3v3';
      a.lobby.renderLobby();
      document.getElementById('btnStartBattle').click();
    })()`);
    for (let i = 0; i < 40; i++) {
      await sleep(200);
      const idle = await cdp.eval(`(() => !window.__agentArenaApp.store.busy && !!window.__agentArenaApp.store.battleState)()`);
      if (idle) break;
    }
    await cdp.eval(`(() => {
      const a = window.__agentArenaApp;
      a.store.battleState.cp.player = 2;
      a.hud.renderHud();
      a.hud.renderCommands(act => a.director.handleActiveAction(act));
      document.getElementById('btnPlugin').click();
    })()`);
    await sleep(350);
    await cdp.eval(`document.querySelector('#pluginSkillGrid .plugin-skill-card:not(:disabled)')?.click();`);
    await sleep(200);
    const mobPluginFold = await cdp.eval(`(() => {
      const skillCards = [...document.querySelectorAll('#pluginSkillGrid .plugin-skill-card')];
      const firstSkillRect = skillCards[0]?.getBoundingClientRect();
      const lastSkillRect = skillCards[skillCards.length - 1]?.getBoundingClientRect();
      const confirmRect = document.getElementById('btnConfirmPlugin').getBoundingClientRect();
      const descVisible = !document.getElementById('pluginSelectedDesc')?.classList.contains('hidden');
      return {
        descVisible,
        firstSkillTop: Math.round(firstSkillRect?.top || 999),
        lastSkillBottom: Math.round(lastSkillRect?.bottom || 999),
        confirmBottom: Math.round(confirmRect.bottom),
        vh: window.innerHeight
      };
    })()`);
    assert.equal(mobPluginFold.descVisible, true, 'Mobile 360px #pluginModal must show #pluginSelectedDesc');
    assert.ok(mobPluginFold.firstSkillTop < 560, `Mobile 360px STEP 2 must be clearly visible above the fold (top=${mobPluginFold.firstSkillTop})`);
    assert.ok(mobPluginFold.confirmBottom <= mobPluginFold.vh + 2, `Confirm button must fit viewport (${mobPluginFold.confirmBottom} <= ${mobPluginFold.vh})`);
    await cdp.screenshot('10_v41_mobile_360_plugin_modal');
    await cdp.eval(`document.getElementById('btnClosePluginModal').click();`);
    await sleep(200);

    // 9d) Landscape 844x390 3vs3 #btnGuard / #btnPlugin / #btnSwitch ZERO text clipping
    await setViewport(844, 390, true);
    await loadPage(`localStorage.setItem('aa_tutorial_seen', '1');`);
    await cdp.eval(`(() => {
      const a = window.__agentArenaApp;
      a.store.mode = 'team3v3';
      a.lobby.renderLobby();
      document.getElementById('btnStartBattle').click();
    })()`);
    for (let i = 0; i < 40; i++) {
      await sleep(200);
      const idle = await cdp.eval(`(() => !window.__agentArenaApp.store.busy && !!window.__agentArenaApp.store.battleState)()`);
      if (idle) break;
    }
    await cdp.eval(`(() => {
      const a = window.__agentArenaApp;
      a.store.battleState.cp.player = 2;
      a.hud.renderHud();
      a.hud.renderCommands(act => a.director.handleActiveAction(act));
    })()`);
    await sleep(250);
    const landClip = await cdp.eval(`(() => {
      const ids = ['btnGuard', 'btnPlugin', 'btnSwitch'];
      const out = {};
      for (const id of ids) {
        const el = document.getElementById(id);
        out[id] = { sw: el.scrollWidth, cw: el.clientWidth, clipped: el.scrollWidth > el.clientWidth + 2 };
      }
      return out;
    })()`);
    assert.equal(landClip.btnGuard.clipped, false, `Landscape 844x390 #btnGuard must NOT clip text: ${JSON.stringify(landClip.btnGuard)}`);
    assert.equal(landClip.btnPlugin.clipped, false, `Landscape 844x390 #btnPlugin must NOT clip text: ${JSON.stringify(landClip.btnPlugin)}`);
    assert.equal(landClip.btnSwitch.clipped, false, `Landscape 844x390 #btnSwitch must NOT clip text: ${JSON.stringify(landClip.btnSwitch)}`);
    await cdp.screenshot('11_v41_landscape_844_3v3_dock');
    console.log('PASS [E2E 9/9]: v4.1 Polish Gate (Enemy HUD chips, 4-step Tutorial, 360px above-fold modal, 844px zero-clip 3v3 dock) verified.');

    assert.equal(consoleErrors.length, 0, `Console errors found: ${consoleErrors.join(' | ')}`);
    assert.equal(pageErrors.length, 0, `Page errors found: ${pageErrors.join(' | ')}`);
    assert.equal(failedRequests.length, 0, `Failed network requests: ${failedRequests.join(' | ')}`);

    console.log('\nALL 9 E2E GATE SUITES PASSED! (0 console errors, 0 page errors, 0 failed network requests)');
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) try { chromeProc.kill(); } catch {}
    try { serverProc.kill(); } catch {}
    await sleep(300);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

run().catch((err) => {
  console.error('E2E GATE FAILED:', err);
  process.exit(1);
});
