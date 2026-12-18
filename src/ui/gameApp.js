import { TYPES, STATUSES, getTypeMultiplier } from '../data/types.js';
import { AGENTS, AGENT_MAP } from '../data/agents.js';
import { AGENT_FLAVOR } from '../data/flavor.js';
import { josa } from '../data/korean.js';
import { SYNERGIES, evaluateTeamSynergies, getAgentSynergies } from '../data/synergies.js';
import { ACHIEVEMENTS } from '../data/achievements.js';
import { loadSave, resetSave, recordBattleOutcome, getCodexSummary } from '../engine/storage.js';
import {
  GUARD_ACTION,
  createBattleState,
  createTeamBattleState,
  applyOpeningPassives,
  canUseAction,
  getEffectiveSkillCost,
  getStat,
  getAliveBench,
  switchFighter,
  resolveActionOrder,
  resolveActionOrderDetailed,
  resolveAlternatingOrder,
  executeSingleAction,
  resolveTurnEnd
} from '../engine/battleEngine.js';
import { chooseAiAction, chooseAiSwitchTarget } from '../engine/aiController.js';
import { Arena3D } from '../render/arena3d.js';
import { audio } from '../audio/synthAudio.js';
import { downloadShareCard, copyResultText } from './shareCard.js';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

class GameApp {
  constructor() {
    this.arena = new Arena3D(document.getElementById('arenaCanvas'));
    this.gameMode = 'single'; // 'single' | 'multi' | 'tournament' | 'team3v3'
    this.pickSlot = 'player';
    this.typeFilter = 'ALL';

    // 1vs1 / Tournament picks
    this.playerAgentId = '02_pickle';
    this.enemyAgentId = '01_meta_muse';
    this.previewAgentId = '02_pickle';

    // 3vs3 Team picks
    this.playerTeamIds = ['02_pickle', '03_openai_dots', '14_claude_code'];
    this.enemyTeamIds = ['01_meta_muse', '07_grok_bot', '17_openclaw'];
    this.selectedTeamSlot = 0; // 0 | 1 | 2 target slot for direct 3vs3 editing
    this.mobileDrawer = 'none'; // 'none' | 'roster' | 'detail'

    this.difficulty = 'normal';
    this.speedMult = 1;

    // 2P Session Scoreboard
    this.multiScore = { p1: 0, p2: 0 };

    // Tournament State (5 Rounds)
    this.tourney = {
      active: false,
      round: 0, // 0..4
      opponents: [],
      totalTurns: 0,
      totalDamage: 0,
      carryHpRatio: 1.0,
      carryTkRatio: 0.55,
      maxHpBonusPct: 0,
      atkBonusPct: 0,
      nextShield: false,
      selectedReward: 'heal'
    };

    // Battle state
    this.battleState = null;
    this.battleSessionId = 0;
    this.transitioning = false;
    this.cutinTimer = null;
    this.copyResultTimer = null;
    this.activeSide = 'player';
    this.roundQueue = [];
    this.roundStepIndex = 0;
    this.forcedSwitchPending = false;
    this.busy = false;
    this.inputLockUntil = 0;
    this.actingSide = null;
    this.calloutResults = [];
    this.logs = [];
    this.lastResultPayload = null;
    this.tutStep = 0;

    // v3.0 Persistence, Synergies, Achievements & Codex State
    this.saveData = loadSave();
    this.synergyBannerTimer = null;
    this.achievementToastQueue = [];
    this.achievementToastActive = false;
    this.achToastTimer = null;
    this.codexResetTimer = null;
    this.activeCodexTab = 'agents';
    this.battleOutcomeRecorded = false;

    this._bindEvents();
    this._setupCyberPointerFx();
    this._setupKeyboardShortcuts();
    this._renderLobby();
    this._showPreview(this.previewAgentId);
    this._maybeOpenTutorial();
  }

  _maybeOpenTutorial() {
    if (!localStorage.getItem('aa_tutorial_seen')) {
      this._openTutorial();
    }
  }

  _openTutorial() {
    this.tutStep = 0;
    this._renderTutorialStep();
    document.getElementById('tutorialModal').classList.remove('hidden');
  }

  _renderTutorialStep() {
    document.querySelectorAll('#tutSteps .tut-slide').forEach((el, idx) => {
      el.classList.toggle('hidden', idx !== this.tutStep);
    });
    document.querySelectorAll('#tutDots .tdot').forEach((el, idx) => {
      el.classList.toggle('active', idx === this.tutStep);
    });
    document.getElementById('btnTutNext').textContent = this.tutStep < 2 ? '다음 ▶' : '🚀 바로 시작하기!';
  }

  _closeTutorial() {
    localStorage.setItem('aa_tutorial_seen', '1');
    document.getElementById('tutorialModal').classList.add('hidden');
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

  _setupKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        ['audioModal', 'typeModal', 'battleMenuModal'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
        if (!document.getElementById('codexModal')?.classList.contains('hidden')) {
          this._closeCodexModal();
        }
        if (!document.getElementById('tutorialModal').classList.contains('hidden')) {
          this._closeTutorial();
        }
        if (!this.forcedSwitchPending) document.getElementById('switchModal').classList.add('hidden');
        if (this.mobileDrawer !== 'none') this._setMobileDrawer('none');
        return;
      }

      const inBattle = !document.getElementById('battleScreen').classList.contains('hidden');
      const modalOpen = ['resultModal', 'audioModal', 'typeModal', 'switchModal', 'tutorialModal', 'battleMenuModal', 'codexModal']
        .some(id => !document.getElementById(id)?.classList.contains('hidden'));
      if (!inBattle || modalOpen || !this.battleState || this.battleState.winner) return;

      if (e.code === 'Space') e.preventDefault();

      const k = e.key.toLowerCase();
      if (k === 'l') { document.getElementById('btnLogToggle').click(); return; }
      if (k === 't') { document.getElementById('btnTypeChartBattle').click(); return; }
      if (k === 'x') { document.getElementById('btnSpeed').click(); return; }
      if (this.busy || performance.now() < this.inputLockUntil) return;

      const side = this.gameMode === 'multi' ? this.activeSide : 'player';
      const f = this.battleState.fighters[side];

      // 2P dedicated keys (U/I/O/P/[ or Numpad 1~5) + shared 1~5 fallback
      const p2KeyMap = { u: 0, i: 1, o: 2, p: 3, numpad1: 0, numpad2: 1, numpad3: 2, numpad4: 3 };
      const codeLower = (e.code || '').toLowerCase();

      if (this.gameMode === 'multi' && side === 'enemy') {
        if (k in p2KeyMap || codeLower in p2KeyMap) {
          const idx = k in p2KeyMap ? p2KeyMap[k] : p2KeyMap[codeLower];
          const skill = f.agent.skills[idx];
          if (skill) this._handleActiveAction(skill);
          return;
        }
        if (k === '[' || codeLower === 'numpad5') {
          e.preventDefault();
          this._handleActiveAction(GUARD_ACTION);
          return;
        }
      }

      if (['1', '2', '3', '4'].includes(k)) {
        const skill = f.agent.skills[Number(k) - 1];
        if (skill) this._handleActiveAction(skill);
      } else if (k === '5' || e.code === 'Space') {
        e.preventDefault();
        this._handleActiveAction(GUARD_ACTION);
      } else if (k === 's' && this.gameMode === 'team3v3') {
        this._openSwitchModal(false);
      }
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

  _bindEvents() {
    // 4-Mode Switcher
    document.querySelectorAll('#modeSwitcher .mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        audio.playClick();
        this.gameMode = btn.dataset.mode;
        if (this.gameMode === 'tournament') this.pickSlot = 'player';
        this.selectedTeamSlot = 0;
        const targetPreview = this.gameMode === 'team3v3'
          ? (this.pickSlot === 'player' ? this.playerTeamIds[0] : this.enemyTeamIds[0])
          : (this.pickSlot === 'player' ? this.playerAgentId : this.enemyAgentId);
        if (targetPreview && targetPreview !== this.previewAgentId) {
          this.previewAgentId = targetPreview;
          this._showPreview(targetPreview);
        }
        document.querySelectorAll('#modeSwitcher .mode-btn').forEach(b => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.pick-tab').forEach(b => b.classList.toggle('active', b.dataset.slot === this.pickSlot));
        this._renderLobby();
      });
    });

