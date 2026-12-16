import { TYPES, STATUSES, getTypeMultiplier } from '../data/types.js';
import { AGENTS, AGENT_MAP } from '../data/agents.js';
import {
  GUARD_ACTION,
  createBattleState,
  applyOpeningPassives,
  canUseAction,
  getEffectiveSkillCost,
  getStat,
  resolveActionOrder,
  resolveAlternatingOrder,
  executeSingleAction,
  resolveTurnEnd
} from '../engine/battleEngine.js';
import { chooseAiAction } from '../engine/aiController.js';
import { Arena3D } from '../render/arena3d.js';
import { audio } from '../audio/synthAudio.js';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

class GameApp {
  constructor() {
    this.arena = new Arena3D(document.getElementById('arenaCanvas'));
    this.gameMode = 'single'; // 'single' | 'multi'
    this.pickSlot = 'player';
    this.typeFilter = 'ALL';
    this.playerAgentId = '02_pickle';
    this.enemyAgentId = '01_meta_muse';
    this.previewAgentId = '02_pickle';
    this.difficulty = 'normal';
    this.speedMult = 1;

    this.battleState = null;
    this.activeSide = 'player'; // used in 'multi' alternating turns
    this.roundQueue = [];
    this.roundStepIndex = 0;
    this.busy = false;
    this.logs = [];

    this._bindEvents();
    this._setupCyberPointerFx();
    this._renderLobby();
    this._showPreview(this.previewAgentId);
  }

