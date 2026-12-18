import { GUARD_ACTION } from '../engine/battleEngine.js';
import { getMutedPref, setMutedPref } from '../engine/storage.js';
import { Arena3D } from '../render/arena3d.js';
import { audio } from '../audio/synthAudio.js';
import { createAppStore } from './appStore.js';
import { ModalsController } from './modals.js';
import { LobbyController } from './lobbyController.js';
import { BattleHudView } from './battleHudView.js';
import { BattleDirector } from './battleDirector.js';

function createFallbackArena(canvas) {
  return {
    canvas,
    isWebGLReady: false,
    previewUnit: null,
    units: { player: null, enemy: null },
    vfx: {
      clear() {},
      playSkillVfx() { return 0.35; },
      spawnKoShatter() {},
      playTeamSynergyVfx() {},
      playPluginInstallVfx() { return 0.4; }
    },
    clearUnits() {},
    async showPreviewUnit() { return null; },
    async loadBattleUnits() { return true; },
    async swapBattleUnit() { return null; },
    setVfxSpeed() {},
    setTimeScale() {},
    setCameraPreset() {},
    triggerShake() {},
    triggerHitstop() {},
    playTeamSynergyVfx() {},
    playPluginInstallVfx() {},
    playSkillVfx() { return 0.35; },
    getSocketWorldPos() { return { x: 0, y: 0, z: 0 }; },
    projectToScreen(side) {
      const w = window.innerWidth || 1280;
      const h = window.innerHeight || 800;
      return {
        x: side === 'player' ? w * 0.28 : w * 0.72,
        y: h * 0.44
      };
    }
  };
}

function registerServiceWorkerSafely() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  const proto = window.location?.protocol;
  if (proto !== 'http:' && proto !== 'https:') return;

  const doRegister = () => {
    try {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    } catch {}
  };

  if (document.readyState === 'complete') {
    doRegister();
  } else {
    window.addEventListener('load', doRegister, { once: true });
  }
}

class GameApp {
  constructor() {
    this.store = createAppStore();
    this.arena = this._initArena();

    // Sync saved mute preference via storage SSOT
    const savedMuted = getMutedPref();
    if (savedMuted !== audio.muted) {
      if (savedMuted && !audio.muted) audio.toggleMute();
      else setMutedPref(audio.muted);
    }

    this.hud = new BattleHudView(this.store, this.arena);

    this.modals = new ModalsController(this.store, {
      onToggleMute: () => this._toggleMute(),
      onReturnToLobby: () => this.director.returnToLobby(),
      onNextTournamentRound: () => this.director.advanceTournamentRound(),
      onRematch: () => this.director.rematch(),
      onSaveUpdated: () => this.lobby.renderLobby()
    });

    this.lobby = new LobbyController(this.store, this.arena, {
      onStartBattle: () => this.director.startFromLobby()
    });

    this.director = new BattleDirector(this.store, this.arena, this.hud, this.modals, this.lobby);

    this.modals.syncMuteUI(audio.muted);
    this._bindGlobalControls();
    this._setupCyberPointerFx();
    this._setupKeyboardShortcuts();

    this.lobby.renderLobby();
    this.lobby.showPreview(this.store.previewAgentId);
    this.modals.maybeOpenTutorial();
    registerServiceWorkerSafely();
  }

  _initArena() {
    const canvas = document.getElementById('arenaCanvas');
    const notice = document.getElementById('webglFallbackNotice');
    try {
      const arena = new Arena3D(canvas);
      this.store.isWebGLReady = Boolean(arena.isWebGLReady);
      notice?.classList.toggle('hidden', this.store.isWebGLReady);
      canvas?.addEventListener('webglcontextlost', () => {
        this.store.isWebGLReady = false;
        notice?.classList.remove('hidden');
      });
      canvas?.addEventListener('webglcontextrestored', () => {
        this.store.isWebGLReady = true;
        notice?.classList.add('hidden');
      });
      return arena;
    } catch (err) {
      console.warn('WebGL unavailable, falling back to 2D tactical mode:', err?.message || err);
      this.store.isWebGLReady = false;
      notice?.classList.remove('hidden');
      return createFallbackArena(canvas);
    }
  }