    // Mobile Lobby Full-Height Drawer triggers & navigation
    document.querySelectorAll('#mobileLobbyTabs .ml-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        audio.playClick();
        const tab = btn.dataset.mtab;
        this._setMobileDrawer(tab === 'detail' ? 'detail' : 'roster');
      });
    });

    document.getElementById('btnCloseRosterDrawer')?.addEventListener('click', () => {
      audio.playClick();
      this._setMobileDrawer('none');
    });
    document.getElementById('btnCloseDetailDrawer')?.addEventListener('click', () => {
      audio.playClick();
      this._setMobileDrawer('none');
    });
    document.getElementById('btnDetailDone')?.addEventListener('click', () => {
      audio.playClick();
      this._setMobileDrawer('none');
    });
    document.getElementById('btnRosterToDetail')?.addEventListener('click', () => {
      audio.playClick();
      this._setMobileDrawer('detail');
    });
    document.getElementById('btnDetailBackToRoster')?.addEventListener('click', () => {
      audio.playClick();
      this._setMobileDrawer('roster');
    });
    document.getElementById('btnDetailToRoster')?.addEventListener('click', () => {
      audio.playClick();
      this._setMobileDrawer('roster');
    });
    document.getElementById('btnRosterNextOrDone')?.addEventListener('click', () => {
      audio.playClick();
      if ((this.gameMode === 'single' || this.gameMode === 'multi') && this.pickSlot === 'player') {
        this.pickSlot = 'enemy';
        document.querySelectorAll('.pick-tab').forEach(b => b.classList.toggle('active', b.dataset.slot === 'enemy'));
        this._renderLobby();
      } else {
        this._setMobileDrawer('none');
      }
    });

    // Direct slot tap shortcut on mobile portrait matchup cards
    document.getElementById('slotPlayer')?.addEventListener('click', () => {
      if (!this._isMobilePortrait()) return;
      audio.playClick();
      this.pickSlot = 'player';
      document.querySelectorAll('.pick-tab').forEach(b => b.classList.toggle('active', b.dataset.slot === 'player'));
      this._renderLobby();
      this._setMobileDrawer('roster');
    });
    document.getElementById('slotEnemy')?.addEventListener('click', () => {
      if (!this._isMobilePortrait() || this.gameMode === 'tournament') return;
      audio.playClick();
      this.pickSlot = 'enemy';
      document.querySelectorAll('.pick-tab').forEach(b => b.classList.toggle('active', b.dataset.slot === 'enemy'));
      this._renderLobby();
      this._setMobileDrawer('roster');
    });

    // Mobile Battle skill descriptions toggle
    const skillInfoBtn = document.getElementById('btnSkillInfoToggle');
    if (skillInfoBtn) {
      skillInfoBtn.addEventListener('click', () => {
        audio.playClick();
        const dock = document.getElementById('commandDock');
        const active = dock.classList.toggle('show-mobile-desc');
        skillInfoBtn.textContent = active ? 'ℹ️ 닫기' : 'ℹ️ 설명';
        skillInfoBtn.classList.toggle('active', active);
      });
    }

    // Pick slot tabs
    document.querySelectorAll('.pick-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        if (this.gameMode === 'tournament' && btn.dataset.slot === 'enemy') return;
        audio.playClick();
        this.pickSlot = btn.dataset.slot;
        this.selectedTeamSlot = 0;
        document.querySelectorAll('.pick-tab').forEach(b => b.classList.toggle('active', b === btn));
        this._renderMatchupSlots();
        this._renderMobileDrawerChrome();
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

    // Randomizer
    document.getElementById('btnRandomEnemy').addEventListener('click', () => {
      audio.playClick();
      const shuffled = [...AGENTS].sort(() => Math.random() - 0.5);
      if (this.gameMode === 'team3v3') {
        this.playerTeamIds = shuffled.slice(0, 3).map(a => a.id);
        this.enemyTeamIds = shuffled.slice(3, 6).map(a => a.id);
        this.previewAgentId = this.playerTeamIds[0];
      } else if (this.gameMode === 'multi') {
        this.playerAgentId = shuffled[0].id;
        this.enemyAgentId = shuffled[1].id;
        this.previewAgentId = this.pickSlot === 'player' ? shuffled[0].id : shuffled[1].id;
      } else if (this.gameMode === 'tournament') {
        this.playerAgentId = shuffled[0].id;
        this.previewAgentId = shuffled[0].id;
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
      if (this.transitioning) return;
      audio.playBattleStart();
      if (this.gameMode === 'tournament') {
        this._startNewTournament();
      } else {
        this.tourney.active = false;
        this.startBattle();
      }
    });

    // Guard & Charge
    document.getElementById('btnGuard').addEventListener('click', () => {
      if (this.busy || !this.battleState || this.battleState.winner) return;
      this._handleActiveAction(GUARD_ACTION);
    });

    // 3vs3 Switch button
    document.getElementById('btnSwitch').addEventListener('click', () => {
      if (this.busy || !this.battleState || this.battleState.winner) return;
      audio.playClick();
      this._openSwitchModal(false);
    });
    document.getElementById('btnCloseSwitchModal').addEventListener('click', () => {
      if (this.forcedSwitchPending) return;
      audio.playClick();
      document.getElementById('switchModal').classList.add('hidden');
    });
    document.getElementById('switchModal').addEventListener('click', (e) => {
      if (e.target.id === 'switchModal' && !this.forcedSwitchPending) {
        audio.playClick();
        document.getElementById('switchModal').classList.add('hidden');
      }
    });

    // Speed toggle (synced with 3D VFX speed!)
    document.getElementById('btnSpeed').addEventListener('click', () => {
      audio.playClick();
      this.speedMult = this.speedMult === 1 ? 2 : 1;
      this.arena.setVfxSpeed(this.speedMult);
      document.getElementById('btnSpeed').textContent = `⏩ ${this.speedMult}x`;
      document.getElementById('btnSpeed').classList.toggle('active', this.speedMult === 2);
    });

    // Mute toggles
    const syncMuteUI = (m) => {
      document.getElementById('btnMuteLobby').textContent = m ? '🔇' : '🔊';
      document.getElementById('btnMuteBattle').textContent = m ? '🔇' : '🔊';
      const menuMute = document.getElementById('btnMenuMute');
      if (menuMute) menuMute.textContent = m ? '🔇 사운드 켜기 (음소거 해제)' : '🔊 사운드 음소거';
    };
    const toggleMute = () => {
      syncMuteUI(audio.toggleMute());
    };
    document.getElementById('btnMuteLobby').addEventListener('click', toggleMute);
    document.getElementById('btnMuteBattle').addEventListener('click', toggleMute);

    // Mobile Battle Menu Modal
    const closeBattleMenu = () => document.getElementById('battleMenuModal')?.classList.add('hidden');
    document.getElementById('btnBattleMenu')?.addEventListener('click', () => {
      audio.playClick();
      syncMuteUI(audio.muted);
      document.getElementById('battleMenuModal').classList.remove('hidden');
    });
    document.getElementById('btnCloseBattleMenu')?.addEventListener('click', () => {
      audio.playClick();
      closeBattleMenu();
    });
    document.getElementById('battleMenuModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'battleMenuModal') closeBattleMenu();
    });
    document.getElementById('btnMenuMixer')?.addEventListener('click', () => {
      closeBattleMenu();
      document.getElementById('btnAudioMixerBattle').click();
    });
    document.getElementById('btnMenuMute')?.addEventListener('click', () => {
      toggleMute();
    });
    document.getElementById('btnMenuTypeChart')?.addEventListener('click', () => {
      closeBattleMenu();
      document.getElementById('btnTypeChartBattle').click();
    });
    document.getElementById('btnMenuExitLobby')?.addEventListener('click', () => {
      closeBattleMenu();
      this.returnToLobby();
    });

    // Log toggle (syncs .active cleanly!)
    document.getElementById('btnLogToggle').addEventListener('click', () => {
      audio.playClick();
      const logEl = document.getElementById('battleLog');
      const open = !logEl.classList.toggle('hidden');
      document.getElementById('btnLogToggle').classList.toggle('active', open);
    });

    // Tutorial modal
    document.getElementById('btnTutorialLobby').addEventListener('click', () => {
      audio.playClick();
      this._openTutorial();
    });
    document.getElementById('btnSkipTutorial').addEventListener('click', () => {
      audio.playClick();
      this._closeTutorial();
    });
    document.getElementById('tutorialModal').addEventListener('click', (e) => {
      if (e.target.id === 'tutorialModal') {
        audio.playClick();
        this._closeTutorial();
      }
    });
    document.getElementById('btnTutNext').addEventListener('click', () => {
      audio.playClick();
      if (this.tutStep < 2) {
        this.tutStep += 1;
        this._renderTutorialStep();
      } else {
        this._closeTutorial();
      }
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

    // Codex & Achievements Modal
    document.getElementById('btnCodexLobby')?.addEventListener('click', () => {
      audio.playClick();
      this._openCodexModal();
    });
    document.getElementById('btnCloseCodexModal')?.addEventListener('click', () => {
      audio.playClick();
      this._closeCodexModal();
    });
    document.getElementById('codexModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'codexModal') this._closeCodexModal();
    });
    document.querySelectorAll('#codexTabs .codex-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        audio.playClick();
        this._switchCodexTab(btn.dataset.ctab);
      });
    });
    document.getElementById('btnResetRecords')?.addEventListener('click', () => {
      const btn = document.getElementById('btnResetRecords');
      if (!btn) return;
      if (btn.dataset.confirm !== 'pending') {
        audio.playClick();
        btn.dataset.confirm = 'pending';
        btn.textContent = '⚠️ 정말 초기화할까요? (다시 클릭)';
        if (this.codexResetTimer) clearTimeout(this.codexResetTimer);
        this.codexResetTimer = setTimeout(() => {
          this._resetCodexResetBtn();
        }, 3000);
      } else {
        audio.playClick();
        this._resetCodexResetBtn();
        this.saveData = resetSave();
        this._renderCodexModal();
        this._renderLobby();
      }
    });

    // Share Card & Copy Result
    document.getElementById('btnDownloadCard').addEventListener('click', () => {
      audio.playClick();
      if (this.lastResultPayload) downloadShareCard(this.lastResultPayload);
    });
    document.getElementById('btnCopyResult').addEventListener('click', async () => {
      audio.playClick();
      if (!this.lastResultPayload) return;
      await copyResultText(this.lastResultPayload);
      const btn = document.getElementById('btnCopyResult');
      if (this.copyResultTimer) clearTimeout(this.copyResultTimer);
      btn.textContent = '✅ 복사 완료!';
      this.copyResultTimer = setTimeout(() => {
        btn.textContent = '📋 전적 텍스트 복사';
        this.copyResultTimer = null;
      }, 1600);
    });

    // Tournament Reward 3-Pick-1 buttons
    document.querySelectorAll('#tourneyRewardGrid .tr-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        audio.playClick();
        this.tourney.selectedReward = btn.dataset.reward;
        document.querySelectorAll('#tourneyRewardGrid .tr-btn').forEach(b => b.classList.toggle('active', b === btn));
      });
    });

    // Exit / Rematch / Next Tournament Round
    document.getElementById('btnExitLobby').addEventListener('click', () => this.returnToLobby());
    document.getElementById('btnBackLobby').addEventListener('click', () => this.returnToLobby());
    document.getElementById('btnNextRound').addEventListener('click', () => {
      if (this.transitioning || !this.tourney.active || this.tourney.round >= 4) return;
      audio.playBattleStart();
      if (this.tourney.selectedReward === 'heal') {
        this.tourney.carryHpRatio = 1.0;
        this.tourney.carryTkRatio = 1.0;
        this.tourney.maxHpBonusPct = (this.tourney.maxHpBonusPct || 0) + 15;
        this.tourney.nextShield = false;
      } else if (this.tourney.selectedReward === 'atk') {
        this.tourney.atkBonusPct += 12;
        this.tourney.nextShield = false;
      } else if (this.tourney.selectedReward === 'shield') {
        this.tourney.nextShield = true;
      }
      document.getElementById('resultModal').classList.add('hidden');
      this.tourney.round += 1;
      this.startBattle();
    });
    document.getElementById('btnRematch').addEventListener('click', () => {
      if (this.transitioning) return;
      audio.playBattleStart();
      document.getElementById('resultModal').classList.add('hidden');
      if (this.gameMode === 'tournament') this._startNewTournament();
      else this.startBattle();
    });
  }

  _isMobilePortrait() {
    return window.innerWidth <= 860 && window.innerHeight > window.innerWidth;
  }

  _setMobileDrawer(mode = 'none') {
    this.mobileDrawer = mode;
    const layout = document.getElementById('lobbyLayout');
    if (!layout) return;
    layout.classList.toggle('mobile-drawer-roster', mode === 'roster');
    layout.classList.toggle('mobile-drawer-detail', mode === 'detail');
    this._renderMobileDrawerChrome();
  }

  _renderMobileDrawerChrome() {
    const a = AGENT_MAP[this.previewAgentId] || AGENTS[0];
    const t = TYPES[a.type];
    const heroName = document.getElementById('mobileHeroName');
    if (heroName) {
      heroName.textContent = `${a.name} · ${t.icon} ${t.name} · ${a.role}`;
    }

    const headerSub = document.getElementById('rosterHeaderMatchup');
    if (headerSub) {
      if (this.gameMode === 'team3v3') {
        const team = this.pickSlot === 'player' ? this.playerTeamIds : this.enemyTeamIds;
        const sideLbl = this.pickSlot === 'player' ? '🔵 내 팀' : '🔴 상대 AI';
        headerSub.textContent = `${sideLbl} ${this.selectedTeamSlot + 1}번 슬롯 편집 중 (${team.map(id => AGENT_MAP[id].name).join(' · ')})`;
      } else if (this.gameMode === 'tournament') {
        headerSub.textContent = `🏆 출전: ${AGENT_MAP[this.playerAgentId].name}`;
      } else {
        const pLbl = this.gameMode === 'multi' ? '1P' : '내 팀';
        const eLbl = this.gameMode === 'multi' ? '2P' : '상대';
        headerSub.textContent = `${pLbl} ${AGENT_MAP[this.playerAgentId].name} vs ${eLbl} ${AGENT_MAP[this.enemyAgentId].name}`;
      }
    }

    const summary = document.getElementById('rosterFooterSummary');
    if (summary) {
      summary.textContent = `선택됨: ${a.name} (${t.icon} ${t.name}) · HP ${Math.round(a.stats.hp * 1.8)} · ATK ${a.stats.atk} · SPD ${a.stats.spd}`;
    }

    const nextBtn = document.getElementById('btnRosterNextOrDone');
    if (nextBtn) {
      if ((this.gameMode === 'single' || this.gameMode === 'multi') && this.pickSlot === 'player') {
        nextBtn.textContent = this.gameMode === 'multi' ? '2. 🔴 2P 선택 ▶' : '2. 상대 AI 선택 ▶';
      } else {
        nextBtn.textContent = '✓ 선택 완료 · 3D 보기';
      }
    }

    const bar3v3 = document.getElementById('roster3v3Bar');
    if (bar3v3) {
      if (this.gameMode !== 'team3v3') {
        bar3v3.classList.add('hidden');
      } else {
        bar3v3.classList.remove('hidden');
        const isAi = this.pickSlot === 'enemy';
        const ids = isAi ? this.enemyTeamIds : this.playerTeamIds;
        bar3v3.innerHTML = `
          <span class="md3-label">${isAi ? '🔴 상대 슬롯 선택' : '🔵 내 팀 슬롯 선택'}</span>
          <div class="md3-slots">
            ${ids.map((id, i) => {
              const ag = AGENT_MAP[id];
              const sel = this.selectedTeamSlot === i ? (isAi ? 'selected-enemy' : 'selected') : '';
              return `<button type="button" class="team-mini-slot ${sel}" data-md3-slot="${i}" title="${i + 1}번: ${ag.name}" aria-label="${i + 1}번 슬롯 ${ag.name}"><img src="${ag.img}" alt="${ag.name}" /><span class="slot-num">${i + 1}</span></button>`;
            }).join('')}
          </div>
        `;
        bar3v3.querySelectorAll('[data-md3-slot]').forEach(btn => {
          btn.addEventListener('click', () => {
            audio.playClick();
            this.selectedTeamSlot = Number(btn.dataset.md3Slot);
            const targetId = (this.pickSlot === 'player' ? this.playerTeamIds : this.enemyTeamIds)[this.selectedTeamSlot];
            if (targetId) {
              this.previewAgentId = targetId;
              this._showPreview(targetId);
            }
            this._renderLobby();
          });
        });
      }
    }
  }

  async _showPreview(agentId) {
    const a = AGENT_MAP[agentId];
    if (!a) return;
    await this.arena.showPreviewUnit(a);
  }

  _renderLobby() {
    const m = this.gameMode;
    const tabP = document.getElementById('tabSlotPlayer');
    const tabE = document.getElementById('tabSlotEnemy');
    const diffGrp = document.getElementById('diffGroup');
    const hint = document.getElementById('modeInfoHint');
    const randBtn = document.getElementById('btnRandomEnemy');
    const startBtn = document.getElementById('btnStartBattle');

    document.getElementById('matchupSingleRow').classList.toggle('hidden', m === 'team3v3');
    document.getElementById('matchupTeamRow').classList.toggle('hidden', m !== 'team3v3');

    if (m === 'single') {
      tabP.textContent = '1. 내 에이전트 선택';
      tabE.textContent = '2. 상대 AI 선택';
      tabE.classList.remove('hidden');
      diffGrp.classList.remove('hidden');
      hint.classList.add('hidden');
      randBtn.textContent = '🎲 랜덤 상대';
      startBtn.textContent = '⚔️ 1 vs 1 결투 시작 (vs AI)';
    } else if (m === 'multi') {
      tabP.textContent = '1. 🔵 1P 에이전트';
      tabE.textContent = '2. 🔴 2P 에이전트';
      tabE.classList.remove('hidden');
      diffGrp.classList.add('hidden');
      hint.classList.remove('hidden');
      hint.textContent = `👥 한 PC 1P·2P 교대 대전 (현재 ${this.multiScore.p1}승 : ${this.multiScore.p2}승)`;
      randBtn.textContent = '🎲 양측 랜덤';
      startBtn.textContent = '⚔️ 1P vs 2P 로컬 결투 시작';
    } else if (m === 'tournament') {
      tabP.textContent = '🏆 출전 에이전트 선택';
      tabE.classList.add('hidden');
      diffGrp.classList.add('hidden');
      hint.classList.remove('hidden');
      let legacyBest = { clears: 0, bestTurns: 0 };
      try {
        legacyBest = JSON.parse(localStorage.getItem('aa_tourney_best') || '{"clears":0,"bestTurns":0}');
      } catch {}
      const saveT = this.saveData?.stats?.modes?.tournament;
      const clears = Math.max(Number(saveT?.clears) || 0, Number(legacyBest?.clears) || 0);
      const bestCandidates = [saveT?.bestTurns, legacyBest?.bestTurns]
        .map(n => Number(n))
        .filter(n => Number.isFinite(n) && n > 0 && n < 999);
      const bestTurns = bestCandidates.length > 0 ? Math.min(...bestCandidates) : 0;
      hint.textContent = clears > 0
        ? `🏆 우승 ${clears}회 · 최단 ${bestTurns || '?'}턴 클리어`
        : '🏆 5명의 AI 라이벌 연속 격파 도전! (R5 보스)';
      randBtn.textContent = '🎲 랜덤 출전';
      startBtn.textContent = '🏆 5연승 AI 패권 토너먼트 시작';
    } else if (m === 'team3v3') {
      tabP.textContent = '1. 🔵 내 팀 3체 편성';
      tabE.textContent = '2. 🔴 상대 AI 3체';
      tabE.classList.remove('hidden');
      diffGrp.classList.remove('hidden');
      hint.classList.add('hidden');
      randBtn.textContent = '🎲 팀 랜덤';
      startBtn.textContent = '🔥 3 vs 3 포켓몬식 팀 배틀 시작';
    }

    this._renderLobbySynergyPreview();
    this._renderRoster();
    this._renderDetail(AGENT_MAP[this.previewAgentId]);
    this._renderMatchupSlots();
    this._renderMobileDrawerChrome();
  }

  _renderLobbySynergyPreview() {
    const box = document.getElementById('lobbySynergyPreview');
    if (!box) return;
    if (this.gameMode !== 'team3v3') {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    const activeSyns = evaluateTeamSynergies(this.playerTeamIds);
    if (activeSyns.length === 0) {
      box.innerHTML = '<div class="lobby-syn-empty">🔗 3vs3 시너지 조건: 같은 테마 에이전트 2명 이상 편성 시 팀 시너지 발동</div>';
      return;
    }
    box.innerHTML = activeSyns.map(s => `
      <div class="syn-chip" style="--syn-col:${s.color};border-color:${s.color}88;background:${s.color}1c;">
        <span class="syn-chip-name">${s.icon} ${s.name} (${s.count}명)</span>
        <span class="syn-chip-eff">${s.effectText}</span>
      </div>
    `).join('');
  }

  _renderRoster() {
    const grid = document.getElementById('rosterGrid');
    const m = this.gameMode;
    const list = this.typeFilter === 'ALL' ? AGENTS : AGENTS.filter(a => a.type === this.typeFilter);

    grid.innerHTML = list.map(a => {
      const t = TYPES[a.type];
      let isP = false, isE = false, badge = '';
      if (m === 'team3v3') {
        const pIdx = this.playerTeamIds.indexOf(a.id);
        const eIdx = this.enemyTeamIds.indexOf(a.id);
        isP = pIdx >= 0;
        isE = eIdx >= 0;
        if (isP && isE) badge = `<span class="pick-badge both">P${pIdx + 1}·E${eIdx + 1}</span>`;
        else if (isP) badge = `<span class="pick-badge p1">팀 ${pIdx + 1}</span>`;
        else if (isE) badge = `<span class="pick-badge ai">적 ${eIdx + 1}</span>`;
      } else {
        isP = a.id === this.playerAgentId;
        isE = m !== 'tournament' && a.id === this.enemyAgentId;
        if (isP && isE) badge = `<span class="pick-badge both">${m === 'multi' ? '1P·2P' : '미러'}</span>`;
        else if (isP) badge = `<span class="pick-badge p1">${m === 'multi' ? '1P' : '내 팀'}</span>`;
        else if (isE) badge = `<span class="pick-badge ai">${m === 'multi' ? '2P' : '상대'}</span>`;
      }

      const isPrev = a.id === this.previewAgentId;
      const cls = [
        'roster-item',
        isP ? 'is-player' : '',
        isE ? 'is-enemy' : '',
        isPrev ? 'is-preview' : ''
      ].join(' ');
      return `
        <button type="button" class="${cls}" data-id="${a.id}">
          <img class="roster-thumb" src="${a.img}" alt="${a.name}" />
          <div class="roster-info">
            <div class="roster-name">${a.name}</div>
            <div class="roster-type" style="color:${t.color};">${t.icon} ${t.name}</div>
          </div>
          ${badge}
        </button>
      `;
    }).join('');

    grid.querySelectorAll('.roster-item').forEach(el => {
      el.addEventListener('click', () => {
        audio.playClick();
        const id = el.dataset.id;
        if (this.gameMode === 'team3v3') {
          const arr = this.pickSlot === 'player' ? this.playerTeamIds : this.enemyTeamIds;
          const slot = Math.max(0, Math.min(2, this.selectedTeamSlot || 0));
          const exists = arr.indexOf(id);
          if (exists >= 0) {
            const tmp = arr[slot];
            arr[slot] = arr[exists];
            arr[exists] = tmp;
          } else {
            arr[slot] = id;
            this.selectedTeamSlot = (slot + 1) % 3;
          }
        } else {
          if (this.pickSlot === 'player') this.playerAgentId = id;
          else this.enemyAgentId = id;
        }
        this.previewAgentId = id;
        this._renderLobby();
        this._showPreview(id);
      });
    });
  }

  _renderDetail(a) {
    const t = TYPES[a.type];
    const flavor = AGENT_FLAVOR[a.id];
    const box = document.getElementById('agentDetailBox');
    box.innerHTML = `
      <div class="det-head">
        <img class="det-img" src="${a.img}" alt="${a.name}" />
        <div>
          <div class="det-title">${a.name} <span style="font-size:12px;color:${t.color};">${t.icon} ${t.name}</span></div>
          <div class="det-sub">${a.en} · ${a.dev} · ${a.role}</div>
        </div>
      </div>
      ${flavor ? `<div class="trivia-bar">💡 ${flavor.trivia}</div>` : ''}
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
    if (this.gameMode === 'team3v3') {
      const renderCol = (elId, title, ids, sideKey) => {
        const isAi = sideKey === 'enemy';
        const container = document.getElementById(elId);
        container.innerHTML = `
          <div class="team-col-title ${isAi ? 'ai' : ''}">${title}</div>
          <div class="team-mini-list">
            ${ids.map((id, i) => {
              const a = AGENT_MAP[id];
              const isSel = this.pickSlot === sideKey && this.selectedTeamSlot === i;
              const selCls = isSel ? (isAi ? 'selected-enemy' : 'selected') : '';
              return `<button type="button" class="team-mini-slot ${selCls}" data-side="${sideKey}" data-slot-idx="${i}" title="${i + 1}번 슬롯: ${a.name} (클릭하여 교체 위치 지정)" aria-label="${isAi ? '상대' : '내 팀'} ${i + 1}번 슬롯 ${a.name}"><img src="${a.img}" alt="${a.name}" /><span class="slot-num">${i + 1}</span></button>`;
            }).join('')}
          </div>
        `;
        container.querySelectorAll('.team-mini-slot').forEach(slotBtn => {
          slotBtn.addEventListener('click', () => {
            audio.playClick();
            this.pickSlot = slotBtn.dataset.side;
            this.selectedTeamSlot = Number(slotBtn.dataset.slotIdx);
            document.querySelectorAll('.pick-tab').forEach(b => b.classList.toggle('active', b.dataset.slot === this.pickSlot));
            const targetId = (this.pickSlot === 'player' ? this.playerTeamIds : this.enemyTeamIds)[this.selectedTeamSlot];
            if (targetId) {
              this.previewAgentId = targetId;
              this._showPreview(targetId);
            }
            this._renderLobby();
            if (this._isMobilePortrait()) this._setMobileDrawer('roster');
          });
        });
      };
      renderCol('teamPreviewPlayer', '🔵 내 팀 (슬롯 클릭 후 선택)', this.playerTeamIds, 'player');
      renderCol('teamPreviewEnemy', '🔴 상대 AI 팀', this.enemyTeamIds, 'enemy');
      return;
    }

    const p = AGENT_MAP[this.playerAgentId];
    const e = AGENT_MAP[this.enemyAgentId];
    const isMulti = this.gameMode === 'multi';
    const isTourney = this.gameMode === 'tournament';

    document.getElementById('slotPlayer').innerHTML = `
      <img src="${p.img}" alt="${p.name}" />
      <div style="min-width:0;">
        <div class="ms-lbl" style="color:#67e8f9;">${isMulti ? '🔵 1P' : isTourney ? '🏆 도전자' : '내 에이전트'}</div>
        <div class="ms-name">${p.name}</div>
      </div>
    `;
    document.getElementById('slotEnemy').innerHTML = isTourney
      ? `
        <div style="width:32px;height:32px;display:flex;align-items:center;justify-content:center;font-size:20px;">🏆</div>
        <div style="min-width:0;">
          <div class="ms-lbl" style="color:#fde047;">5라운드 연승전</div>
          <div class="ms-name">랜덤 라이벌 × 5</div>
        </div>
      `
      : `
        <img src="${e.img}" alt="${e.name}" />
        <div style="min-width:0;">
          <div class="ms-lbl" style="color:#fda4af;">${isMulti ? '🔴 2P' : '상대 AI'}</div>
          <div class="ms-name">${e.name}</div>
        </div>
      `;
  }

  // ==================== TOURNAMENT SETUP ====================
  _startNewTournament() {
    const pool = AGENTS.filter(a => a.id !== this.playerAgentId).sort(() => Math.random() - 0.5);
    this.tourney = {
      active: true,
      round: 0,
      opponents: pool.slice(0, 5).map(a => a.id),
      totalTurns: 0,
      totalDamage: 0,
      carryHpRatio: 1.0,
      carryTkRatio: 0.55,
      maxHpBonusPct: 0,
      atkBonusPct: 0,
      nextShield: false,
      selectedReward: 'heal'
    };
    this.startBattle();
  }

  _getCurrentAiDifficulty() {
    if (this.gameMode === 'tournament') {
      const r = this.tourney.round;
      if (r <= 1) return 'easy';
      if (r <= 3) return 'normal';
      return 'hard';
    }
    return this.difficulty;
  }

  _isSessionAlive(sid) {
    return sid === this.battleSessionId && !!this.battleState;
  }

  async _sleepIfAlive(ms, sid) {
    await sleep(ms);
    return this._isSessionAlive(sid);
  }

  _clearCutin() {
    if (this.cutinTimer) {
      clearTimeout(this.cutinTimer);
      this.cutinTimer = null;
    }
    document.getElementById('ultCutin')?.classList.add('hidden');
  }

  _clearSynergyBanner() {
    if (this.synergyBannerTimer) {
      clearTimeout(this.synergyBannerTimer);
      this.synergyBannerTimer = null;
    }
    document.getElementById('synergyBanner')?.classList.add('hidden');
  }

  _showSynergyBanner(side, synergy, matchedIds = []) {
    this._clearSynergyBanner();
    const banner = document.getElementById('synergyBanner');
    const card = document.getElementById('synBannerCard');
    const sideEl = document.getElementById('synBannerSide');
    const titleEl = document.getElementById('synBannerTitle');
    const descEl = document.getElementById('synBannerDesc');
    const membersEl = document.getElementById('synBannerMembers');
    if (!banner || !card || !synergy) return;

    const isEnemy = side === 'enemy';
    card.className = `syn-banner-card ${isEnemy ? 'side-enemy' : 'side-player'}`;
    card.style.setProperty('--syn-col', synergy.color || '#00f0ff');
    if (sideEl) sideEl.textContent = isEnemy ? '🔴 ENEMY TEAM SYNERGY' : '🔵 PLAYER TEAM SYNERGY';
    if (titleEl) titleEl.textContent = `${synergy.icon} ${synergy.name}`;
    if (descEl) descEl.textContent = synergy.effectText || '';
    if (membersEl) {
      membersEl.innerHTML = (matchedIds || [])
        .map(id => AGENT_MAP[id])
        .filter(Boolean)
        .map(a => `<span class="syn-member-pill"><img src="${a.img}" alt="${a.name}" /><span>${a.name}</span></span>`)
        .join('');
    }

    banner.classList.remove('hidden');
    const sp = this.speedMult || 1;
    const durMs = Math.max(950, Math.round(1350 / sp));
    this.synergyBannerTimer = setTimeout(() => {
      banner.classList.add('hidden');
      this.synergyBannerTimer = null;
    }, durMs);
  }

  // ==================== BATTLE FLOW ====================
  async startBattle() {
    if (this.transitioning) return;
    this.transitioning = true;
    const sid = ++this.battleSessionId;
    this.busy = true;
    this.battleOutcomeRecorded = false;
    this.forcedSwitchPending = false;
    this.actingSide = null;
    this._setMobileDrawer('none');
    this._clearCutin();
    this._clearSynergyBanner();
    this._hideActionCallout();
    this._setLastActionSummary('');
    this.arena.vfx.clear();
    this.arena.setTimeScale(1.0);
    document.getElementById('fxOverlay').innerHTML = '';
    this.logs = [];
    document.getElementById('battleLog').innerHTML = '';
    document.getElementById('battleLog').classList.add('hidden');
    document.getElementById('btnLogToggle').classList.remove('active');
    document.getElementById('lobbyScreen').classList.add('hidden');
    document.getElementById('battleScreen').classList.remove('hidden');
    document.getElementById('resultModal').classList.add('hidden');
    document.getElementById('switchModal').classList.add('hidden');

    try {
      if (this.gameMode === 'team3v3') {
        this.battleState = createTeamBattleState(this.playerTeamIds, this.enemyTeamIds);
      } else if (this.gameMode === 'tournament') {
        const oppId = this.tourney.opponents[this.tourney.round];
        this.battleState = createBattleState(this.playerAgentId, oppId);
        // Carry over healed HP/TK + roguelike rewards from previous round
        if (this.tourney.round > 0) {
          const pf = this.battleState.fighters.player;
          if (this.tourney.maxHpBonusPct > 0) {
            pf.maxHp = Math.round(pf.maxHp * (1 + this.tourney.maxHpBonusPct / 100));
          }
          pf.hp = Math.min(pf.maxHp, Math.max(Math.round(pf.maxHp * 0.55), Math.round(pf.maxHp * this.tourney.carryHpRatio)));
          pf.tk = Math.min(pf.maxTk, Math.round(pf.maxTk * this.tourney.carryTkRatio));
          pf.tourneyAtkBonus = this.tourney.atkBonusPct || 0;
          pf.tourneyWeakShield = !!this.tourney.nextShield;
          if (this.tourney.nextShield) pf.approval = true;
        }
        // Round 5 Final Boss gets +12% Max HP!
        if (this.tourney.round === 4) {
          const ef = this.battleState.fighters.enemy;
          ef.maxHp = Math.round(ef.maxHp * 1.12);
          ef.hp = ef.maxHp;
        }
      } else {
        this.battleState = createBattleState(this.playerAgentId, this.enemyAgentId, {
          isAlternating2P: this.gameMode === 'multi'
        });
      }

      const pAgent = this.battleState.fighters.player.agent;
      const eAgent = this.battleState.fighters.enemy.agent;

      document.getElementById('btnSwitch').classList.toggle('hidden', this.gameMode !== 'team3v3');
      this._renderModeStatusBar();
      this._setCaption(`${pAgent.name} vs ${eAgent.name} — 프로토콜 아레나 접속!`);
      const loaded = await this.arena.loadBattleUnits(pAgent, eAgent);
      if (!loaded || !this._isSessionAlive(sid)) return;
      this.arena.setVfxSpeed(this.speedMult);
      this._renderHud();
      this._renderCommands();
      this._setDockLocked(true);

      audio.startBgm(this.gameMode === 'tournament' && this.tourney.round === 4);
      if (!(await this._sleepIfAlive(550 / this.speedMult, sid))) return;

      const openEvs = applyOpeningPassives(this.battleState);
      for (const ev of openEvs) {
        await this._playEvent(ev, sid);
        if (!this._isSessionAlive(sid)) return;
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
    } finally {
      if (sid === this.battleSessionId) {
        this.busy = false;
        this.transitioning = false;
      }
    }
  }

  _renderModeStatusBar() {
    const bar = document.getElementById('modeStatusBar');
    if (this.gameMode === 'multi') {
      bar.classList.remove('hidden');
      bar.innerHTML = `
        <span>🔵 1P <strong>${this.multiScore.p1}</strong> : <strong>${this.multiScore.p2}</strong> 🔴 2P</span>
        <button class="score-reset-btn" id="btnReset2PScore" title="전적 초기화">↺</button>
      `;
      document.getElementById('btnReset2PScore').addEventListener('click', () => {
        audio.playClick();
        this.multiScore = { p1: 0, p2: 0 };
        this._renderModeStatusBar();
      });
    } else if (this.gameMode === 'tournament') {
      bar.classList.remove('hidden');
      const r = this.tourney.round + 1;
      const buffs = [];
      if (this.tourney.maxHpBonusPct > 0) buffs.push(`💚HP+${this.tourney.maxHpBonusPct}%`);
      if (this.tourney.atkBonusPct > 0) buffs.push(`⚔️+${this.tourney.atkBonusPct}%`);
      if (this.tourney.nextShield) buffs.push('🛡️실드');
      const buffTxt = buffs.length ? ` · ${buffs.join(' ')}` : '';
      bar.innerHTML = `<span>🏆 ROUND ${r} / 5 ${r === 5 ? '· 👑 FINAL BOSS' : ''}${buffTxt}</span>`;
    } else if (this.gameMode === 'team3v3') {
      bar.classList.remove('hidden');
      const pSyns = this.battleState?.synergies?.player || [];
      const synPills = pSyns.map(s =>
        `<span class="mode-syn-pill" style="--syn-col:${s.color};border-color:${s.color}88;background:${s.color}22;color:${s.glow};" title="${s.effectText}">${s.icon} ${s.name}</span>`
      ).join('');
      bar.innerHTML = `<span>🔥 3 vs 3 팀 배틀 (상성 1.5x / 0.7x)</span>${synPills}`;
    } else {
      bar.classList.add('hidden');
    }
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
    const keyHint = this.activeSide === 'player' ? '[1~5]' : '[U·I·O·P·[ / 1~5]';
    this.arena.setCameraPreset(this.activeSide === 'player' ? 'IDLE_BATTLE' : 'IDLE_BATTLE_P2');
    this._renderHud();
    this._renderCommands();
    this._setCaption(`TURN ${String(this.battleState.turn).padStart(2, '0')} — ${pTag} (${f.agent.name}) 차례 ${keyHint}`);
    this.inputLockUntil = performance.now() + 240;
    this._setDockLocked(false);
  }

  returnToLobby() {
    this.battleSessionId += 1;
    this.busy = false;
    this.transitioning = false;
    this.battleState = null;
    audio.playClick();
    audio.playBgm('lobby', 0.7);
    this.arena.vfx.clear();
    this.arena.setTimeScale(1.0);
    this.tourney.active = false;
    this.forcedSwitchPending = false;
    this.actingSide = null;
    this._setMobileDrawer('none');
    this._clearCutin();
    this._clearSynergyBanner();
    this._hideActionCallout();
    this._setLastActionSummary('');
    document.getElementById('fxOverlay').innerHTML = '';
    document.getElementById('battleScreen').classList.add('hidden');
    document.getElementById('resultModal').classList.add('hidden');
    document.getElementById('switchModal').classList.add('hidden');
    document.getElementById('battleMenuModal')?.classList.add('hidden');
    document.getElementById('lobbyScreen').classList.remove('hidden');
    this._renderLobby();
    this._showPreview(this.previewAgentId);
  }

  // ==================== 3vs3 SWITCH MODAL ====================
  _openSwitchModal(forced = false) {
    const bench = getAliveBench(this.battleState, 'player');
    if (bench.length === 0) return;
    this.forcedSwitchPending = forced;

    const modal = document.getElementById('switchModal');
    const opp = this.battleState.fighters.enemy;
    document.getElementById('btnCloseSwitchModal').style.display = forced ? 'none' : 'inline-flex';
    document.getElementById('switchModalTitle').textContent = forced
      ? '💥 에이전트 기절! 다음 주자 선택'
      : '🔄 출전 에이전트 교체';
    document.getElementById('switchModalDesc').textContent = forced
      ? `상대 ${opp.agent.name} (${TYPES[opp.agent.type].icon} ${TYPES[opp.agent.type].name})에 맞설 다음 에이전트를 투입하세요.`
      : '벤치 에이전트로 즉시 교체합니다. (우선도 +3 선제 교체)';

    const listEl = document.getElementById('switchList');
    listEl.innerHTML = bench.map(({ fighter, idx }) => {
      const t = TYPES[fighter.agent.type];
      const offMult = getTypeMultiplier(fighter.agent.type, opp.agent.type, true);
      const defMult = getTypeMultiplier(opp.agent.type, fighter.agent.type, true);
      const tag = offMult > 1
        ? '<span class="eff-badge eff-super">상성 유리 1.5x</span>'
        : defMult > 1
          ? '<span class="eff-badge eff-weak" style="color:#fb7185;">상성 불리 0.7x</span>'
          : '<span class="eff-badge eff-stab">보통 1.0x</span>';
      return `
        <button class="switch-option" data-sidx="${idx}">
          <img src="${fighter.agent.img}" alt="${fighter.agent.name}" />
          <div class="switch-opt-info">
            <div class="switch-opt-name">${fighter.agent.name} <span style="color:${t.color};font-size:12px;">${t.icon} ${t.name}</span> ${tag}</div>
            <div class="switch-opt-meta">HP ${fighter.hp} / ${fighter.maxHp} · TK ${fighter.tk} / ${fighter.maxTk}</div>
          </div>
        </button>
      `;
    }).join('');

    listEl.querySelectorAll('.switch-option').forEach(btn => {
      btn.addEventListener('click', async () => {
        const sidx = Number(btn.dataset.sidx);
        modal.classList.add('hidden');
        if (this.forcedSwitchPending) {
          this.forcedSwitchPending = false;
          await this._executeForcedPlayerSwitch(sidx);
        } else {
          this._handleActiveAction({
            id: '__switch__',
            name: '에이전트 교체',
            kind: 'switch',
            switchIdx: sidx,
            priority: 3,
            cost: 0
          });
        }
      });
    });

    modal.classList.remove('hidden');
  }

  async _executeForcedPlayerSwitch(newIdx) {
    if (!this.battleState) return;
    const sid = this.battleSessionId;
    this.busy = true;
    try {
      const evs = switchFighter(this.battleState, 'player', newIdx);
      for (const ev of evs) {
        await this._playEvent(ev, sid);
        if (!this._isSessionAlive(sid)) return;
      }
      this.arena.setCameraPreset('IDLE_BATTLE');
      this._syncStatusVisuals();
      this._renderHud();
      const pRatio = this.battleState.fighters.player.hp / this.battleState.fighters.player.maxHp;
      const eRatio = this.battleState.fighters.enemy.hp / this.battleState.fighters.enemy.maxHp;
      audio.setBgmPinch(pRatio <= 0.30 || eRatio <= 0.30);
      this._renderCommands();
      this._setCaption(`TURN ${String(this.battleState.turn).padStart(2, '0')} — 행동을 선택하세요!`);
      this._setDockLocked(false);
    } finally {
      if (sid === this.battleSessionId) this.busy = false;
    }
  }

  async _handleActiveAction(action) {
    if (this.busy || !this.battleState || this.battleState.winner) return;
    if (performance.now() < this.inputLockUntil) return;
    if (this.gameMode === 'multi') return this._handleMultiAction(action);
    return this._handleSingleAction(action);
  }

  async _handleMultiAction(action) {
    if (this.busy || !this.battleState || this.battleState.winner) return;
    const sid = this.battleSessionId;
    const side = this.activeSide;
    const check = canUseAction(this.battleState.fighters[side], action);
    if (!check.ok) {
      audio.playError();
      this._setCaption(check.reason);
      return;
    }

    if (action.kind === 'guard') audio.playClick();
    else audio.playSkillLock(false);

    this.busy = true;
    this._setDockLocked(true);

    try {
      const actedFirst = this.roundStepIndex === 0;
      this.roundStepIndex += 1;

      const actorF = this.battleState.fighters[side];
      const oppF = this.battleState.fighters[side === 'player' ? 'enemy' : 'player'];
      const mySpd = getStat(actorF, 'spd');
      const opSpd = getStat(oppF, 'spd');
      const orderReason = actedFirst
        ? (this.battleState.turn === 1 && actorF.agent.passive.id === 'morning_brief' ? '☀️ 모닝 브리핑 선공' : mySpd > opSpd ? `⚡ SPD 우위 (${mySpd} > ${opSpd})` : `🎲 동속 선공 (SPD ${mySpd})`)
        : '후공 반격';
      this._showActionCallout(side, `${actedFirst ? '1ST' : '2ND'} · ${orderReason}`, actorF.agent, action);

      const evs = executeSingleAction(this.battleState, side, action, actedFirst);
      for (const ev of evs) {
        await this._playEvent(ev, sid);
        if (!this._isSessionAlive(sid)) return;
      }

      const summaryPart = this._formatActionSummaryChip(side, actorF.agent.name, action, evs);
      this._setLastActionSummary(`직전 행동: ${summaryPart}`);

      if (!(await this._sleepIfAlive(Math.max(320, 440 / this.speedMult), sid))) return;
      this._hideActionCallout();

      if (!this.battleState.winner && this.roundQueue.length === 0) {
        // In 2P alternating mode, only the 2nd mover's guard carries into the next turn's 1st attack!
        const endEvs = resolveTurnEnd(this.battleState, { preserveGuards: true, preserveGuardSide: side });
        for (const ev of endEvs) {
          await this._playEvent(ev, sid);
          if (!this._isSessionAlive(sid)) return;
        }
      }

      this._syncStatusVisuals();
      this._renderHud();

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
    } finally {
      if (sid === this.battleSessionId) this.busy = false;
    }
  }

  async _handleSingleAction(playerAction) {
    if (this.busy || !this.battleState || this.battleState.winner) return;
    const sid = this.battleSessionId;
    const check = canUseAction(this.battleState.fighters.player, playerAction);
    if (!check.ok) {
      audio.playError();
      this._setCaption(check.reason);
      return;
    }

    if (playerAction.kind === 'guard' || playerAction.kind === 'switch') audio.playClick();
    else audio.playSkillLock(false);

    this.busy = true;
    this._setDockLocked(true);

    try {
      const aiDiff = this._getCurrentAiDifficulty();
      const enemyAction = chooseAiAction(this.battleState, 'enemy', aiDiff);
      const { order, reasonFirst, reasonSecond } = resolveActionOrderDetailed(this.battleState, playerAction, enemyAction);

      let playerNeedsForcedSwitch = false;
      let enemyFaintedThisTurn = false;
      const turnSummaryParts = [];

      for (let i = 0; i < order.length; i++) {
        const side = order[i];
        if (this.battleState.fighters[side].hp <= 0) continue;
        const act = side === 'player' ? playerAction : enemyAction;
        const actorAgent = this.battleState.fighters[side].agent;
        const orderTag = i === 0 ? `1ST · ${reasonFirst}` : `2ND · ${reasonSecond}`;

        this._showActionCallout(side, orderTag, actorAgent, act);

        const evs = executeSingleAction(this.battleState, side, act, i === 0);
        for (const ev of evs) {
          await this._playEvent(ev, sid);
          if (!this._isSessionAlive(sid)) return;
          if (ev.type === 'FAINT') {
            if (ev.side === 'enemy') {
              enemyFaintedThisTurn = true;
              const nextIdx = chooseAiSwitchTarget(this.battleState, 'enemy');
              if (nextIdx >= 0) {
                const swEvs = switchFighter(this.battleState, 'enemy', nextIdx);
                for (const se of swEvs) {
                  await this._playEvent(se, sid);
                  if (!this._isSessionAlive(sid)) return;
                }
              }
            } else {
              playerNeedsForcedSwitch = true;
            }
          }
        }

        turnSummaryParts.push(this._formatActionSummaryChip(side, actorAgent.name, act, evs));

        // Cancel Action 2 only if winner decided, player awaits forced switch, or the 2nd queued fighter fainted!
        const nextSide = order[1];
        const nextQueuedFighterFainted =
          (nextSide === 'player' && playerNeedsForcedSwitch) ||
          (nextSide === 'enemy' && enemyFaintedThisTurn) ||
          (nextSide && this.battleState.fighters[nextSide].hp <= 0);
        if (this.battleState.winner || playerNeedsForcedSwitch || (i === 0 && nextQueuedFighterFainted)) {
          if (!(await this._sleepIfAlive(Math.max(260, 360 / this.speedMult), sid))) return;
          this._hideActionCallout();
          break;
        }

        // Rhythmic breathing beat between Action 1 (1ST) and Action 2 (2ND) so both actions read distinctly!
        if (i === 0) {
          if (!(await this._sleepIfAlive(Math.max(420, 560 / this.speedMult), sid))) return;
          this._hideActionCallout();
          if (!(await this._sleepIfAlive(140, sid))) return;
        } else {
          if (!(await this._sleepIfAlive(Math.max(360, 480 / this.speedMult), sid))) return;
          this._hideActionCallout();
        }
      }

      if (turnSummaryParts.length > 0) {
        this._setLastActionSummary(`직전 턴: ${turnSummaryParts.join('  ▶  ')}`);
      }

      if (!this.battleState.winner) {
        const endEvs = resolveTurnEnd(this.battleState);
        for (const ev of endEvs) {
          await this._playEvent(ev, sid);
          if (!this._isSessionAlive(sid)) return;
          if (ev.type === 'FAINT') {
            if (ev.side === 'enemy') {
              const nextIdx = chooseAiSwitchTarget(this.battleState, 'enemy');
              if (nextIdx >= 0) {
                const swEvs = switchFighter(this.battleState, 'enemy', nextIdx);
                for (const se of swEvs) {
                  await this._playEvent(se, sid);
                  if (!this._isSessionAlive(sid)) return;
                }
              }
            } else {
              playerNeedsForcedSwitch = true;
            }
          }
        }
      }

      // Safety guard for dual KO or dead active enemy bench
      if (!this.battleState.winner && this.battleState.fighters.enemy.hp <= 0) {
        const nextIdx = chooseAiSwitchTarget(this.battleState, 'enemy');
        if (nextIdx >= 0) {
          const swEvs = switchFighter(this.battleState, 'enemy', nextIdx);
          for (const se of swEvs) {
            await this._playEvent(se, sid);
            if (!this._isSessionAlive(sid)) return;
          }
        }
      }
      if (!this.battleState.winner && this.battleState.fighters.player.hp <= 0 && getAliveBench(this.battleState, 'player').length > 0) {
        playerNeedsForcedSwitch = true;
      }

      this.arena.setCameraPreset('IDLE_BATTLE');
      this._syncStatusVisuals();
      this._renderHud();

      const pRatio = this.battleState.fighters.player.hp / this.battleState.fighters.player.maxHp;
      const eRatio = this.battleState.fighters.enemy.hp / this.battleState.fighters.enemy.maxHp;
      audio.setBgmPinch(pRatio <= 0.30 || eRatio <= 0.30);

      if (this.battleState.winner) {
        await this._showResult();
      } else if (playerNeedsForcedSwitch) {
        this._openSwitchModal(true);
      } else {
        this._renderCommands();
        this._setCaption(`TURN ${String(this.battleState.turn).padStart(2, '0')} — 행동을 선택하세요!`);
        this._setDockLocked(false);
      }
    } finally {
      if (sid === this.battleSessionId) this.busy = false;
    }
  }

  async _playEvent(ev, sid = this.battleSessionId) {
    if (!this._isSessionAlive(sid)) return;
    const sp = this.speedMult;
    if (ev.message) {
      this._setCaption(ev.message);
      this._addLog(ev.message);
    }

    if (ev.type === 'SYNERGY_TRIGGER') {
      audio.playSynergy();
      this.arena.playTeamSynergyVfx(ev.side, ev.synergy.hex, ev.synergy.glowHex);
      this._showSynergyBanner(ev.side, ev.synergy, ev.matchedIds);
      this._renderHud();
      await this._sleepIfAlive(Math.max(650, Math.round(850 / sp)), sid);
      return;
    }

    if (ev.type === 'SWITCH') {
      audio.playBuff();
      this._appendActionCalloutResult(`🔄 ${ev.agent.name} 출전!`);
      await this.arena.swapBattleUnit(ev.side, ev.agent);
      if (!this._isSessionAlive(sid)) return;
      this._syncStatusVisuals();
      this._renderHud();
      await this._sleepIfAlive(Math.max(460, 560 / sp), sid);
      return;
    }

    if (ev.type === 'CAST') {
      const isUlt = ev.skill.intensity === 'ultimate';
      const u = this.arena.units[ev.side];
      const agent = this.battleState.fighters[ev.side].agent;
      // Keep Action Callout synced if BLOCKED / TK-drain fallback or show_it_how copy replaced the skill!
      const acSkillEl = document.getElementById('acSkill');
      if (acSkillEl && ev.skill?.name) {
        const stIcon = TYPES[ev.skill.type]?.icon || TYPES[agent.type]?.icon || '⚡';
        acSkillEl.textContent = `${stIcon} 【${ev.skill.name}】`;
      }
      audio.playCast(isUlt, ev.skill.vfx);
      if (ev.skill.id === 'voice_call_bomb' || ev.skill.id === 'call_for_me') {
        audio.playPhoneRing();
      }
      if (isUlt) {
        this.arena.setCameraPreset('ULT_SWEEP', ev.side);
        this._showUltimateCutin(agent, ev.skill.name);
        const q = AGENT_FLAVOR[agent.id]?.quote;
        if (q) this._spawnQuoteBubble(ev.side, q);
        u?.playMotion('cast', 0.72 / sp);
        if (!(await this._sleepIfAlive(Math.max(720, 920 / sp), sid))) return;
      } else {
        this.arena.setCameraPreset('CAST_ZOOM', ev.side);
        u?.playMotion(ev.skill.kind === 'support' ? 'cast' : 'attack', 0.52 / sp);
        if (!(await this._sleepIfAlive(Math.max(460, 620 / sp), sid))) return;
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
      this._appendActionCalloutResult(`🛡️ 피해 -40% · +${ev.tkDelta || 25} TK 충전`);
      this._renderHud();
      await this._sleepIfAlive(Math.max(480, 600 / sp), sid);
      return;
    }

    if (ev.type === 'SUPPORT_RESOLVE') {
      audio.playBuff();
      const start = this.arena.getSocketWorldPos(ev.side, 'center');
      const target = this.arena.getSocketWorldPos(ev.target, 'center');
      this.arena.vfx.playSkillVfx(ev.vfx, ev.vfxType, start, target, sp);
      if (ev.message) this._appendActionCalloutResult(ev.message.replace(/^✨\s*/, ''));
      this._syncStatusVisuals();
      this._renderHud();
      await this._sleepIfAlive(Math.max(480, 600 / sp), sid);
      return;
    }

    if (ev.type === 'DAMAGE') {
      const isUlt = ev.intensity === 'ultimate';
      const start = this.arena.getSocketWorldPos(ev.attacker, 'front');
      const end = this.arena.getSocketWorldPos(ev.side, 'center');
      this.arena.setCameraPreset('IMPACT_CAM', ev.side);

      const vfxDur = this.arena.vfx.playSkillVfx(ev.vfx, ev.vfxType, start, end, sp);
      if (isUlt && ev.vfx !== 'ULT_CINEMATIC') {
        this.arena.vfx.playSkillVfx('ULT_CINEMATIC', ev.vfxType, start, end, sp);
      }
      if (!(await this._sleepIfAlive(Math.max(200, Math.min(340, vfxDur * 520) / sp), sid))) return;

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
      this._appendActionCalloutResult(`💥 -${ev.totalDamage} 피해${sub ? ` (${sub})` : ''}`);
      this._syncStatusVisuals();
      this._renderHud();
      await this._sleepIfAlive(Math.max(480, 640 / sp), sid);
      return;
    }

    if (ev.type === 'PASSIVE_TRIGGER' || ev.type === 'PASSIVE_DAMAGE' || ev.type === 'DELAYED_DAMAGE') {
      if (ev.damage) {
        const start = ev.attacker ? this.arena.getSocketWorldPos(ev.attacker, 'front') : this.arena.getSocketWorldPos(ev.side, 'top');
        const end = this.arena.getSocketWorldPos(ev.side, 'center');
        this.arena.vfx.playSkillVfx(ev.vfx || 'PROJECTILE', ev.vfxType || 'CLOUD', start, end, sp);
        if (!(await this._sleepIfAlive(Math.max(200, 260 / sp), sid))) return;
        this.arena.units[ev.side]?.playMotion('hit', 0.3 / sp);
        this.arena.units[ev.side]?.triggerHitFlash(0.1);
        audio.playHit(1.0, false, false);
        this._spawnPopup(ev.side, `-${ev.damage}`, 'normal', ev.name || '추가타');
        this._appendActionCalloutResult(`⚡ ${ev.name || '추가타'} -${ev.damage}`);
      } else if (ev.tkDelta) {
        audio.playBuff();
        this._spawnPopup(ev.side, `+${ev.tkDelta} TK`, 'tk', ev.name);
        this._appendActionCalloutResult(`⚡ ${ev.name} +${ev.tkDelta} TK`);
      }
      this._syncStatusVisuals();
      this._renderHud();
      await this._sleepIfAlive(Math.max(440, 520 / sp), sid);
      return;
    }

    if (ev.type === 'HEAL') {
      audio.playBuff();
      this._spawnPopup(ev.side, `+${ev.amount} HP`, 'heal', '회복');
      this._appendActionCalloutResult(`💚 +${ev.amount} HP 회복`);
      this._renderHud();
      await this._sleepIfAlive(Math.max(380, 420 / sp), sid);
      return;
    }

    if (ev.type === 'TK_GAIN') {
      this._spawnPopup(ev.side, `+${ev.amount} TK`, 'tk');
      this._appendActionCalloutResult(`+${ev.amount} TK`);
      this._renderHud();
      return;
    }

    if (ev.type === 'TK_DRAIN') {
      audio.playDebuff();
      this._spawnPopup(ev.side, `-${ev.amount} TK`, 'weak', '토큰 소멸');
      this._appendActionCalloutResult(`-${ev.amount} TK 소멸`);
      this._renderHud();
      await this._sleepIfAlive(Math.max(360, 400 / sp), sid);
      return;
    }

    if (ev.type === 'STATUS_APPLIED') {
      audio.playDebuff();
      const st = STATUSES[ev.statusId];
      this._spawnPopup(ev.side, `${st.icon} ${st.name}`, 'weak');
      this._appendActionCalloutResult(`${st.icon} ${st.name} 부여`);
      this._syncStatusVisuals();
      this._renderHud();
      await this._sleepIfAlive(Math.max(420, 480 / sp), sid);
      return;
    }

    if (ev.type === 'DOT_DAMAGE' || ev.type === 'RECOIL' || ev.type === 'MISS_SELF_HIT') {
      audio.playHit(0.7, false, false);
      this.arena.units[ev.side]?.playMotion('hit', 0.3 / sp);
      this.arena.units[ev.side]?.triggerHitFlash(0.09);
      this._spawnPopup(ev.side, `-${ev.damage}`, 'weak');
      this._renderHud();
      await this._sleepIfAlive(Math.max(380, 440 / sp), sid);
      return;
    }

    if (ev.type === 'MISS' || ev.type === 'STALLED' || ev.type === 'SHIELD_BREAK' || ev.type === 'INFO') {
      if (ev.type === 'SHIELD_BREAK') audio.playShield();
      if (ev.type === 'MISS') {
        this._spawnPopup(ev.side, 'MISS!', 'tk');
        this._appendActionCalloutResult('💨 빗나감 (MISS)');
      } else if (ev.type === 'SHIELD_BREAK') {
        this._appendActionCalloutResult('🛡️ 방어막 차단!');
      } else if (ev.type === 'STALLED') {
        this._appendActionCalloutResult('⚡ 행동 지연!');
      }
      this._syncStatusVisuals();
      this._renderHud();
      await this._sleepIfAlive(Math.max(380, 440 / sp), sid);
      return;
    }

    if (ev.type === 'FAINT' || ev.type === 'KO') {
      audio.playKo();
      this.arena.setTimeScale(0.30);
      this.arena.triggerShake(0.36, 0.45);
      const koUnit = this.arena.units[ev.side];
      koUnit?.playMotion('ko', 0.95);
      const pos = this.arena.getSocketWorldPos(ev.side, 'center');
      const col = TYPES[this.battleState.fighters[ev.side].agent.type].hex;
      this.arena.vfx.spawnKoShatter(pos, col);
      const alive1 = await this._sleepIfAlive(680, sid);
      this.arena.setTimeScale(1.0);
      if (!alive1) return;
      await this._sleepIfAlive(460, sid);
    }
  }

  _showUltimateCutin(agent, skillName) {
    this._clearCutin();
    const el = document.getElementById('ultCutin');
    document.getElementById('cutinPortrait').src = agent.img;
    document.getElementById('cutinAgent').textContent = `${agent.name} (${agent.en}) — ULTIMATE`;
    document.getElementById('cutinSkill').textContent = skillName;
    el.classList.remove('hidden');
    const stripe = el.querySelector('.cutin-stripe');
    const durMs = Math.max(680, Math.round(900 / this.speedMult));
    stripe.style.animation = 'none';
    stripe.offsetHeight;
    stripe.style.animation = `cutinSlide ${durMs}ms cubic-bezier(0.22, 1, 0.36, 1) forwards`;
    this.cutinTimer = setTimeout(() => {
      el.classList.add('hidden');
      this.cutinTimer = null;
    }, durMs + 20);
  }

  _spawnQuoteBubble(side, quote) {
    if (!this.battleState) return;
    const overlay = document.getElementById('fxOverlay');
    const pt = this.arena.projectToScreen(side, 'top');
    const div = document.createElement('div');
    div.className = 'quote-bubble';
    const minTop = window.innerWidth <= 860 ? 340 : 250;
    div.style.left = `${Math.max(150, Math.min(window.innerWidth - 150, pt.x))}px`;
    div.style.top = `${Math.max(minTop, pt.y - 14)}px`;
    div.textContent = `“${quote}”`;
    overlay.appendChild(div);
    setTimeout(() => div.remove(), 1700);
  }

  _spawnPopup(side, text, cls = 'normal', subText = '') {
    if (!this.battleState) return;
    const overlay = document.getElementById('fxOverlay');
    const pt = this.arena.projectToScreen(side, 'top');
    const div = document.createElement('div');
    div.className = `dmg-popup ${cls}`;
    const clampedX = Math.max(70, Math.min(window.innerWidth - 70, pt.x + (Math.random() - 0.5) * 24));
    const clampedY = Math.max(110, Math.min(window.innerHeight - 190, pt.y));
    div.style.left = `${clampedX}px`;
    div.style.top = `${clampedY}px`;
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

  _showActionCallout(side, orderText, agent, action) {
    this.actingSide = side;
    this.calloutResults = [];
    const el = document.getElementById('actionCallout');
    const isEnemy = side === 'enemy';
    const sideTag = this.gameMode === 'multi'
      ? (isEnemy ? '🔴 2P' : '🔵 1P')
      : (isEnemy ? '🔴 상대' : '🔵 내 팀');
    const stIcon = action.kind === 'guard'
      ? '🛡️'
      : action.kind === 'switch'
        ? '🔄'
        : (TYPES[action.type]?.icon || TYPES[agent.type]?.icon || '⚡');

    el.className = `action-callout ${isEnemy ? 'side-enemy' : 'side-player'}`;
    document.getElementById('acOrder').textContent = orderText;
    document.getElementById('acActor').textContent = `${sideTag} ${agent.name}`;
    document.getElementById('acSkill').textContent = `${stIcon} 【${action.name}】`;
    document.getElementById('acResult').textContent = action.kind === 'switch'
      ? '벤치 에이전트 투입 중...'
      : action.kind === 'guard'
        ? '방어 태세 전개 중...'
        : '스킬 시전 중...';

    document.getElementById('captionBar')?.classList.add('hidden');
    document.getElementById('lastActionStrip')?.classList.add('hidden');
    el.classList.remove('hidden');
    this._renderHud();
  }

  _appendActionCalloutResult(part) {
    if (!part) return;
    if (!this.calloutResults.includes(part)) this.calloutResults.push(part);
    const el = document.getElementById('acResult');
    if (el) el.textContent = this.calloutResults.slice(0, 3).join(' · ');
  }

  _hideActionCallout() {
    this.actingSide = null;
    const el = document.getElementById('actionCallout');
    if (el) el.classList.add('hidden');
    document.getElementById('captionBar')?.classList.remove('hidden');
    const strip = document.getElementById('lastActionStrip');
    if (strip && strip.innerHTML.trim()) strip.classList.remove('hidden');
    document.getElementById('playerHud')?.classList.remove('acting-now');
    document.getElementById('enemyHud')?.classList.remove('acting-now');
  }

  _setLastActionSummary(html) {
    const el = document.getElementById('lastActionStrip');
    if (!el) return;
    if (!html) {
      el.classList.add('hidden');
      el.innerHTML = '';
    } else {
      el.innerHTML = html;
      el.classList.remove('hidden');
    }
  }

  _formatActionSummaryChip(side, agentName, act, evs) {
    const dot = side === 'enemy' ? '🔴' : '🔵';
    const dmgEv = evs.find(e => e.type === 'DAMAGE');
    const swEv = evs.find(e => e.type === 'SWITCH');
    const missEv = evs.find(e => e.type === 'MISS');
    const brkEv = evs.find(e => e.type === 'SHIELD_BREAK');
    const healEv = evs.find(e => e.type === 'HEAL');
    let outcome = '';
    if (swEv) outcome = `→ ${swEv.agent.name}`;
    else if (dmgEv) outcome = `(-${dmgEv.totalDamage}${dmgEv.typeMult > 1 ? ' 굉장!' : dmgEv.typeMult < 1 ? ' 별로' : ''})`;
    else if (brkEv) outcome = '(방어막 차단)';
    else if (missEv) outcome = '(빗나감)';
    else if (act.kind === 'guard') outcome = '(방어 +25TK)';
    else if (healEv) outcome = `(+${healEv.amount}HP)`;
    else outcome = '(보조)';
    return `${dot} <strong>${agentName}</strong> 【${act.name}】 ${outcome}`;
  }

  _renderHud() {
    if (!this.battleState) return;
    const isMulti = this.gameMode === 'multi';
    document.getElementById('turnBadge').textContent = `TURN ${String(this.battleState.turn).padStart(2, '0')}`;
    const p = this.battleState.fighters.player;
    const e = this.battleState.fighters.enemy;
    const pMorning = this.battleState.turn === 1 && p.agent.passive.id === 'morning_brief';
    const eMorning = this.battleState.turn === 1 && e.agent.passive.id === 'morning_brief';
    const pSpd = getStat(p, 'spd');
    const eSpd = getStat(e, 'spd');
    const pFaster = pMorning ? !eMorning : eMorning ? false : pSpd > eSpd;
    const eFaster = eMorning ? !pMorning : pMorning ? false : eSpd > pSpd;

    this._renderFighterHud('playerHud', p, isMulti ? '🔵 1P' : '내 에이전트', isMulti && this.activeSide === 'player' && !this.battleState.winner, pFaster);
    this._renderFighterHud('enemyHud', e, isMulti ? '🔴 2P' : (this.gameMode === 'tournament' && this.tourney.round === 4 ? '👑 FINAL BOSS' : '상대 AI'), isMulti && this.activeSide === 'enemy' && !this.battleState.winner, eFaster);
  }

  _renderFighterHud(elId, f, sideLabel, isActiveTurn = false, isFaster = false) {
    const t = TYPES[f.agent.type];
    const hpPct = Math.max(0, Math.min(100, (f.hp / f.maxHp) * 100));
    const tkPct = Math.max(0, Math.min(100, (f.tk / f.maxTk) * 100));
    const hpColor = hpPct > 50 ? 'var(--hp-green)' : hpPct > 25 ? 'var(--hp-yellow)' : 'var(--hp-red)';
    const curSpd = getStat(f, 'spd');
    const spdStateCls = curSpd > f.baseSpd ? 'buffed' : curSpd < f.baseSpd ? 'debuffed' : '';
    const spdArrow = curSpd > f.baseSpd ? ' ↑' : curSpd < f.baseSpd ? ' ↓' : '';
    const spdBadge = `<span class="hud-spd ${isFaster ? 'faster' : ''} ${spdStateCls}" title="현재 스피드 (높을수록 선공)">${isFaster ? '⚡선공 ' : ''}SPD ${curSpd}${spdArrow}</span>`;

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

    let ballsHtml = '';
    if (this.battleState.isTeam3v3) {
      const team = this.battleState.teams[f.side];
      ballsHtml = `<div class="team-balls">${team.map(m => `<span class="tball ${f.side === 'enemy' ? 'ai' : ''} ${m.hp <= 0 ? 'fainted' : ''}" title="${m.agent.name} (${m.hp}/${m.maxHp})"></span>`).join('')}</div>`;
    }

    const el = document.getElementById(elId);
    el.classList.toggle('active-turn', isActiveTurn);
    el.classList.toggle('acting-now', this.actingSide === f.side);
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
            ${spdBadge}
            ${turnTag}
            ${ballsHtml}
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

    const isP2Turn = isMulti && side === 'enemy';
    const keyCaps = isP2Turn ? ['U', 'I', 'O', 'P'] : ['1', '2', '3', '4'];
    const guardCap = isP2Turn ? '[' : '5';

    // Reset tooltip cleanly on every turn/battle switch so stale disabled messages never linger!
    tooltip.textContent = isP2Turn
      ? '🔴 2P 차례: 스킬에 마우스를 올리거나 키보드 U·I·O·P·[ 로 즉시 사용할 수 있습니다.'
      : '스킬에 마우스를 올리거나 키보드 1~5로 즉시 사용할 수 있습니다.';

    grid.innerHTML = p.agent.skills.map((s, idx) => {
      const check = canUseAction(p, s);
      const cost = getEffectiveSkillCost(p, s);
      const effectiveCopySkill = s.kind === 'copy' ? e.lastAttackSkill : null;
      const effType = effectiveCopySkill ? effectiveCopySkill.type : s.type;
      const st = TYPES[effType] || TYPES[p.agent.type];
      const mult = (s.kind === 'attack' || s.kind === 'copy') ? getTypeMultiplier(effType, e.agent.type, this.battleState.isTeam3v3) : 1.0;
      const isStab = (s.kind === 'attack' || s.kind === 'copy') && effType === p.agent.type;
      const effHtml = mult > 1
        ? `<span class="eff-badge eff-super">${mult}x 굉장!</span>`
        : mult < 1
          ? `<span class="eff-badge eff-weak">${mult}x 별로</span>`
          : isStab
            ? `<span class="eff-badge eff-stab">자속 1.15x</span>`
            : '';
      const prioTag = (s.priority || 0) >= 1
        ? `<span class="eff-badge eff-prio">${isMulti ? '🎯 치명+15%' : `⚡ 선제 +${s.priority}`}</span>`
        : '';
      const powText = s.kind === 'support'
        ? '보조/버프'
        : s.kind === 'copy'
          ? (effectiveCopySkill ? `복제: ${effectiveCopySkill.name.replace(/^\[복제\]\s*/, '')}` : '복제 · 위력 65')
          : `위력 ${s.power}${s.hits ? '×' + s.hits : ''}`;
      const ultReady = check.ok && s.intensity === 'ultimate' ? ' ult-ready' : '';
      return `
        <button class="skill-btn${ultReady}" data-idx="${idx}" data-color="${st.color}" style="border-left-color:${st.color};" ${check.ok ? '' : 'disabled'}>
          <div class="sb-top">
            <span class="sb-name">${st.icon} ${s.name} <kbd class="kbd-hint">${keyCaps[idx]}</kbd></span>
            <span class="sb-cost ${cost === 0 ? 'free' : ''}">${cost === 0 ? '0 TK' : cost + ' TK'}</span>
          </div>
          <div class="sb-meta">
            <span>${powText}</span>
            ${effHtml}
            ${prioTag}
            ${!check.ok ? `<span style="color:#fca5a5;font-weight:700;">${check.reason}</span>` : ''}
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
    const guardTitle = guardBtn.querySelector('.guard-title');
    const guardSub = guardBtn.querySelector('.guard-sub');
    if (guardTitle) guardTitle.innerHTML = `🛡️ 방어 &amp; 충전 <kbd class="kbd-hint">${guardCap}</kbd>`;
    if (guardSub) guardSub.textContent = isMulti ? '다음 피격 -40% · +25 TK' : '선제 +2 · 피해 -40% · +25 TK';
    guardBtn.onmouseenter = () => {
      tooltip.textContent = guardCheck.ok ? GUARD_ACTION.desc : `사용 불가: ${guardCheck.reason}`;
    };

    if (this.gameMode === 'team3v3') {
      const swBtn = document.getElementById('btnSwitch');
      const benchCount = getAliveBench(this.battleState, 'player').length;
      swBtn.disabled = benchCount === 0;
      swBtn.querySelector('.guard-sub').textContent = `벤치 ${benchCount}체 대기`;
    }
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
    el.innerHTML = this.logs.slice(0, 45).map(l => `<div class="log-entry">${l}</div>`).join('');
  }

  async _showResult() {
    this._hideActionCallout();
    const m = this.gameMode;
    const p1Won = this.battleState.winner === 'player';
    const p = this.battleState.fighters.player;
    const e = this.battleState.fighters.enemy;

    if (m === 'multi') {
      if (p1Won) this.multiScore.p1 += 1;
      else this.multiScore.p2 += 1;
      this._renderModeStatusBar();
    }

    audio.playVictory(m === 'multi' ? true : p1Won);
    this.arena.setCameraPreset('VICTORY', this.battleState.winner);

    const banner = document.getElementById('resultBanner');
    const nextBtn = document.getElementById('btnNextRound');
    const rematchBtn = document.getElementById('btnRematch');
    const rewardBox = document.getElementById('tourneyRewardBox');
    nextBtn.style.display = 'none';
    rematchBtn.style.display = 'block';
    rewardBox.classList.add('hidden');

    let modeLabel = '싱글 1vs1';
    let headline = p1Won ? '🏆 VICTORY' : '💥 DEFEAT';
    let subline = '';
    let statsForCard = [];
    let isTourneyChampion = false;

    if (m === 'tournament') {
      modeLabel = `5연승 토너먼트 (R${this.tourney.round + 1}/5)`;
      this.tourney.totalTurns += this.battleState.turn;
      this.tourney.totalDamage += p.telemetry.totalDamageDealt;

      if (p1Won && this.tourney.round < 4) {
        this.tourney.carryHpRatio = Math.min(1.0, (p.hp / p.maxHp) + 0.55);
        this.tourney.carryTkRatio = Math.min(1.0, (p.tk / p.maxTk) + 0.65);
        this.tourney.selectedReward = 'heal';
        document.querySelectorAll('#tourneyRewardGrid .tr-btn').forEach(b => b.classList.toggle('active', b.dataset.reward === 'heal'));
        rewardBox.classList.remove('hidden');
        headline = `🏆 ROUND ${this.tourney.round + 1} CLEAR!`;
        banner.className = 'result-banner win';
        subline = `${josa(p.agent.name, '이/가')} ${josa(e.agent.name, '을/를')} 격파! 기본 회복(+55% HP)에 더해 라운드 보상을 선택하세요.`;
        nextBtn.style.display = 'block';
        nextBtn.textContent = `▶ ROUND ${this.tourney.round + 2} / 5 도전`;
        rematchBtn.style.display = 'none';
      } else if (p1Won && this.tourney.round === 4) {
        isTourneyChampion = true;
        const best = JSON.parse(localStorage.getItem('aa_tourney_best') || '{"clears":0,"bestTurns":999}');
        best.clears += 1;
        best.bestTurns = Math.min(best.bestTurns || 999, this.tourney.totalTurns);
        localStorage.setItem('aa_tourney_best', JSON.stringify(best));
        headline = '👑 AI 패권 챔피언!';
        banner.className = 'result-banner win';
        subline = `${josa(p.agent.name, '이/가')} 5명의 AI 라이벌을 모두 꺾고 아레나 최강자에 등극했습니다!`;
        rematchBtn.textContent = '🏆 토너먼트 재도전';
      } else {
        headline = `💥 ROUND ${this.tourney.round + 1} 탈락`;
        banner.className = 'result-banner lose';
        subline = `${e.agent.name}에게 패배했습니다. (누적 ${this.tourney.round}승 · 총 ${this.tourney.totalTurns}턴)`;
        rematchBtn.textContent = '🔄 1라운드부터 재도전';
      }
      statsForCard = [
        { label: '달성 라운드', value: `${this.tourney.round + 1} / 5`, color: '#fde047' },
        { label: '누적 턴 수', value: `${this.tourney.totalTurns} 턴`, color: '#67e8f9' },
        { label: '누적 총 피해', value: `${this.tourney.totalDamage}`, color: '#fb923c' },
        { label: '남은 HP', value: `${p.hp} HP`, color: p.hp > 0 ? '#4ade80' : '#fb7185' }
      ];
    } else if (m === 'multi') {
      modeLabel = `로컬 2P (${this.multiScore.p1}승 : ${this.multiScore.p2}승)`;
      headline = p1Won ? '🏆 1P VICTORY!' : '🏆 2P VICTORY!';
      banner.className = `result-banner ${p1Won ? 'p1win' : 'p2win'}`;
      subline = p1Won
        ? `🔵 1P ${josa(p.agent.name, '이/가')} 🔴 2P ${josa(e.agent.name, '을/를')} 제압했습니다!`
        : `🔴 2P ${josa(e.agent.name, '이/가')} 🔵 1P ${josa(p.agent.name, '을/를')} 제압했습니다!`;
      const winF = p1Won ? p : e;
      rematchBtn.textContent = '🔄 같은 매치 재대결';
      statsForCard = [
        { label: '세션 스코어', value: `${this.multiScore.p1}승 : ${this.multiScore.p2}승`, color: '#fde047' },
        { label: '🔵 1P 피해/최대', value: `${p.telemetry.totalDamageDealt} / ${p.telemetry.maxSingleHit}`, color: '#67e8f9' },
        { label: '🔴 2P 피해/최대', value: `${e.telemetry.totalDamageDealt} / ${e.telemetry.maxSingleHit}`, color: '#fda4af' },
        { label: '승자 남은 HP', value: `${winF.hp} HP`, color: '#4ade80' }
      ];
    } else if (m === 'team3v3') {
      modeLabel = '3 vs 3 팀 배틀';
      headline = p1Won ? '🏆 TEAM VICTORY!' : '💥 TEAM DEFEAT';
      banner.className = `result-banner ${p1Won ? 'win' : 'lose'}`;
      const pTotalDmg = this.battleState.teams.player.reduce((acc, f) => acc + f.telemetry.totalDamageDealt, 0);
      const pMaxHit = Math.max(...this.battleState.teams.player.map(f => f.telemetry.maxSingleHit));
      const pAlive = this.battleState.teams.player.filter(f => f.hp > 0).length;
      subline = p1Won
        ? `내 3인 팀이 상대 AI 팀을 ${this.battleState.turn}턴 만에 제압했습니다! (생존 ${pAlive}/3)`
        : `상대 AI 팀에게 패배했습니다. 팀 상성 조합을 바꿔 재도전해 보세요!`;
      rematchBtn.textContent = '🔄 3vs3 재대결';
      statsForCard = [
        { label: '총 경과 턴', value: `${this.battleState.turn} 턴`, color: '#67e8f9' },
        { label: '팀 총 피해량', value: `${pTotalDmg}`, color: '#fb923c' },
        { label: '팀 최대 타격', value: `${pMaxHit}`, color: '#fde047' },
        { label: '생존 에이전트', value: `${pAlive} / 3`, color: pAlive > 0 ? '#4ade80' : '#fb7185' }
      ];
    } else {
      banner.className = `result-banner ${p1Won ? 'win' : 'lose'}`;
      subline = p1Won
        ? `${josa(p.agent.name, '이/가')} ${josa(e.agent.name, '을/를')} ${this.battleState.turn}턴 만에 제압했습니다!`
        : `${e.agent.name}에게 패배했습니다. 다른 전략이나 상성으로 재도전해 보세요!`;
      rematchBtn.textContent = '🔄 같은 매치 재대결';
      statsForCard = [
        { label: '총 경과 턴', value: `${this.battleState.turn} 턴`, color: '#67e8f9' },
        { label: '입힌 총 피해', value: `${p.telemetry.totalDamageDealt}`, color: '#fb923c' },
        { label: '최대 단일 타격', value: `${p.telemetry.maxSingleHit}`, color: '#fde047' },
        { label: '남은 HP / 치명타', value: `${p.hp} HP · ${p.telemetry.crits}회`, color: p.hp > 0 ? '#4ade80' : '#fb7185' }
      ];
    }

    banner.textContent = headline;
    document.getElementById('resultSub').textContent = subline;
    document.getElementById('resultStats').innerHTML = statsForCard.map(st => `
      <div class="rs-box"><div class="rk">${st.label}</div><div class="rv" style="color:${st.color};">${st.value}</div></div>
    `).join('');

    this.lastResultPayload = {
      modeLabel,
      headline,
      subline,
      winnerAgent: p1Won ? p.agent : e.agent,
      loserAgent: p1Won ? e.agent : p.agent,
      stats: statsForCard,
      isTourneyChampion,
      teamAgents: m === 'team3v3' ? this.battleState.teams.player.map(f => f.agent) : null
    };

    if (!this.battleOutcomeRecorded && this.battleState?.winner) {
      this.battleOutcomeRecorded = true;
      const res = recordBattleOutcome({
        mode: m,
        winner: this.battleState.winner,
        battleState: this.battleState,
        isTourneyChampion,
        tourneyTotalTurns: isTourneyChampion ? this.tourney.totalTurns : null,
        tourneyRound: m === 'tournament' ? this.tourney.round : 0
      });
      this.saveData = res.save;
      if (res.newlyUnlocked?.length > 0) {
        this._enqueueAchievementToasts(res.newlyUnlocked);
      }
    }

    document.getElementById('resultModal').classList.remove('hidden');
  }

  // ==================== ACHIEVEMENT TOASTS & CODEX MODAL ====================
  _enqueueAchievementToasts(newlyUnlocked) {
    if (!Array.isArray(newlyUnlocked) || newlyUnlocked.length === 0) return;
    this.achievementToastQueue.push(...newlyUnlocked);
    if (!this.achievementToastActive) {
      this._drainAchievementToastQueue();
    }
  }

  _drainAchievementToastQueue() {
    if (this.achievementToastQueue.length === 0) {
      this.achievementToastActive = false;
      return;
    }
    this.achievementToastActive = true;
    const ach = this.achievementToastQueue.shift();
    const toast = document.getElementById('achievementToast');
    const iconEl = document.getElementById('achToastIcon');
    const titleEl = document.getElementById('achToastTitle');
    const descEl = document.getElementById('achToastDesc');
    if (!toast) {
      this.achievementToastActive = false;
      return;
    }
    if (iconEl) iconEl.textContent = ach.icon || '🏆';
    if (titleEl) titleEl.textContent = ach.name || '';
    if (descEl) descEl.textContent = ach.desc || '';
    toast.classList.remove('hidden');

    if (this.achToastTimer) clearTimeout(this.achToastTimer);
    this.achToastTimer = setTimeout(() => {
      toast.classList.add('hidden');
      this.achToastTimer = setTimeout(() => {
        this.achToastTimer = null;
        this._drainAchievementToastQueue();
      }, 220);
    }, 2600);
  }

  _resetCodexResetBtn() {
    if (this.codexResetTimer) {
      clearTimeout(this.codexResetTimer);
      this.codexResetTimer = null;
    }
    const btn = document.getElementById('btnResetRecords');
    if (btn) {
      delete btn.dataset.confirm;
      btn.textContent = '🗑️ 전적 초기화';
    }
  }

  _openCodexModal() {
    this.saveData = loadSave();
    this._resetCodexResetBtn();
    this._switchCodexTab(this.activeCodexTab || 'agents');
    this._renderCodexModal();
    document.getElementById('codexModal')?.classList.remove('hidden');
  }

  _closeCodexModal() {
    this._resetCodexResetBtn();
    document.getElementById('codexModal')?.classList.add('hidden');
  }

  _switchCodexTab(tabName = 'agents') {
    this.activeCodexTab = tabName;
    document.querySelectorAll('#codexTabs .codex-tab').forEach(btn => {
      const isActive = btn.dataset.ctab === tabName;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
    document.getElementById('codexTabAgents')?.classList.toggle('hidden', tabName !== 'agents');
    document.getElementById('codexTabSynergies')?.classList.toggle('hidden', tabName !== 'synergies');
    document.getElementById('codexTabAchievements')?.classList.toggle('hidden', tabName !== 'achievements');
  }

  _renderCodexModal() {
    const save = this.saveData || loadSave();
    const summary = getCodexSummary(save);

    const summaryEl = document.getElementById('codexSummaryBar');
    if (summaryEl) {
      summaryEl.innerHTML = `
        <div class="codex-sum-chip"><span>📘 도감 등록</span><strong>${summary.encounteredCount} / ${summary.totalAgents}</strong></div>
        <div class="codex-sum-chip"><span>⚔️ AI 전적</span><strong>${summary.totalWins}승 ${summary.totalLosses}패 (${summary.winRate}%)</strong></div>
        <div class="codex-sum-chip"><span>🔥 최다 연승</span><strong>${summary.maxWinStreak}연승</strong></div>
        <div class="codex-sum-chip"><span>🔗 팀 시너지</span><strong>${summary.synergiesTriggeredCount} / ${summary.totalSynergies}종</strong></div>
        <div class="codex-sum-chip"><span>🏆 업적 달성</span><strong>${summary.unlockedAchievements} / ${summary.totalAchievements}</strong></div>
      `;
    }

    // 1. Agents Tab (20)
    const agentsEl = document.getElementById('codexTabAgents');
    if (agentsEl) {
      agentsEl.innerHTML = `
        <div class="codex-agent-grid">
          ${AGENTS.map(a => {
            const t = TYPES[a.type];
            const rec = save.agents?.[a.id] || {};
            const seen = rec.encountered === true;
            const wins = Number(rec.wins) || 0;
            const losses = Number(rec.losses) || 0;
            const total = wins + losses;
            const wr = total > 0 ? Math.round((wins / total) * 100) : 0;
            const syns = getAgentSynergies(a.id);
            const flavor = AGENT_FLAVOR[a.id];
            return `
              <div class="codex-agent-card ${seen ? 'seen' : 'unseen'}">
                <div class="ca-head">
                  <img class="ca-thumb" src="${a.img}" alt="${a.name}" />
                  <div class="ca-title-wrap">
                    <div class="ca-name">${a.name} <span class="ca-type" style="color:${t.color};">${t.icon} ${t.name}</span></div>
                    <div class="ca-sub">${a.en} · ${a.dev}</div>
                  </div>
                </div>
                <div class="ca-record">
                  <span>통산 <strong>${wins}승 ${losses}패</strong> (${wr}%)</span>
                  <span class="ca-record-split">1v1 ${rec.wins1v1 || 0}승 ${rec.losses1v1 || 0}패 · 3v3 ${rec.wins3v3 || 0}승 ${rec.losses3v3 || 0}패</span>
                </div>
                <div class="ca-meta">
                  <span>💥 누적 피해 ${(rec.damageDealt || 0).toLocaleString()}</span>
                  <span>💀 KO ${rec.koCount || 0}</span>
                  ${rec.tourneyClears > 0 ? `<span>👑 우승 ${rec.tourneyClears}</span>` : ''}
                </div>
                <div class="ca-syn-tags">
                  ${syns.map(s => `<span class="ca-syn-tag" style="border-color:${s.color}66;color:${s.glow};">${s.icon} ${s.name}</span>`).join('')}
                </div>
                <div class="ca-trivia">${seen ? (flavor?.trivia || a.role) : '🔒 아레나에서 조우하면 상세 프로필이 해금됩니다.'}</div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    // 2. Synergies Tab (5)
    const synEl = document.getElementById('codexTabSynergies');
    if (synEl) {
      synEl.innerHTML = `
        <div class="codex-synergy-list">
          ${SYNERGIES.map(syn => {
            const count = Number(save.stats?.synergiesTriggered?.[syn.id]) || 0;
            return `
              <div class="codex-synergy-card" style="--syn-col:${syn.color};border-color:${syn.color}55;">
                <div class="cs-head">
                  <div class="cs-title" style="color:${syn.glow};">${syn.icon} ${syn.name} <span class="cs-req">(${syn.minCount}명 이상 편성)</span></div>
                  <div class="cs-count ${count > 0 ? 'triggered' : ''}">발동 ${count}회</div>
                </div>
                <div class="cs-effect">${syn.effectText}</div>
                <div class="cs-desc">${syn.desc}</div>
                <div class="cs-members">
                  ${syn.members.map(id => {
                    const ag = AGENT_MAP[id];
                    if (!ag) return '';
                    return `<span class="cs-member-pill"><img src="${ag.img}" alt="${ag.name}" /><span>${ag.name}</span></span>`;
                  }).join('')}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    // 3. Achievements Tab (10)
    const achEl = document.getElementById('codexTabAchievements');
    if (achEl) {
      achEl.innerHTML = `
        <div class="codex-ach-list">
          ${ACHIEVEMENTS.map(ach => {
            const rec = save.achievements?.[ach.id] || { unlocked: false, unlockedAt: null };
            const unlocked = rec.unlocked === true;
            const rawProg = Number(ach.getProgress(save)) || 0;
            const prog = unlocked ? ach.target : Math.min(ach.target, Math.max(0, rawProg));
            const pct = Math.min(100, Math.round((prog / Math.max(1, ach.target)) * 100));
            const dateStr = rec.unlockedAt ? rec.unlockedAt.slice(0, 10) : '';
            return `
              <div class="codex-ach-card ${unlocked ? 'unlocked' : 'locked'}">
                <div class="ca-ach-icon">${ach.icon}</div>
                <div class="ca-ach-info">
                  <div class="ca-ach-title">${ach.name}</div>
                  <div class="ca-ach-desc">${ach.desc}</div>
                  <div class="ca-ach-bar"><div class="ca-ach-fill" style="width:${pct}%;"></div></div>
                </div>
                <div class="ca-ach-status">
                  ${unlocked ? `<span>✅ 달성</span>${dateStr ? `<small>${dateStr}</small>` : ''}` : `<span>${prog} / ${ach.target}</span>`}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__agentArena = new GameApp();
});