  _setupCyberPointerFx() {
    // Tactile cyber hover tick on interactive elements
    document.addEventListener('pointerover', (e) => {
      const btn = e.target.closest('button:not(:disabled), .roster-item');
      if (!btn || btn.contains(e.relatedTarget)) return;
      audio.playHover();
    });

    // Global cyber neon click ripple + diamond lock + 4-way micro sparks
    document.addEventListener('pointerdown', (e) => {
      const el = e.target.closest('button:not(:disabled), .roster-item');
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

    // 4-way diagonal micro sparks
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

  _bindEvents() {
    // Singleplay / Local 2P Multiplay mode switcher
    document.querySelectorAll('#modeSwitcher .mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        audio.playClick();
        this.gameMode = btn.dataset.mode;
        document.querySelectorAll('#modeSwitcher .mode-btn').forEach(b => b.classList.toggle('active', b === btn));
        this._renderLobby();
      });
    });

    // Mobile Lobby bottom sheet tabs (Roster vs Detail)
    document.querySelectorAll('#mobileLobbyTabs .ml-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        audio.playClick();
        const tab = btn.dataset.mtab;
        document.querySelectorAll('#mobileLobbyTabs .ml-tab').forEach(b => b.classList.toggle('active', b === btn));
        const layout = document.getElementById('lobbyLayout');
        layout.classList.toggle('mobile-tab-roster', tab === 'roster');
        layout.classList.toggle('mobile-tab-detail', tab === 'detail');
      });
    });

    // Mobile Battle skill descriptions toggle
    const skillInfoBtn = document.getElementById('btnSkillInfoToggle');
    if (skillInfoBtn) {
      skillInfoBtn.addEventListener('click', () => {
        audio.playClick();
        const dock = document.getElementById('commandDock');
        const active = dock.classList.toggle('show-mobile-desc');
        skillInfoBtn.textContent = active ? 'ℹ️ 닫기' : 'ℹ️ 설명';
      });
    }

    // Pick slot tabs
    document.querySelectorAll('.pick-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        audio.playClick();
        this.pickSlot = btn.dataset.slot;
        document.querySelectorAll('.pick-tab').forEach(b => b.classList.toggle('active', b === btn));
      });
    });

    // Type filters
    document.querySelectorAll('.tf-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        audio.playClick();
        this.typeFilter = btn.dataset.type;
        document.querySelectorAll('.tf-btn').forEach(b => b.classList.toggle('active', b === btn));
        this._renderRoster();
      });
    });

    // Motion tester in lobby
    document.querySelectorAll('.motion-tester .mini-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        audio.playClick();
        const u = this.arena.previewUnit;
        if (!u) return;
        const m = btn.dataset.motion;
        u.playMotion(m, 0.65);
        if (m === 'hit') u.triggerHitFlash(0.14);
        if (m === 'cast') audio.playCast(false);
        if (m === 'guard') audio.playShield();
      });
    });

    // Difficulty
    document.querySelectorAll('.diff-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        audio.playClick();
        this.difficulty = btn.dataset.diff;
        document.querySelectorAll('.diff-btn').forEach(b => b.classList.toggle('active', b === btn));
      });
    });

    // Random Enemy (or randomize both in multiplay)
    document.getElementById('btnRandomEnemy').addEventListener('click', () => {
      audio.playClick();
      if (this.gameMode === 'multi') {
        const p1 = AGENTS[Math.floor(Math.random() * AGENTS.length)];
        const pool2 = AGENTS.filter(a => a.id !== p1.id);
        const p2 = pool2[Math.floor(Math.random() * pool2.length)];
        this.playerAgentId = p1.id;
        this.enemyAgentId = p2.id;
        this.previewAgentId = this.pickSlot === 'player' ? p1.id : p2.id;
      } else {
        const pool = AGENTS.filter(a => a.id !== this.playerAgentId);
        const pick = pool[Math.floor(Math.random() * pool.length)];
        this.enemyAgentId = pick.id;
        this.previewAgentId = pick.id;
      }
      this._renderLobby();
      this._showPreview(this.previewAgentId);
    });

    // Start Battle
    document.getElementById('btnStartBattle').addEventListener('click', () => {
      audio.playBattleStart();
      this.startBattle();
    });

    // Guard & Charge
    document.getElementById('btnGuard').addEventListener('click', () => {
      if (this.busy || !this.battleState || this.battleState.winner) return;
      this._handleActiveAction(GUARD_ACTION);
    });

    // Speed toggle
    document.getElementById('btnSpeed').addEventListener('click', () => {
      audio.playClick();
      this.speedMult = this.speedMult === 1 ? 2 : 1;
      document.getElementById('btnSpeed').textContent = `⏩ ${this.speedMult}x`;
    });

    // Mute toggles
    const toggleMute = () => {
      const m = audio.toggleMute();
      document.getElementById('btnMuteLobby').textContent = m ? '🔇 사운드 OFF' : '🔊 사운드 ON';
      document.getElementById('btnMuteBattle').textContent = m ? '🔇' : '🔊';
    };
    document.getElementById('btnMuteLobby').addEventListener('click', toggleMute);
    document.getElementById('btnMuteBattle').addEventListener('click', toggleMute);

    // Log toggle
    document.getElementById('btnLogToggle').addEventListener('click', () => {
      audio.playClick();
      document.getElementById('battleLog').classList.toggle('hidden');
    });

    // Audio Mixer Modal
    const openAudioModal = () => {
      audio.playClick();
      document.getElementById('nowPlayingLabel').textContent = audio.getTrackLabel();
      document.getElementById('audioModal').classList.remove('hidden');
    };
    document.getElementById('btnAudioMixerLobby').addEventListener('click', openAudioModal);
    document.getElementById('btnAudioMixerBattle').addEventListener('click', openAudioModal);
    document.getElementById('btnCloseAudioModal').addEventListener('click', () => {
      audio.playClick();
      document.getElementById('audioModal').classList.add('hidden');
    });
    document.getElementById('audioModal').addEventListener('click', (e) => {
      if (e.target.id === 'audioModal') document.getElementById('audioModal').classList.add('hidden');
    });

    const bgmSlider = document.getElementById('bgmVolSlider');
    const sfxSlider = document.getElementById('sfxVolSlider');
    bgmSlider.value = Math.round(audio.bgmVol * 100);
    sfxSlider.value = Math.round(audio.sfxVol * 100);
    document.getElementById('bgmVolVal').textContent = `${bgmSlider.value}%`;
    document.getElementById('sfxVolVal').textContent = `${sfxSlider.value}%`;

    bgmSlider.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      document.getElementById('bgmVolVal').textContent = `${v}%`;
      audio.setBgmVolume(v / 100);
    });
    sfxSlider.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      document.getElementById('sfxVolVal').textContent = `${v}%`;
      audio.setSfxVolume(v / 100);
    });
    sfxSlider.addEventListener('change', () => audio.playClick());

    document.querySelectorAll('#trackPreviewGrid .mini-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        audio.playClick();
        audio.playBgm(btn.dataset.track, 0.5);
      });
    });

    window.addEventListener('aa-bgm-changed', (e) => {
      const lbl = document.getElementById('nowPlayingLabel');
      if (lbl) lbl.textContent = e.detail.title;
    });

    // Type chart modal
    const openTypeModal = () => {
      audio.playClick();
      document.getElementById('typeModal').classList.remove('hidden');
    };
    document.getElementById('btnTypeChartLobby').addEventListener('click', openTypeModal);
    document.getElementById('btnTypeChartBattle').addEventListener('click', openTypeModal);
    document.getElementById('btnCloseTypeModal').addEventListener('click', () => {
      document.getElementById('typeModal').classList.add('hidden');
    });
    document.getElementById('typeModal').addEventListener('click', (e) => {
      if (e.target.id === 'typeModal') document.getElementById('typeModal').classList.add('hidden');
    });

    // Exit / Rematch
    document.getElementById('btnExitLobby').addEventListener('click', () => this.returnToLobby());
    document.getElementById('btnBackLobby').addEventListener('click', () => this.returnToLobby());
    document.getElementById('btnRematch').addEventListener('click', () => {
      audio.playClick();
      document.getElementById('resultModal').classList.add('hidden');
      this.startBattle();
    });
  }

  async _showPreview(agentId) {
    const a = AGENT_MAP[agentId];
    if (!a) return;
    await this.arena.showPreviewUnit(a);
  }

  _renderLobby() {
    const isMulti = this.gameMode === 'multi';
    document.getElementById('tabSlotPlayer').textContent = isMulti ? '1. 🔵 1P 에이전트' : '1. 내 에이전트 선택';
    document.getElementById('tabSlotEnemy').textContent = isMulti ? '2. 🔴 2P 에이전트' : '2. 상대 AI 선택';
    document.getElementById('diffGroup').classList.toggle('hidden', isMulti);
    document.getElementById('multiHint').classList.toggle('hidden', !isMulti);
    document.getElementById('btnRandomEnemy').textContent = isMulti ? '🎲 양측 랜덤' : '🎲 랜덤 상대';
    document.getElementById('btnStartBattle').textContent = isMulti
      ? '⚔️ 1P vs 2P 로컬 결투 시작'
      : '⚔️ 1 vs 1 결투 시작 (vs AI)';

    this._renderRoster();
    this._renderDetail(AGENT_MAP[this.previewAgentId]);
    this._renderMatchupSlots();
  }

  _renderRoster() {
    const grid = document.getElementById('rosterGrid');
    const isMulti = this.gameMode === 'multi';
    const list = this.typeFilter === 'ALL' ? AGENTS : AGENTS.filter(a => a.type === this.typeFilter);
    grid.innerHTML = list.map(a => {
      const t = TYPES[a.type];
      const isP = a.id === this.playerAgentId;
      const isE = a.id === this.enemyAgentId;
      const isPrev = a.id === this.previewAgentId;
      const cls = [
        'roster-item',
        isP ? 'is-player' : '',
        isE ? 'is-enemy' : '',
        isPrev ? 'is-preview' : ''
      ].join(' ');
      let badge = '';
      if (isP && isE) badge = `<span class="pick-badge both">${isMulti ? '1P·2P' : '미러'}</span>`;
      else if (isP) badge = `<span class="pick-badge p1">${isMulti ? '1P' : '내 팀'}</span>`;
      else if (isE) badge = `<span class="pick-badge ai">${isMulti ? '2P' : '상대'}</span>`;
      return `
        <div class="${cls}" data-id="${a.id}">
          <img class="roster-thumb" src="${a.img}" alt="${a.name}" />
          <div class="roster-info">
            <div class="roster-name">${a.name}</div>
            <div class="roster-type" style="color:${t.color};">${t.icon} ${t.name}</div>
          </div>
          ${badge}
        </div>
      `;
    }).join('');

    grid.querySelectorAll('.roster-item').forEach(el => {
      el.addEventListener('click', () => {
        audio.playClick();
        const id = el.dataset.id;
        if (this.pickSlot === 'player') this.playerAgentId = id;
        else this.enemyAgentId = id;
        this.previewAgentId = id;
        this._renderLobby();
        this._showPreview(id);
      });
    });
  }

  _renderDetail(a) {
    const t = TYPES[a.type];
    const box = document.getElementById('agentDetailBox');
    box.innerHTML = `
      <div class="det-head">
        <img class="det-img" src="${a.img}" alt="${a.name}" />
        <div>
          <div class="det-title">${a.name} <span style="font-size:12px;color:${t.color};">${t.icon} ${t.name}</span></div>
          <div class="det-sub">${a.en} · ${a.dev} · ${a.role}</div>
        </div>
      </div>
      <div class="stat-bars">
        <div class="stat-chip"><div class="sk">HP</div><div class="sv" style="color:#4ade80;">${Math.round(a.stats.hp * 1.8)}</div></div>
        <div class="stat-chip"><div class="sk">TK</div><div class="sv" style="color:#38bdf8;">${a.stats.tk}</div></div>
        <div class="stat-chip"><div class="sk">ATK</div><div class="sv" style="color:#fb923c;">${a.stats.atk}</div></div>
        <div class="stat-chip"><div class="sk">DEF</div><div class="sv" style="color:#a78bfa;">${a.stats.def}</div></div>
        <div class="stat-chip"><div class="sk">SPD</div><div class="sv" style="color:#facc15;">${a.stats.spd}</div></div>
      </div>
      <div class="passive-card">
        <div class="passive-title">⚡ 고유 패시브 · ${a.passive.name}</div>
        <div class="passive-desc">${a.passive.desc}</div>
      </div>
      <div class="det-skills">
        ${a.skills.map(s => {
          const st = TYPES[s.type] || t;
          return `
            <div class="det-skill" style="border-left-color:${st.color};">
              <div class="det-skill-top">
                <span>${st.icon} ${s.name}</span>
                <span style="color:#7dd3fc;">${s.cost === 0 ? '0 TK (+충전)' : s.cost + ' TK'}${s.power ? ' · 위력 ' + s.power + (s.hits ? '×' + s.hits : '') : ' · 보조'}</span>
              </div>
              <div class="det-skill-desc">${s.desc}</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  _renderMatchupSlots() {
    const p = AGENT_MAP[this.playerAgentId];
    const e = AGENT_MAP[this.enemyAgentId];
    const isMulti = this.gameMode === 'multi';
    document.getElementById('slotPlayer').innerHTML = `
      <img src="${p.img}" alt="${p.name}" />
      <div style="min-width:0;">
        <div class="ms-lbl" style="color:#67e8f9;">${isMulti ? '🔵 1P' : '내 에이전트'}</div>
        <div class="ms-name">${p.name}</div>
      </div>
    `;
    document.getElementById('slotEnemy').innerHTML = `
      <img src="${e.img}" alt="${e.name}" />
      <div style="min-width:0;">
        <div class="ms-lbl" style="color:#fda4af;">${isMulti ? '🔴 2P' : '상대 AI'}</div>
        <div class="ms-name">${e.name}</div>
      </div>
    `;
  }

  // ==================== BATTLE FLOW ====================

  async startBattle() {
    this.busy = true;
    this.logs = [];
    document.getElementById('battleLog').innerHTML = '';
    document.getElementById('battleLog').classList.add('hidden');
    document.getElementById('lobbyScreen').classList.add('hidden');
    document.getElementById('battleScreen').classList.remove('hidden');
    document.getElementById('resultModal').classList.add('hidden');

    this.battleState = createBattleState(this.playerAgentId, this.enemyAgentId);
    const pAgent = this.battleState.fighters.player.agent;
    const eAgent = this.battleState.fighters.enemy.agent;

    this._setCaption(`${pAgent.name} vs ${eAgent.name} — 프로토콜 아레나 접속!`);
    await this.arena.loadBattleUnits(pAgent, eAgent);
    this._renderHud();
    this._renderCommands();
    this._setDockLocked(true);

    audio.startBgm(false);
    await sleep(600 / this.speedMult);

    // Opening passives (e.g., Kakao Seontok)
    const openEvs = applyOpeningPassives(this.battleState);
    for (const ev of openEvs) {
      await this._playEvent(ev);
    }

    if (this.gameMode === 'multi') {
      this._beginMultiRound();
    } else {
      this.activeSide = 'player';
      this._renderHud();
      this._renderCommands();
      this._setCaption('행동을 선택하세요!');
      this._setDockLocked(false);
    }
    this.busy = false;
  }

  _beginMultiRound() {
    this.roundQueue = resolveAlternatingOrder(this.battleState);
    this.roundStepIndex = 0;
    this._promptNextMultiPlayer();
  }

  _promptNextMultiPlayer() {
    this.activeSide = this.roundQueue.shift();
    const f = this.battleState.fighters[this.activeSide];
    const pTag = this.activeSide === 'player' ? '🔵 1P' : '🔴 2P';
    this.arena.setCameraPreset(this.activeSide === 'player' ? 'IDLE_BATTLE' : 'IDLE_BATTLE_P2');
    this._renderHud();
    this._renderCommands();
    this._setCaption(`TURN ${String(this.battleState.turn).padStart(2, '0')} — ${pTag} (${f.agent.name}) 차례입니다!`);
    this._setDockLocked(false);
  }

  returnToLobby() {
    audio.playClick();
    audio.playBgm('lobby', 0.7);
    this.arena.setTimeScale(1.0);
    document.getElementById('battleScreen').classList.add('hidden');
    document.getElementById('resultModal').classList.add('hidden');
    document.getElementById('lobbyScreen').classList.remove('hidden');
    this._renderLobby();
    this._showPreview(this.previewAgentId);
  }

  async _handleActiveAction(action) {
    if (this.gameMode === 'multi') {
      return this._handleMultiAction(action);
    }
    return this._handleSingleAction(action);
  }

  async _handleMultiAction(action) {
    const side = this.activeSide;
    const check = canUseAction(this.battleState.fighters[side], action);
    if (!check.ok) {
      audio.playError();
      this._setCaption(check.reason);
      return;
    }

    if (action.kind === 'guard') audio.playShield();
    else audio.playSkillLock(action.intensity === 'ultimate');

    this.busy = true;
    this._setDockLocked(true);

    const actedFirst = this.roundStepIndex === 0;
    this.roundStepIndex += 1;

    const evs = executeSingleAction(this.battleState, side, action, actedFirst);
    for (const ev of evs) {
      await this._playEvent(ev);
    }

    // Check if round finished (both players acted) and nobody is KO
    if (!this.battleState.winner && this.roundQueue.length === 0) {
      const endEvs = resolveTurnEnd(this.battleState, { preserveGuards: true });
      for (const ev of endEvs) {
        await this._playEvent(ev);
      }
    }

    this._syncStatusVisuals();
    this._renderHud();

    // Update pinch BGM speed
    const pRatio = this.battleState.fighters.player.hp / this.battleState.fighters.player.maxHp;
    const eRatio = this.battleState.fighters.enemy.hp / this.battleState.fighters.enemy.maxHp;
    audio.setBgmPinch(pRatio <= 0.30 || eRatio <= 0.30);

    if (this.battleState.winner) {
      await this._showResult();
    } else if (this.roundQueue.length > 0) {
      this._promptNextMultiPlayer();
    } else {
      this._beginMultiRound();
    }
    this.busy = false;
  }

  async _handleSingleAction(playerAction) {
    const check = canUseAction(this.battleState.fighters.player, playerAction);
    if (!check.ok) {
      audio.playError();
      this._setCaption(check.reason);
      return;
    }

    if (playerAction.kind === 'guard') {
      audio.playShield();
    } else {
      audio.playSkillLock(playerAction.intensity === 'ultimate');
    }
    this.busy = true;
    this._setDockLocked(true);

    const enemyAction = chooseAiAction(this.battleState, 'enemy', this.difficulty);
    const order = resolveActionOrder(this.battleState, playerAction, enemyAction);

    for (let i = 0; i < order.length; i++) {
      const side = order[i];
      const act = side === 'player' ? playerAction : enemyAction;
      const evs = executeSingleAction(this.battleState, side, act, i === 0);
      for (const ev of evs) {
        await this._playEvent(ev);
      }
      if (this.battleState.winner) break;
    }

    if (!this.battleState.winner) {
      const endEvs = resolveTurnEnd(this.battleState);
      for (const ev of endEvs) {
        await this._playEvent(ev);
      }
    }

    this.arena.setCameraPreset('IDLE_BATTLE');
    this._syncStatusVisuals();
    this._renderHud();

    // Update pinch BGM speed
    const pRatio = this.battleState.fighters.player.hp / this.battleState.fighters.player.maxHp;
    const eRatio = this.battleState.fighters.enemy.hp / this.battleState.fighters.enemy.maxHp;
    audio.setBgmPinch(pRatio <= 0.28 || eRatio <= 0.28);

    if (this.battleState.winner) {
      await this._showResult();
    } else {
      this._renderCommands();
      this._setCaption(`TURN ${String(this.battleState.turn).padStart(2, '0')} — 행동을 선택하세요!`);
      this._setDockLocked(false);
    }
    this.busy = false;
  }

  async _playEvent(ev) {
    const sp = this.speedMult;
    if (ev.message) {
      this._setCaption(ev.message);
      this._addLog(ev.message);
    }

    if (ev.type === 'CAST') {
      const isUlt = ev.skill.intensity === 'ultimate';
      const u = this.arena.units[ev.side];
      audio.playCast(isUlt, ev.skill.vfx);
      if (ev.skill.id === 'voice_call_bomb' || ev.skill.id === 'call_for_me') {
        audio.playPhoneRing();
      }
      if (isUlt) {
        this.arena.setCameraPreset('ULT_SWEEP', ev.side);
        this._showUltimateCutin(this.battleState.fighters[ev.side].agent, ev.skill.name);
        u?.playMotion('cast', 0.7 / sp);
        await sleep(820 / sp);
      } else {
        this.arena.setCameraPreset('CAST_ZOOM', ev.side);
        u?.playMotion(ev.skill.kind === 'support' ? 'cast' : 'attack', 0.52 / sp);
        await sleep(340 / sp);
      }
      this._renderHud();
      return;
    }

    if (ev.type === 'GUARD') {
      const u = this.arena.units[ev.side];
      audio.playShield();
      u?.playMotion('guard', 0.5 / sp);
      const pos = this.arena.getSocketWorldPos(ev.side, 'center');
      this.arena.vfx.playSkillVfx('SHIELD_DOME', ev.vfxType, pos, pos, sp);
      if (ev.tkDelta > 0) this._spawnPopup(ev.side, `+${ev.tkDelta} TK`, 'tk', '방어 태세');
      this._renderHud();
      await sleep(520 / sp);
      return;
    }

    if (ev.type === 'SUPPORT_RESOLVE') {
      audio.playBuff();
      const start = this.arena.getSocketWorldPos(ev.side, 'center');
      const target = this.arena.getSocketWorldPos(ev.target, 'center');
      this.arena.vfx.playSkillVfx(ev.vfx, ev.vfxType, start, target, sp);
      this._syncStatusVisuals();
      this._renderHud();
      await sleep(520 / sp);
      return;
    }

    if (ev.type === 'DAMAGE') {
      const isUlt = ev.intensity === 'ultimate';
      const start = this.arena.getSocketWorldPos(ev.attacker, 'front');
      const end = this.arena.getSocketWorldPos(ev.side, 'center');
      this.arena.setCameraPreset('IMPACT_CAM', ev.side);

      const vfxDur = this.arena.vfx.playSkillVfx(ev.vfx, ev.vfxType, start, end, sp);
      await sleep(Math.min(340, vfxDur * 550) / sp);

      // Impact juice: hitstop + flash + shake + sound + popup
      const defUnit = this.arena.units[ev.side];
      defUnit?.playMotion('hit', 0.38 / sp);
      defUnit?.triggerHitFlash(0.12);
      audio.playHit(ev.typeMult, ev.crit, isUlt, ev.vfx);

      if (isUlt || ev.crit) {
        this.arena.triggerHitstop(isUlt ? 0.11 : 0.08);
        this.arena.triggerShake(isUlt ? 0.34 : 0.24, 0.30);
      } else {
        this.arena.triggerHitstop(0.045);
        this.arena.triggerShake(0.14, 0.20);
      }

      const pCls = ev.crit ? 'crit' : ev.typeMult > 1 ? 'super' : ev.typeMult < 1 ? 'weak' : 'normal';
      const sub = ev.crit ? 'CRITICAL!' : ev.typeMult > 1 ? '효과 굉장!' : ev.typeMult < 1 ? '효과 별로' : '';
      this._spawnPopup(ev.side, `-${ev.totalDamage}`, pCls, sub);
      this._syncStatusVisuals();
      this._renderHud();
      await sleep(560 / sp);
      return;
    }

    if (ev.type === 'PASSIVE_TRIGGER' || ev.type === 'PASSIVE_DAMAGE' || ev.type === 'DELAYED_DAMAGE') {
      if (ev.damage) {
        const start = ev.attacker ? this.arena.getSocketWorldPos(ev.attacker, 'front') : this.arena.getSocketWorldPos(ev.side, 'top');
        const end = this.arena.getSocketWorldPos(ev.side, 'center');
        this.arena.vfx.playSkillVfx(ev.vfx || 'PROJECTILE', ev.vfxType || 'CLOUD', start, end, sp);
        await sleep(260 / sp);
        this.arena.units[ev.side]?.playMotion('hit', 0.3 / sp);
        this.arena.units[ev.side]?.triggerHitFlash(0.1);
        audio.playHit(1.0, false, false);
        this._spawnPopup(ev.side, `-${ev.damage}`, 'normal', ev.name || '추가타');
      } else if (ev.tkDelta) {
        audio.playBuff();
        this._spawnPopup(ev.side, `+${ev.tkDelta} TK`, 'tk', ev.name);
      }
      this._syncStatusVisuals();
      this._renderHud();
      await sleep(480 / sp);
      return;
    }

    if (ev.type === 'HEAL') {
      audio.playBuff();
      this._spawnPopup(ev.side, `+${ev.amount} HP`, 'heal', '회복');
      this._renderHud();
      await sleep(360 / sp);
      return;
    }

    if (ev.type === 'TK_GAIN') {
      this._spawnPopup(ev.side, `+${ev.amount} TK`, 'tk');
      this._renderHud();
      return;
    }

    if (ev.type === 'TK_DRAIN') {
      audio.playDebuff();
      this._spawnPopup(ev.side, `-${ev.amount} TK`, 'weak', '토큰 소멸');
      this._renderHud();
      await sleep(320 / sp);
      return;
    }

    if (ev.type === 'STATUS_APPLIED') {
      audio.playDebuff();
      const st = STATUSES[ev.statusId];
      this._spawnPopup(ev.side, `${st.icon} ${st.name}`, 'weak');
      this._syncStatusVisuals();
      this._renderHud();
      await sleep(360 / sp);
      return;
    }

    if (ev.type === 'DOT_DAMAGE' || ev.type === 'RECOIL' || ev.type === 'MISS_SELF_HIT') {
      audio.playHit(0.7, false, false);
      this.arena.units[ev.side]?.playMotion('hit', 0.3 / sp);
      this.arena.units[ev.side]?.triggerHitFlash(0.09);
      this._spawnPopup(ev.side, `-${ev.damage}`, 'weak');
      this._renderHud();
      await sleep(420 / sp);
      return;
    }

    if (ev.type === 'MISS' || ev.type === 'STALLED' || ev.type === 'SHIELD_BREAK' || ev.type === 'INFO') {
      if (ev.type === 'SHIELD_BREAK') audio.playShield();
      if (ev.type === 'MISS') this._spawnPopup(ev.side, 'MISS!', 'tk');
      this._syncStatusVisuals();
      this._renderHud();
      await sleep(420 / sp);
      return;
    }

    if (ev.type === 'KO') {
      audio.playKo();
      this.arena.setTimeScale(0.28);
      this.arena.triggerShake(0.36, 0.45);
      const koUnit = this.arena.units[ev.side];
      koUnit?.playMotion('ko', 1.0);
      const pos = this.arena.getSocketWorldPos(ev.side, 'center');
      const col = TYPES[this.battleState.fighters[ev.side].agent.type].hex;
      this.arena.vfx.spawnKoShatter(pos, col);
      await sleep(700);
      this.arena.setTimeScale(1.0);
      await sleep(550);
    }
  }

  _showUltimateCutin(agent, skillName) {
    const el = document.getElementById('ultCutin');
    document.getElementById('cutinPortrait').src = agent.img;
    document.getElementById('cutinAgent').textContent = `${agent.name} (${agent.en}) — ULTIMATE`;
    document.getElementById('cutinSkill').textContent = skillName;
    el.classList.remove('hidden');
    // Restart animation cleanly
    const stripe = el.querySelector('.cutin-stripe');
    stripe.style.animation = 'none';
    stripe.offsetHeight;
    stripe.style.animation = '';
    setTimeout(() => el.classList.add('hidden'), 850 / this.speedMult);
  }

  _spawnPopup(side, text, cls = 'normal', subText = '') {
    const overlay = document.getElementById('fxOverlay');
    const pt = this.arena.projectToScreen(side, 'top');
    const div = document.createElement('div');
    div.className = `dmg-popup ${cls}`;
    div.style.left = `${pt.x + (Math.random() - 0.5) * 32}px`;
    div.style.top = `${Math.max(90, pt.y)}px`;
    div.innerHTML = `${text}${subText ? `<span class="sub-tag">${subText}</span>` : ''}`;
    overlay.appendChild(div);
    setTimeout(() => div.remove(), 1100);
  }

  _syncStatusVisuals() {
    if (!this.battleState) return;
    for (const side of ['player', 'enemy']) {
      const f = this.battleState.fighters[side];
      this.arena.units[side]?.setStatusVisuals(f.debuff?.id || null, f.approval || f.guarding);
    }
  }

  _renderHud() {
    if (!this.battleState) return;
    const isMulti = this.gameMode === 'multi';
    document.getElementById('turnBadge').textContent = `TURN ${String(this.battleState.turn).padStart(2, '0')}`;
    this._renderFighterHud('enemyHud', this.battleState.fighters.enemy, isMulti ? '🔴 2P' : '상대 AI', isMulti && this.activeSide === 'enemy' && !this.battleState.winner);
    this._renderFighterHud('playerHud', this.battleState.fighters.player, isMulti ? '🔵 1P' : '내 에이전트', isMulti && this.activeSide === 'player' && !this.battleState.winner);
  }

  _renderFighterHud(elId, f, sideLabel, isActiveTurn = false) {
    const t = TYPES[f.agent.type];
    const hpPct = Math.max(0, Math.min(100, (f.hp / f.maxHp) * 100));
    const tkPct = Math.max(0, Math.min(100, (f.tk / f.maxTk) * 100));
    const hpColor = hpPct > 50 ? 'var(--hp-green)' : hpPct > 25 ? 'var(--hp-yellow)' : 'var(--hp-red)';

    const badges = [];
    if (f.approval) badges.push(`<span class="st-badge" style="color:#38bdf8;border-color:#38bdf8;">🛡️ 승인 대기</span>`);
    if (f.guarding) badges.push(`<span class="st-badge" style="color:#67e8f9;border-color:#00f0ff;">🛡️ 방어 태세</span>`);
    if (f.debuff) {
      const st = STATUSES[f.debuff.id];
      badges.push(`<span class="st-badge" style="color:${st.color};border-color:${st.color};">${st.icon} ${st.name} (${f.debuff.turns}턴)</span>`);
    }
    if (f.nextBoost > 1) badges.push(`<span class="st-badge" style="color:#fde047;">⚡ 화력 충전</span>`);
    if (f.devinAtkBonus > 0) badges.push(`<span class="st-badge" style="color:#fb923c;">ATK +${f.devinAtkBonus}%</span>`);
    for (const stat of ['atk', 'def', 'spd']) {
      const base = stat === 'atk' ? f.baseAtk : stat === 'def' ? f.baseDef : f.baseSpd;
      const cur = getStat(f, stat);
      if (cur > base) badges.push(`<span class="st-badge" style="color:#4ade80;">${stat.toUpperCase()} ↑</span>`);
      else if (cur < base) badges.push(`<span class="st-badge" style="color:#f87171;">${stat.toUpperCase()} ↓</span>`);
    }

    const el = document.getElementById(elId);
    el.classList.toggle('active-turn', isActiveTurn);
    const existingTrail = el.querySelector('.bar-trail');
    const prevPct = existingTrail ? existingTrail.dataset.hpPct : hpPct;
    const turnTag = isActiveTurn
      ? `<span class="active-turn-tag ${f.side === 'player' ? 'p1' : 'p2'}">▶ YOUR TURN</span>`
      : '';

    el.innerHTML = `
      <div class="hud-head">
        <img class="hud-portrait" src="${f.agent.img}" alt="${f.agent.name}" />
        <div style="min-width:0;flex:1;">
          <div class="hud-name-row">
            <span class="hud-name">${f.agent.name}</span>
            <span class="hud-type" style="background:${t.color}28;color:${t.color};">${t.icon} ${t.name}</span>
            ${turnTag}
          </div>
          <div class="hud-side">${sideLabel} · 패시브: ${f.agent.passive.name}</div>
        </div>
      </div>
      <div class="bar-wrap">
        <div class="bar-label"><span>HP</span><span>${f.hp} / ${f.maxHp}</span></div>
        <div class="bar-track">
          <div class="bar-trail" data-hp-pct="${hpPct}" style="width:${prevPct}%;"></div>
          <div class="bar-fill" style="width:${hpPct}%;background:${hpColor};"></div>
        </div>
      </div>
      <div class="bar-wrap">
        <div class="bar-label"><span style="color:#7dd3fc;">TK (토큰)</span><span style="color:#7dd3fc;">${f.tk} / ${f.maxTk}</span></div>
        <div class="bar-track tk">
          <div class="bar-fill tk" style="width:${tkPct}%;"></div>
        </div>
      </div>
      <div class="status-row">${badges.join('')}</div>
    `;

    // Trigger delayed red damage trail smoothly on next frame
    requestAnimationFrame(() => {
      const tr = el.querySelector('.bar-trail');
      if (tr) tr.style.width = `${hpPct}%`;
    });
  }

  _renderCommands() {
    const isMulti = this.gameMode === 'multi';
    const side = isMulti ? this.activeSide : 'player';
    const oppSide = side === 'player' ? 'enemy' : 'player';
    const p = this.battleState.fighters[side];
    const e = this.battleState.fighters[oppSide];
    const dock = document.getElementById('commandDock');
    const banner = document.getElementById('dockTurnBanner');
    const grid = document.getElementById('skillGrid');
    const tooltip = document.getElementById('skillTooltip');

    dock.classList.toggle('dock-p1', side === 'player');
    dock.classList.toggle('dock-p2', side === 'enemy');

    if (isMulti) {
      banner.classList.remove('hidden');
      banner.className = `dock-turn-banner ${side === 'player' ? 'p1' : 'p2'}`;
      banner.innerHTML = `
        <span>${side === 'player' ? '🔵 1P TURN' : '🔴 2P TURN'} · ${p.agent.name}</span>
        <span>보유 토큰: ${p.tk} / ${p.maxTk} TK</span>
      `;
    } else {
      banner.classList.add('hidden');
    }

    grid.innerHTML = p.agent.skills.map((s, idx) => {
      const check = canUseAction(p, s);
      const cost = getEffectiveSkillCost(p, s);
      const st = TYPES[s.type] || TYPES[p.agent.type];
      const mult = s.kind === 'attack' ? getTypeMultiplier(s.type, e.agent.type) : 1.0;
      const effHtml = mult > 1
        ? '<span class="eff-badge eff-super">1.5x 굉장!</span>'
        : mult < 1
          ? '<span class="eff-badge eff-weak">0.7x 별로</span>'
          : '';
      const powText = s.kind === 'support' ? '보조/버프' : `위력 ${s.power}${s.hits ? '×' + s.hits : ''}`;
      const ultReady = check.ok && s.intensity === 'ultimate' ? ' ult-ready' : '';
      return `
        <button class="skill-btn${ultReady}" data-idx="${idx}" data-color="${st.color}" style="border-left-color:${st.color};" ${check.ok ? '' : 'disabled'}>
          <div class="sb-top">
            <span class="sb-name">${st.icon} ${s.name}</span>
            <span class="sb-cost ${cost === 0 ? 'free' : ''}">${cost === 0 ? '0 TK' : cost + ' TK'}</span>
          </div>
          <div class="sb-meta">
            <span>${powText}</span>
            ${effHtml}
            ${!check.ok ? `<span style="color:#f87171;">${check.reason}</span>` : ''}
          </div>
          <div class="sb-mobile-desc">${s.desc}</div>
        </button>
      `;
    }).join('');

    grid.querySelectorAll('.skill-btn').forEach(btn => {
      const skill = p.agent.skills[Number(btn.dataset.idx)];
      btn.addEventListener('mouseenter', () => {
        tooltip.textContent = `[${skill.name}] ${skill.desc}`;
      });
      btn.addEventListener('click', () => {
        if (this.busy) return;
        this._handleActiveAction(skill);
      });
    });

    const guardCheck = canUseAction(p, GUARD_ACTION);
    const guardBtn = document.getElementById('btnGuard');
    guardBtn.disabled = !guardCheck.ok;
    guardBtn.onmouseenter = () => {
      tooltip.textContent = guardCheck.ok ? GUARD_ACTION.desc : `사용 불가: ${guardCheck.reason}`;
    };
  }

  _setDockLocked(locked) {
    document.getElementById('commandDock').classList.toggle('locked', locked);
  }

  _setCaption(msg) {
    document.getElementById('captionBar').textContent = msg;
  }

  _addLog(msg) {
    const turnTag = this.battleState ? `[T${this.battleState.turn}] ` : '';
    this.logs.unshift(`${turnTag}${msg}`);
    const el = document.getElementById('battleLog');
    el.innerHTML = this.logs.slice(0, 40).map(l => `<div class="log-entry">${l}</div>`).join('');
  }

  async _showResult() {
    const isMulti = this.gameMode === 'multi';
    const p1Won = this.battleState.winner === 'player';
    audio.playVictory(isMulti ? true : p1Won);
    this.arena.setCameraPreset('VICTORY', this.battleState.winner);

    const p = this.battleState.fighters.player;
    const e = this.battleState.fighters.enemy;
    const banner = document.getElementById('resultBanner');

    if (isMulti) {
      banner.textContent = p1Won ? '🏆 1P VICTORY!' : '🏆 2P VICTORY!';
      banner.className = `result-banner ${p1Won ? 'p1win' : 'p2win'}`;
      document.getElementById('resultSub').textContent = p1Won
        ? `🔵 1P ${p.agent.name}이(가) 🔴 2P ${e.agent.name}을(를) 제압했습니다!`
        : `🔴 2P ${e.agent.name}이(가) 🔵 1P ${p.agent.name}을(를) 제압했습니다!`;
      const winF = p1Won ? p : e;
      document.getElementById('resultStats').innerHTML = `
        <div class="rs-box"><div class="rk">총 경과 턴</div><div class="rv">${this.battleState.turn} 턴</div></div>
        <div class="rs-box"><div class="rk">🔵 1P 총 피해 / 최대타</div><div class="rv" style="color:#67e8f9;">${p.telemetry.totalDamageDealt} / ${p.telemetry.maxSingleHit}</div></div>
        <div class="rs-box"><div class="rk">🔴 2P 총 피해 / 최대타</div><div class="rv" style="color:#fda4af;">${e.telemetry.totalDamageDealt} / ${e.telemetry.maxSingleHit}</div></div>
        <div class="rs-box"><div class="rk">승자 남은 HP / 치명타</div><div class="rv" style="color:#4ade80;">${winF.hp} HP · ${winF.telemetry.crits}회</div></div>
      `;
    } else {
      banner.textContent = p1Won ? '🏆 VICTORY' : '💥 DEFEAT';
      banner.className = `result-banner ${p1Won ? 'win' : 'lose'}`;
      document.getElementById('resultSub').textContent = p1Won
        ? `${p.agent.name}이(가) ${e.agent.name}을(를) 제압하고 아레나를 장악했습니다!`
        : `${e.agent.name}에게 패배했습니다. 다른 전략이나 상성으로 재도전해 보세요!`;
      document.getElementById('resultStats').innerHTML = `
        <div class="rs-box"><div class="rk">총 경과 턴</div><div class="rv">${this.battleState.turn} 턴</div></div>
        <div class="rs-box"><div class="rk">입힌 총 피해</div><div class="rv" style="color:#fb923c;">${p.telemetry.totalDamageDealt}</div></div>
        <div class="rs-box"><div class="rk">최대 단일 타격</div><div class="rv" style="color:#fde047;">${p.telemetry.maxSingleHit}</div></div>
        <div class="rs-box"><div class="rk">남은 HP / 치명타</div><div class="rv" style="color:#4ade80;">${p.hp} HP · ${p.telemetry.crits}회</div></div>
      `;
    }
    document.getElementById('resultModal').classList.remove('hidden');
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__agentArena = new GameApp();
});