  _toggleMute() {
    const muted = audio.toggleMute();
    setMutedPref(muted);
    this.modals.syncMuteUI(muted);
    return muted;
  }

  _bindGlobalControls() {
    // Mute toggles
    document.getElementById('btnMuteLobby')?.addEventListener('click', () => this._toggleMute());
    document.getElementById('btnMuteBattle')?.addEventListener('click', () => this._toggleMute());

    // Guard & Charge
    document.getElementById('btnGuard')?.addEventListener('click', () => {
      if (this.store.busy || !this.store.battleState || this.store.battleState.winner) return;
      this.director.handleActiveAction(GUARD_ACTION);
    });

    // v4.0 MCP Plugin Hot-Plug button
    document.getElementById('btnPlugin')?.addEventListener('click', (e) => {
      if (this.store.busy || !this.store.battleState || this.store.battleState.winner) return;
      audio.playClick();
      this.director.openPluginInstallModal(e.currentTarget);
    });

    // 3vs3 Switch button
    document.getElementById('btnSwitch')?.addEventListener('click', (e) => {
      if (this.store.busy || !this.store.battleState || this.store.battleState.winner) return;
      audio.playClick();
      this.director.openSwitchModal(false, e.currentTarget);
    });

    // Speed toggle (synced with 3D VFX speed)
    document.getElementById('btnSpeed')?.addEventListener('click', () => {
      audio.playClick();
      this.store.speedMult = this.store.speedMult === 1 ? 2 : 1;
      this.arena.setVfxSpeed(this.store.speedMult);
      const btn = document.getElementById('btnSpeed');
      if (btn) {
        btn.textContent = `⏩ ${this.store.speedMult}x`;
        btn.classList.toggle('active', this.store.speedMult === 2);
      }
    });

    // Log toggle
    document.getElementById('btnLogToggle')?.addEventListener('click', () => {
      audio.playClick();
      const logEl = document.getElementById('battleLog');
      if (!logEl) return;
      const open = !logEl.classList.toggle('hidden');
      document.getElementById('btnLogToggle')?.classList.toggle('active', open);
    });

    // Mobile Battle skill descriptions toggle
    const skillInfoBtn = document.getElementById('btnSkillInfoToggle');
    skillInfoBtn?.addEventListener('click', () => {
      audio.playClick();
      const dock = document.getElementById('commandDock');
      if (!dock) return;
      const active = dock.classList.toggle('show-mobile-desc');
      skillInfoBtn.textContent = active ? 'ℹ️ 닫기' : 'ℹ️ 설명';
      skillInfoBtn.classList.toggle('active', active);
    });

    // Exit battle to lobby
    document.getElementById('btnExitLobby')?.addEventListener('click', () => {
      this.director.returnToLobby();
    });
  }

  _setupCyberPointerFx() {
    document.addEventListener('pointerover', (e) => {
      const btn = e.target.closest('button:not(:disabled), .roster-item, .switch-option');
      if (!btn || btn.contains(e.relatedTarget)) return;
      audio.playHover();
    });

    document.addEventListener('pointerdown', (e) => {
      const el = e.target.closest('button:not(:disabled), .roster-item, .switch-option');
      if (!el) return;
      let color = '#00f0ff';
      if (el.classList.contains('danger') || el.dataset.slot === 'enemy') color = '#fb7185';
      else if (el.classList.contains('ult-ready')) color = '#c084fc';
      else if (el.dataset.color) color = el.dataset.color;
      this._spawnClickRipple(e.clientX, e.clientY, color);
    });
  }

  _spawnClickRipple(x, y, color = '#00f0ff') {
    const ring = document.createElement('div');
    ring.className = 'cyber-ripple';
    ring.style.left = `${x}px`;
    ring.style.top = `${y}px`;
    ring.style.setProperty('--rc', color);

    const diamond = document.createElement('div');
    diamond.className = 'cyber-ripple-diamond';
    diamond.style.left = `${x}px`;
    diamond.style.top = `${y}px`;
    diamond.style.setProperty('--rc', color);

    document.body.appendChild(ring);
    document.body.appendChild(diamond);
    setTimeout(() => { ring.remove(); diamond.remove(); }, 460);

    const dirs = [[-28, -24], [28, -24], [-26, 26], [26, 26]];
    for (const [dx, dy] of dirs) {
      const sp = document.createElement('div');
      sp.className = 'cyber-spark';
      sp.style.left = `${x}px`;
      sp.style.top = `${y}px`;
      sp.style.setProperty('--rc', color);
      sp.style.setProperty('--dx', `${dx + (Math.random() - 0.5) * 12}px`);
      sp.style.setProperty('--dy', `${dy + (Math.random() - 0.5) * 12}px`);
      document.body.appendChild(sp);
      setTimeout(() => sp.remove(), 380);
    }
  }

  _setupKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const closedModal = this.modals.closeTopModal();
        if (!closedModal && this.store.mobileDrawer !== 'none') {
          this.lobby.setMobileDrawer('none');
        }
        return;
      }

      const battleScreen = document.getElementById('battleScreen');
      const inBattle = battleScreen && !battleScreen.classList.contains('hidden');
      if (!inBattle || this.modals.isAnyModalOpen() || !this.store.battleState || this.store.battleState.winner) {
        return;
      }

      if (e.code === 'Space') e.preventDefault();

      const k = e.key.toLowerCase();
      if (k === 'l') { document.getElementById('btnLogToggle')?.click(); return; }
      if (k === 't') { document.getElementById('btnTypeChartBattle')?.click(); return; }
      if (k === 'x') { document.getElementById('btnSpeed')?.click(); return; }
      if (this.store.busy || performance.now() < this.store.inputLockUntil) return;

      const side = this.store.mode === 'multi' ? this.store.activeSide : 'player';
      const f = this.store.battleState.fighters[side];

      const p2KeyMap = { u: 0, i: 1, o: 2, p: 3, numpad1: 0, numpad2: 1, numpad3: 2, numpad4: 3 };
      const codeLower = (e.code || '').toLowerCase();

      if (this.store.mode === 'multi' && side === 'enemy') {
        if (k in p2KeyMap || codeLower in p2KeyMap) {
          const idx = k in p2KeyMap ? p2KeyMap[k] : p2KeyMap[codeLower];
          const skill = f.agent.skills[idx];
          if (skill) this.director.handleActiveAction(skill);
          return;
        }
        if (k === '[' || codeLower === 'numpad5') {
          e.preventDefault();
          this.director.handleActiveAction(GUARD_ACTION);
          return;
        }
        if (k === ']') {
          const btn = document.getElementById('btnPlugin');
          if (btn && !btn.disabled) {
            e.preventDefault();
            audio.playClick();
            this.director.openPluginInstallModal(btn);
          }
          return;
        }
      }

      if (['1', '2', '3', '4'].includes(k)) {
        const skill = f.agent.skills[Number(k) - 1];
        if (skill) this.director.handleActiveAction(skill);
      } else if (k === '5' || e.code === 'Space') {
        e.preventDefault();
        this.director.handleActiveAction(GUARD_ACTION);
      } else if (k === 'p') {
        const btn = document.getElementById('btnPlugin');
        if (btn && !btn.disabled) {
          audio.playClick();
          this.director.openPluginInstallModal(btn);
        }
      } else if (k === 's' && this.store.mode === 'team3v3') {
        this.director.openSwitchModal(false);
      }
    });
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new GameApp();
  window.__agentArena = app;
  window.__agentArenaApp = app;
});
