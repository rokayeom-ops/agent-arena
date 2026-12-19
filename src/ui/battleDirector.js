import { TYPES, STATUSES } from '../data/types.js';
import { AGENTS } from '../data/agents.js';
import { AGENT_FLAVOR } from '../data/flavor.js';
import { josa } from '../data/korean.js';
import {
  MAX_CP,
  PLUGIN_MAP,
  PLUGIN_INSTALL_COST,
  canAttachPlugin,
  getEffectiveSkill
} from '../data/plugins.js';
import { recordBattleOutcome, setTourneyBest } from '../engine/storage.js';
import {
  createBattleState,
  createTeamBattleState,
  applyOpeningPassives,
  canUseAction,
  getStat,
  getAliveBench,
  switchFighter,
  resolveActionOrderDetailed,
  resolveAlternatingOrder,
  executeSingleAction,
  resolveTurnEnd,
  installSkillPlugin,
  ensurePluginDraft,
  getMaxPluginsAllowed
} from '../engine/battleEngine.js';
import { chooseAiAction, chooseAiSwitchTarget, chooseAiPluginInstall } from '../engine/aiController.js';
import { audio } from '../audio/synthAudio.js';
import { createDefaultTourneyState, escapeHtml } from './appStore.js';

export class BattleDirector {
  constructor(store, arena, hud, modals, lobby) {
    this.store = store;
    this.arena = arena;
    this.hud = hud;
    this.modals = modals;
    this.lobby = lobby;
  }

  _beginSession() {
    this.abortSession();
    const sid = ++this.store.battleSessionId;
    const ctrl = new AbortController();
    this.store.battleAbortController = ctrl;
    return { sid, signal: ctrl.signal };
  }

  abortSession() {
    this.store.battleSessionId += 1;
    if (this.store.battleAbortController) {
      try {
        this.store.battleAbortController.abort();
      } catch {}
      this.store.battleAbortController = null;
    }
  }

  _isSessionAlive(sid, signal) {
    return sid === this.store.battleSessionId && !signal?.aborted && !!this.store.battleState;
  }

  _sleep(ms, sid, signal) {
    if (!this._isSessionAlive(sid, signal)) return Promise.resolve(false);
    return new Promise((resolve) => {
      const onAbort = () => {
        clearTimeout(timer);
        resolve(false);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve(this._isSessionAlive(sid, signal));
      }, Math.max(0, ms));

      if (signal) {
        if (signal.aborted) {
          clearTimeout(timer);
          resolve(false);
        } else {
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }
    });
  }

  _getCurrentAiDifficulty() {
    if (this.store.mode === 'tournament') {
      const r = this.store.tourney.round;
      if (r <= 1) return 'easy';
      if (r <= 3) return 'normal';
      return 'hard';
    }
    return this.store.difficulty;
  }

  _syncStatusVisuals() {
    const state = this.store.battleState;
    if (!state) return;
    for (const side of ['player', 'enemy']) {
      const f = state.fighters[side];
      this.arena.units[side]?.setStatusVisuals(f.debuff?.id || null, f.approval || f.guarding);
    }
  }

  startFromLobby() {
    if (this.store.transitioning) return;
    audio.playBattleStart();
    if (this.store.mode === 'tournament') {
      this.startNewTournament();
    } else {
      this.store.tourney.active = false;
      this.startBattle();
    }
  }

  startNewTournament() {
    const pool = AGENTS.filter(a => a.id !== this.store.playerAgentId).sort(() => Math.random() - 0.5);
    this.store.tourney = {
      ...createDefaultTourneyState(),
      active: true,
      opponents: pool.slice(0, 5).map(a => a.id)
    };
    this.startBattle();
  }

  advanceTournamentRound() {
    if (this.store.transitioning || !this.store.tourney.active || this.store.tourney.round >= 4) return;
    audio.playBattleStart();
    const reward = this.store.tourney.selectedReward;
    if (reward === 'heal') {
      this.store.tourney.carryHpRatio = 1.0;
      this.store.tourney.carryTkRatio = 1.0;
      this.store.tourney.maxHpBonusPct = (this.store.tourney.maxHpBonusPct || 0) + 15;
    } else if (reward === 'atk') {
      this.store.tourney.atkBonusPct += 12;
    } else if (reward === 'shield') {
      this.store.tourney.prechargeCore = true;
      this.store.tourney.nextShield = true;
    }
    this.modals.closeResultModal();
    this.store.tourney.round += 1;
    this.startBattle();
  }

  rematch() {
    if (this.store.transitioning) return;
    audio.playBattleStart();
    this.modals.closeResultModal();
    if (this.store.mode === 'tournament') this.startNewTournament();
    else this.startBattle();
  }

  async startBattle() {
    if (this.store.transitioning) return;
    this.store.transitioning = true;
    const { sid, signal } = this._beginSession();
    this.store.busy = true;
    this.store.battleOutcomeRecorded = false;
    this.store.forcedSwitchPending = false;
    this.store.actingSide = null;
    this.store.multiTurnMeta = null;

    this.lobby.setMobileDrawer('none');
    this.hud.clearCutin();
    this.hud.clearSynergyBanner();
    this.hud.hideActionCallout();
    this.hud.setLastActionSummary('');
    this.hud.clearFxOverlay();
    this.hud.clearLogs();
    this.hud.resetHudCache();
    this.modals.closeAllBattleModals();

    this.arena.vfx.clear();
    this.arena.setTimeScale(1.0);

    document.getElementById('lobbyScreen')?.classList.add('hidden');
    document.getElementById('battleScreen')?.classList.remove('hidden');

    try {
      if (this.store.mode === 'team3v3') {
        this.store.battleState = createTeamBattleState(this.store.playerTeamIds, this.store.enemyTeamIds);
      } else if (this.store.mode === 'tournament') {
        const oppId = this.store.tourney.opponents[this.store.tourney.round];
        const usePrecharge = Boolean(this.store.tourney.prechargeCore);
        this.store.battleState = createBattleState(this.store.playerAgentId, oppId, {
          tourneyPrechargeCp: usePrecharge
        });
        if (this.store.tourney.round > 0) {
          const pf = this.store.battleState.fighters.player;
          if (this.store.tourney.maxHpBonusPct > 0) {
            pf.maxHp = Math.round(pf.maxHp * (1 + this.store.tourney.maxHpBonusPct / 100));
          }
          pf.hp = Math.min(pf.maxHp, Math.max(Math.round(pf.maxHp * 0.55), Math.round(pf.maxHp * this.store.tourney.carryHpRatio)));
          pf.tk = Math.min(pf.maxTk, Math.round(pf.maxTk * this.store.tourney.carryTkRatio));
          pf.tourneyAtkBonus = this.store.tourney.atkBonusPct || 0;
          pf.tourneyWeakShield = false;
        }
        if (this.store.tourney.round === 4) {
          const ef = this.store.battleState.fighters.enemy;
          ef.maxHp = Math.round(ef.maxHp * 1.12);
          ef.hp = ef.maxHp;
        }
      } else {
        this.store.battleState = createBattleState(this.store.playerAgentId, this.store.enemyAgentId, {
          isAlternating2P: this.store.mode === 'multi'
        });
      }

      const pAgent = this.store.battleState.fighters.player.agent;
      const eAgent = this.store.battleState.fighters.enemy.agent;

      document.getElementById('btnSwitch')?.classList.toggle('hidden', this.store.mode !== 'team3v3');
      this.hud.renderModeStatusBar();
      this.hud.setCaption(`${pAgent.name} vs ${eAgent.name} — 프로토콜 아레나 접속!`);

      const loaded = await this.arena.loadBattleUnits(pAgent, eAgent);
      if (!loaded || !this._isSessionAlive(sid, signal)) return;

      this.arena.setVfxSpeed(this.store.speedMult);
      this.hud.renderHud();
      this.hud.renderCommands((act) => this.handleActiveAction(act));
      this.hud.setDockLocked(true);

      audio.startBgm(this.store.mode === 'tournament' && this.store.tourney.round === 4);
      if (!(await this._sleep(550 / this.store.speedMult, sid, signal))) return;

      const openEvs = applyOpeningPassives(this.store.battleState);
      for (const ev of openEvs) {
        await this._playEvent(ev, sid, signal);
        if (!this._isSessionAlive(sid, signal)) return;
      }

      if (this.store.mode === 'multi') {
        this._beginMultiRound();
      } else {
        this.store.activeSide = 'player';
        this.hud.renderHud();
        this.hud.renderCommands((act) => this.handleActiveAction(act));
        this.hud.setCaption('행동을 선택하세요!');
        this.hud.setDockLocked(false);
      }
    } finally {
      if (sid === this.store.battleSessionId) {
        this.store.busy = false;
        this.store.transitioning = false;
      }
    }
  }

  returnToLobby() {
    this.abortSession();
    this.store.busy = false;
    this.store.transitioning = false;
    this.store.battleState = null;
    this.store.tourney.active = false;
    this.store.forcedSwitchPending = false;
    this.store.actingSide = null;
    this.store.multiTurnMeta = null;

    audio.playClick();
    audio.playBgm('lobby', 0.7);
    this.arena.vfx.clear();
    this.arena.setTimeScale(1.0);

    this.lobby.setMobileDrawer('none');
    this.hud.clearCutin();
    this.hud.clearSynergyBanner();
    this.hud.hideActionCallout();
    this.hud.setLastActionSummary('');
    this.hud.clearFxOverlay();
    this.hud.resetHudCache();
    this.modals.closeAllBattleModals();

    document.getElementById('battleScreen')?.classList.add('hidden');
    document.getElementById('lobbyScreen')?.classList.remove('hidden');

    this.lobby.renderLobby();
    this.lobby.showPreview(this.store.previewAgentId);
  }

  // ==================== v4.0 FREE-ACTION MCP PLUGIN INSTALL ====================
  openPluginInstallModal(triggerEl = null) {
    const state = this.store.battleState;
    if (this.store.busy || !state || state.winner) return;
    const isMulti = this.store.mode === 'multi';
    const side = isMulti ? (this.store.activeSide || 'player') : 'player';
    const cp = Number(state.cp?.[side]) || 0;
    const installed = Number(state.pluginsInstalledCount?.[side]) || 0;
    const maxAllowed = getMaxPluginsAllowed(state);
    if (cp < PLUGIN_INSTALL_COST || installed >= maxAllowed) {
      audio.playError();
      this.hud.setCaption(
        installed >= maxAllowed
          ? `최대 플러그인 장착 횟수(${maxAllowed}회)에 도달했습니다.`
          : `CP 부족! (${cp}/${PLUGIN_INSTALL_COST} CP 충전 중)`
      );
      return;
    }
    const draftIds = ensurePluginDraft(state, side) || [];
    const fighter = state.fighters[side];
    const hasPair = draftIds.some((pid) =>
      fighter?.agent?.skills?.some((_, idx) => canAttachPlugin(fighter, idx, pid).ok)
    );
    if (!hasPair) {
      audio.playError();
      this.hud.setCaption('현재 출전 에이전트에 장착 가능한 플러그인 슬롯이 없습니다. (교체 필요)');
      return;
    }
    this.modals.openPluginModal(
      side,
      (targetSide, skillIdx, pluginId) => this.handlePluginInstall(targetSide, skillIdx, pluginId),
      triggerEl
    );
  }

  handlePluginInstall(side, skillIdx, pluginId) {
    const state = this.store.battleState;
    if (this.store.busy || !state || state.winner) return;

    const res = installSkillPlugin(state, side, skillIdx, pluginId);
    if (!res.ok) {
      audio.playError();
      this.hud.setCaption(res.reason || '플러그인을 장착할 수 없습니다.');
      return;
    }

    const plugin = PLUGIN_MAP[pluginId];
    this.arena.playPluginInstallVfx?.(side, plugin?.hex);
    audio.playPluginInstall(side);

    for (const ev of (res.events || [])) {
      if (ev.message) {
        this.hud.setCaption(ev.message);
        this.hud.addLog(ev.message);
      }
    }
    if (plugin) {
      this.hud.spawnPopup(side, `${plugin.icon} ${plugin.name}`, 'tk', 'HOT-PLUG!');
    }

    // Free Action: refresh HUD & Command Dock immediately without consuming the turn!
    this.hud.renderHud();
    this.hud.renderCommands((act) => this.handleActiveAction(act));
  }

  // ==================== SWITCH FLOW (3vs3) ====================
  openSwitchModal(forced = false, triggerEl = null) {
    this.modals.openSwitchModal(forced, (sidx, wasForced) => {
      if (wasForced) {
        this.executeForcedPlayerSwitch(sidx);
      } else {
        this.handleActiveAction({
          id: '__switch__',
          name: '에이전트 교체',
          kind: 'switch',
          switchIdx: sidx,
          priority: 3,
          cost: 0
        });
      }
    }, triggerEl);
  }

  async executeForcedPlayerSwitch(newIdx) {
    if (!this.store.battleState) return;
    const sid = this.store.battleSessionId;
    const signal = this.store.battleAbortController?.signal;
    this.store.busy = true;
    try {
      const evs = switchFighter(this.store.battleState, 'player', newIdx);
      for (const ev of evs) {
        await this._playEvent(ev, sid, signal);
        if (!this._isSessionAlive(sid, signal)) return;
      }
      this.arena.setCameraPreset('IDLE_BATTLE');
      this._syncStatusVisuals();
      this.hud.renderHud();
      const pRatio = this.store.battleState.fighters.player.hp / this.store.battleState.fighters.player.maxHp;
      const eRatio = this.store.battleState.fighters.enemy.hp / this.store.battleState.fighters.enemy.maxHp;
      audio.setBgmPinch(pRatio <= 0.30 || eRatio <= 0.30);
      this.hud.renderCommands((act) => this.handleActiveAction(act));
      this.hud.setCaption(`TURN ${String(this.store.battleState.turn).padStart(2, '0')} — 행동을 선택하세요!`);
      this.hud.setDockLocked(false);
    } finally {
      if (sid === this.store.battleSessionId) this.store.busy = false;
    }
  }

  // ==================== TURN RESOLUTION ====================
  _beginMultiRound() {
    this.store.roundQueue = resolveAlternatingOrder(this.store.battleState);
    this.store.roundStepIndex = 0;
    this.store.multiTurnMeta = { firstMoverHitTarget: false, secondMoverCpAwarded: false };
    this._promptNextMultiPlayer();
  }

  _promptNextMultiPlayer() {
    this.store.activeSide = this.store.roundQueue.shift();
    const f = this.store.battleState.fighters[this.store.activeSide];
    const pTag = this.store.activeSide === 'player' ? '🔵 1P' : '🔴 2P';
    const keyHint = this.store.activeSide === 'player' ? '[1~5·P]' : '[U·I·O·P·[·]]';
    this.arena.setCameraPreset(this.store.activeSide === 'player' ? 'IDLE_BATTLE' : 'IDLE_BATTLE_P2');
    this.hud.renderHud();
    this.hud.renderCommands((act) => this.handleActiveAction(act));
    this.hud.setCaption(`TURN ${String(this.store.battleState.turn).padStart(2, '0')} — ${pTag} (${f.agent.name}) 차례 ${keyHint}`);
    this.store.inputLockUntil = performance.now() + 240;
    this.hud.setDockLocked(false);
  }

  async handleActiveAction(action) {
    if (this.store.busy || !this.store.battleState || this.store.battleState.winner) return;
    if (performance.now() < this.store.inputLockUntil) return;
    if (this.store.mode === 'multi') return this._handleMultiAction(action);
    return this._handleSingleAction(action);
  }

  async _handleMultiAction(action) {
    if (this.store.busy || !this.store.battleState || this.store.battleState.winner) return;
    const sid = this.store.battleSessionId;
    const signal = this.store.battleAbortController?.signal;
    const side = this.store.activeSide;
    const check = canUseAction(this.store.battleState.fighters[side], action);
    if (!check.ok) {
      audio.playError();
      this.hud.setCaption(check.reason);
      return;
    }

    if (action.kind === 'guard') audio.playClick();
    else audio.playSkillLock(false, side);

    this.store.busy = true;
    this.hud.setDockLocked(true);

    try {
      const actedFirst = this.store.roundStepIndex === 0;
      const isSecondMover = !actedFirst;
      this.store.roundStepIndex += 1;
      if (!this.store.multiTurnMeta) {
        this.store.multiTurnMeta = { firstMoverHitTarget: false, secondMoverCpAwarded: false };
      }

      const actorF = this.store.battleState.fighters[side];
      const oppF = this.store.battleState.fighters[side === 'player' ? 'enemy' : 'player'];
      const effAct = getEffectiveSkill(actorF, action) || action;
      const mySpd = getStat(actorF, 'spd');
      const opSpd = getStat(oppF, 'spd');
      const cpCount = Number(this.store.battleState.cp?.[side]) || 0;
      const installedCount = Number(this.store.battleState.pluginsInstalledCount?.[side]) || 0;
      const secondMoverWasHit = Boolean(this.store.multiTurnMeta.firstMoverHitTarget);
      const secondMoverCpEligible = secondMoverWasHit && installedCount === 0 && cpCount < MAX_CP && (actorF.hp / Math.max(1, actorF.maxHp)) <= 0.80;
      const orderReason = actedFirst
        ? (this.store.battleState.turn === 1 && actorF.agent.passive.id === 'morning_brief'
          ? '☀️ 모닝 브리핑 선공'
          : mySpd > opSpd
            ? `⚡ SPD 우위 (${mySpd} > ${opSpd})`
            : `🎲 동속 선공 (SPD ${mySpd})`)
        : secondMoverCpEligible
          ? '🔥 후공 반격 (+8% · +1 CP)'
          : secondMoverWasHit
            ? '🔥 후공 반격 (+8%)'
            : '⚡ 후공 행동';
      const isCounter = Boolean(
        effAct.kind !== 'guard' &&
        effAct.kind !== 'switch' &&
        (actorF.guardCounterReady || (isSecondMover && (secondMoverWasHit || effAct.pluginId === 'guardrail_counter')))
      );
      this.hud.showActionCallout(side, `${actedFirst ? '1ST' : '2ND'} · ${orderReason}`, actorF.agent, effAct, { isCounter });

      const evs = executeSingleAction(this.store.battleState, side, action, {
        actedFirst,
        isSecondMover,
        turnMeta: this.store.multiTurnMeta
      });
      for (const ev of evs) {
        await this._playEvent(ev, sid, signal);
        if (!this._isSessionAlive(sid, signal)) return;
      }

      const summaryPart = this.hud.formatActionSummaryChip(side, actorF.agent.name, action, evs);
      this.hud.setLastActionSummary(`직전 행동: ${summaryPart}`);

      if (!(await this._sleep(Math.max(320, 440 / this.store.speedMult), sid, signal))) return;
      this.hud.hideActionCallout();

      if (!this.store.battleState.winner && this.store.roundQueue.length === 0) {
        const endEvs = resolveTurnEnd(this.store.battleState, { preserveGuards: true, preserveGuardSide: side });
        for (const ev of endEvs) {
          await this._playEvent(ev, sid, signal);
          if (!this._isSessionAlive(sid, signal)) return;
        }
      }

      this._syncStatusVisuals();
      this.hud.renderHud();

      const pRatio = this.store.battleState.fighters.player.hp / this.store.battleState.fighters.player.maxHp;
      const eRatio = this.store.battleState.fighters.enemy.hp / this.store.battleState.fighters.enemy.maxHp;
      audio.setBgmPinch(pRatio <= 0.30 || eRatio <= 0.30);

      if (this.store.battleState.winner) {
        await this._showResult();
      } else if (this.store.roundQueue.length > 0) {
        const secondSide = this.store.roundQueue[0];
        if (secondSide && this.store.battleState.fighters[secondSide]?.hp > 0 && !this.store.battleState.winner) {
          this._promptNextMultiPlayer();
        } else {
          this._beginMultiRound();
        }
      } else {
        this._beginMultiRound();
      }
    } finally {
      if (sid === this.store.battleSessionId) this.store.busy = false;
    }
  }

  async _handleSingleAction(playerAction) {
    if (this.store.busy || !this.store.battleState || this.store.battleState.winner) return;
    const sid = this.store.battleSessionId;
    const signal = this.store.battleAbortController?.signal;
    const check = canUseAction(this.store.battleState.fighters.player, playerAction);
    if (!check.ok) {
      audio.playError();
      this.hud.setCaption(check.reason);
      return;
    }

    if (playerAction.kind === 'guard' || playerAction.kind === 'switch') audio.playClick();
    else audio.playSkillLock(false, 'player');

    this.store.busy = true;
    this.hud.setDockLocked(true);

    try {
      const aiDiff = this._getCurrentAiDifficulty();

      // v4.0 AI Free-Action MCP Plugin Install before choosing its turn action
      const aiPluginChoice = chooseAiPluginInstall(this.store.battleState, 'enemy', aiDiff);
      if (aiPluginChoice) {
        const pRes = installSkillPlugin(
          this.store.battleState,
          'enemy',
          aiPluginChoice.skillIdx,
          aiPluginChoice.pluginId
        );
        if (pRes.ok) {
          for (const pev of pRes.events) {
            await this._playEvent(pev, sid, signal);
            if (!this._isSessionAlive(sid, signal)) return;
          }
        }
      }

      const enemyAction = chooseAiAction(this.store.battleState, 'enemy', aiDiff);
      const { order, reasonFirst, reasonSecond } = resolveActionOrderDetailed(this.store.battleState, playerAction, enemyAction);
      const turnMeta = { firstMoverHitTarget: false, secondMoverCpAwarded: false };

      let playerNeedsForcedSwitch = false;
      let enemyFaintedThisTurn = false;
      const turnSummaryParts = [];

      for (let i = 0; i < order.length; i++) {
        const side = order[i];
        if (this.store.battleState.fighters[side].hp <= 0) continue;
        const act = side === 'player' ? playerAction : enemyAction;
        const actorF = this.store.battleState.fighters[side];
        const actorAgent = actorF.agent;
        const effAct = getEffectiveSkill(actorF, act) || act;
        const isSecondMover = i === 1;
        const orderTag = i === 0 ? `1ST · ${reasonFirst}` : `2ND · ${reasonSecond}`;
        const isCounter = Boolean(
          effAct.kind !== 'guard' &&
          effAct.kind !== 'switch' &&
          (actorF.guardCounterReady || (isSecondMover && (turnMeta.firstMoverHitTarget || effAct.pluginId === 'guardrail_counter')))
        );

        this.hud.showActionCallout(side, orderTag, actorAgent, effAct, { isCounter });

        const evs = executeSingleAction(this.store.battleState, side, act, {
          actedFirst: i === 0,
          isSecondMover,
          turnMeta
        });
        for (const ev of evs) {
          await this._playEvent(ev, sid, signal);
          if (!this._isSessionAlive(sid, signal)) return;
          if (ev.type === 'FAINT') {
            if (ev.side === 'enemy') {
              enemyFaintedThisTurn = true;
              const nextIdx = chooseAiSwitchTarget(this.store.battleState, 'enemy');
              if (nextIdx >= 0) {
                const swEvs = switchFighter(this.store.battleState, 'enemy', nextIdx);
                for (const se of swEvs) {
                  await this._playEvent(se, sid, signal);
                  if (!this._isSessionAlive(sid, signal)) return;
                }
              }
            } else {
              playerNeedsForcedSwitch = true;
            }
          }
        }

        turnSummaryParts.push(this.hud.formatActionSummaryChip(side, actorAgent.name, act, evs));

        const secondSide = order[1];
        const secondSideFainted =
          (secondSide === 'player' && playerNeedsForcedSwitch) ||
          (secondSide === 'enemy' && enemyFaintedThisTurn) ||
          !(secondSide && this.store.battleState.fighters[secondSide]?.hp > 0);
        const canContinueToSecond = i === 0 && !this.store.battleState.winner && !secondSideFainted;
        if (this.store.battleState.winner || (i === 0 && !canContinueToSecond)) {
          if (!(await this._sleep(Math.max(260, 360 / this.store.speedMult), sid, signal))) return;
          this.hud.hideActionCallout();
          break;
        }

        if (i === 0) {
          if (!(await this._sleep(Math.max(420, 560 / this.store.speedMult), sid, signal))) return;
          this.hud.hideActionCallout();
          if (!(await this._sleep(140, sid, signal))) return;
        } else {
          if (!(await this._sleep(Math.max(360, 480 / this.store.speedMult), sid, signal))) return;
          this.hud.hideActionCallout();
        }
      }

      if (turnSummaryParts.length > 0) {
        this.hud.setLastActionSummary(`직전 턴: ${turnSummaryParts.join('  ▶  ')}`);
      }

      if (!this.store.battleState.winner) {
        const endEvs = resolveTurnEnd(this.store.battleState);
        for (const ev of endEvs) {
          await this._playEvent(ev, sid, signal);
          if (!this._isSessionAlive(sid, signal)) return;
          if (ev.type === 'FAINT') {
            if (ev.side === 'enemy') {
              const nextIdx = chooseAiSwitchTarget(this.store.battleState, 'enemy');
              if (nextIdx >= 0) {
                const swEvs = switchFighter(this.store.battleState, 'enemy', nextIdx);
                for (const se of swEvs) {
                  await this._playEvent(se, sid, signal);
                  if (!this._isSessionAlive(sid, signal)) return;
                }
              }
            } else {
              playerNeedsForcedSwitch = true;
            }
          }
        }
      }

      if (!this.store.battleState.winner && this.store.battleState.fighters.enemy.hp <= 0) {
        const nextIdx = chooseAiSwitchTarget(this.store.battleState, 'enemy');
        if (nextIdx >= 0) {
          const swEvs = switchFighter(this.store.battleState, 'enemy', nextIdx);
          for (const se of swEvs) {
            await this._playEvent(se, sid, signal);
            if (!this._isSessionAlive(sid, signal)) return;
          }
        }
      }
      if (!this.store.battleState.winner && this.store.battleState.fighters.player.hp <= 0 && getAliveBench(this.store.battleState, 'player').length > 0) {
        playerNeedsForcedSwitch = true;
      }

      this.arena.setCameraPreset('IDLE_BATTLE');
      this._syncStatusVisuals();
      this.hud.renderHud();

      const pRatio = this.store.battleState.fighters.player.hp / this.store.battleState.fighters.player.maxHp;
      const eRatio = this.store.battleState.fighters.enemy.hp / this.store.battleState.fighters.enemy.maxHp;
      audio.setBgmPinch(pRatio <= 0.30 || eRatio <= 0.30);

      if (this.store.battleState.winner) {
        await this._showResult();
      } else if (playerNeedsForcedSwitch) {
        this.openSwitchModal(true);
      } else {
        this.hud.renderCommands((act) => this.handleActiveAction(act));
        this.hud.setCaption(`TURN ${String(this.store.battleState.turn).padStart(2, '0')} — 행동을 선택하세요!`);
        this.hud.setDockLocked(false);
      }
    } finally {
      if (sid === this.store.battleSessionId) this.store.busy = false;
    }
  }

  // ==================== SEQUENTIAL EVENT CHOREOGRAPHY ====================
  async _playEvent(ev, sid, signal) {
    if (!this._isSessionAlive(sid, signal)) return;
    const sp = this.store.speedMult;
    if (ev.message) {
      this.hud.setCaption(ev.message);
      this.hud.addLog(ev.message);
    }

    if (ev.type === 'PLUGIN_INSTALLED') {
      const isAi = ev.side === 'enemy' && this.store.mode !== 'multi';
      const displayMsg = isAi
        ? `🤖 상대가 【${ev.skillName}】에 🔌 [${ev.pluginName}] 장착!`
        : ev.message;
      if (isAi && displayMsg) {
        this.hud.setCaption(displayMsg);
      }
      audio.playPluginInstall(ev.side);
      this.arena.playPluginInstallVfx?.(ev.side, ev.pluginHex);
      this.hud.spawnPopup(ev.side, `${ev.pluginIcon || '🔌'} ${ev.pluginName}`, 'tk', isAi ? 'AI PLUG-IN' : 'HOT-PLUG!');
      this.hud.renderHud();
      await this._sleep(Math.max(380, Math.round(550 / sp)), sid, signal);
      return;
    }

    if (ev.type === 'CP_GAIN') {
      this.hud.renderHud();
      if (ev.reason === 'second_mover' || ev.reason === 'tourney_precharge') {
        const subLabel = ev.reason === 'tourney_precharge' ? '프리차지 코어' : '후공 리액션';
        this.hud.spawnPopup(ev.side, `+${ev.amount || 1} CP`, 'tk', subLabel);
        this.hud.appendActionCalloutResult(`⚡ +${ev.amount || 1} CP`);
        await this._sleep(Math.max(240, Math.round(320 / sp)), sid, signal);
      }
      return;
    }

    if (ev.type === 'COUNTER_READY') {
      audio.playCounterReady(ev.side);
      const subLabel = ev.cpDelta > 0 ? '+1 CP · 반격 +15%' : '반격 +15%';
      this.hud.spawnPopup(ev.side, 'COUNTER READY!', 'super', subLabel);
      this.hud.appendActionCalloutResult('🔥 방어 반격 준비 (+15%)');
      this.hud.renderHud();
      await this._sleep(Math.max(320, Math.round(420 / sp)), sid, signal);
      return;
    }

    if (ev.type === 'SYNERGY_TRIGGER') {
      audio.playSynergy(ev.side);
      this.arena.playTeamSynergyVfx(ev.side, ev.synergy.hex, ev.synergy.glowHex);
      this.hud.showSynergyBanner(ev.side, ev.synergy, ev.matchedIds);
      this.hud.renderHud();
      await this._sleep(Math.max(650, Math.round(850 / sp)), sid, signal);
      return;
    }

    if (ev.type === 'SWITCH') {
      audio.playBuff(ev.side);
      this.hud.appendActionCalloutResult(`🔄 ${ev.agent.name} 출전!`);
      await this.arena.swapBattleUnit(ev.side, ev.agent);
      if (!this._isSessionAlive(sid, signal)) return;
      this._syncStatusVisuals();
      this.hud.renderHud();
      await this._sleep(Math.max(460, 560 / sp), sid, signal);
      return;
    }

    if (ev.type === 'CAST') {
      const isUlt = ev.skill.intensity === 'ultimate';
      const u = this.arena.units[ev.side];
      const agent = this.store.battleState.fighters[ev.side].agent;
      this.hud.updateActionCalloutSkill(agent, ev.skill);
      audio.playCast(isUlt, ev.skill.vfx, ev.side);
      if (ev.skill.id === 'voice_call_bomb' || ev.skill.id === 'call_for_me') {
        audio.playPhoneRing(ev.side);
      }
      if (isUlt) {
        this.arena.setCameraPreset('ULT_SWEEP', ev.side);
        this.hud.showUltimateCutin(agent, ev.skill.name);
        const q = AGENT_FLAVOR[agent.id]?.quote;
        if (q) this.hud.spawnQuoteBubble(ev.side, q);
        u?.playMotion('cast', 0.72 / sp);
        if (!(await this._sleep(Math.max(720, 920 / sp), sid, signal))) return;
      } else {
        this.arena.setCameraPreset('CAST_ZOOM', ev.side);
        u?.playMotion(ev.skill.kind === 'support' ? 'cast' : 'attack', 0.52 / sp);
        if (!(await this._sleep(Math.max(460, 620 / sp), sid, signal))) return;
      }
      this.hud.renderHud();
      return;
    }

    if (ev.type === 'GUARD') {
      const u = this.arena.units[ev.side];
      audio.playShield(ev.side);
      u?.playMotion('guard', 0.5 / sp);
      const pos = this.arena.getSocketWorldPos(ev.side, 'center');
      this.arena.vfx.playSkillVfx('SHIELD_DOME', ev.vfxType, pos, pos, sp);
      if (ev.tkDelta > 0) this.hud.spawnPopup(ev.side, `+${ev.tkDelta} TK`, 'tk', '방어 태세');
      this.hud.appendActionCalloutResult(`🛡️ 피해 -40% · +${ev.tkDelta || 25} TK 충전`);
      this.hud.renderHud();
      await this._sleep(Math.max(480, 600 / sp), sid, signal);
      return;
    }

    if (ev.type === 'SUPPORT_RESOLVE') {
      const isSelfSupport = ev.vfx === 'BUFF_AURA' || ev.vfx === 'SHIELD_DOME';
      audio.playBuff(isSelfSupport ? ev.side : (ev.target || ev.side));
      const start = this.arena.getSocketWorldPos(ev.side, 'center');
      const target = isSelfSupport ? start : this.arena.getSocketWorldPos(ev.target, 'center');
      const vfxOpts = ev.pluginColorHex ? { pluginColorHex: ev.pluginColorHex } : null;
      if (typeof this.arena.playSkillVfx === 'function') {
        this.arena.playSkillVfx(ev.vfx, ev.vfxType, start, target, sp, vfxOpts);
      } else {
        this.arena.vfx.playSkillVfx(ev.vfx, ev.vfxType, start, target, sp, vfxOpts);
      }
      if (ev.message) this.hud.appendActionCalloutResult(ev.message.replace(/^✨\s*/, ''));
      this._syncStatusVisuals();
      this.hud.renderHud();
      await this._sleep(Math.max(480, 600 / sp), sid, signal);
      return;
    }

    if (ev.type === 'DAMAGE') {
      const isUlt = ev.intensity === 'ultimate';
      const start = this.arena.getSocketWorldPos(ev.attacker, 'front');
      const end = this.arena.getSocketWorldPos(ev.side, 'center');
      this.arena.setCameraPreset('IMPACT_CAM', ev.side);

      const vfxOpts = ev.pluginColorHex ? { pluginColorHex: ev.pluginColorHex } : null;
      const vfxDur = typeof this.arena.playSkillVfx === 'function'
        ? this.arena.playSkillVfx(ev.vfx, ev.vfxType, start, end, sp, vfxOpts)
        : this.arena.vfx.playSkillVfx(ev.vfx, ev.vfxType, start, end, sp, vfxOpts);
      if (isUlt && ev.vfx !== 'ULT_CINEMATIC') {
        if (typeof this.arena.playSkillVfx === 'function') {
          this.arena.playSkillVfx('ULT_CINEMATIC', ev.vfxType, start, end, sp);
        } else {
          this.arena.vfx.playSkillVfx('ULT_CINEMATIC', ev.vfxType, start, end, sp);
        }
      }
      if (!(await this._sleep(Math.max(200, Math.min(340, vfxDur * 520) / sp), sid, signal))) return;

      const defUnit = this.arena.units[ev.side];
      defUnit?.playMotion('hit', 0.38 / sp);
      defUnit?.triggerHitFlash(0.12);
      audio.playHit(ev.typeMult, ev.crit, isUlt, ev.vfx, ev.side);

      if (isUlt || ev.crit) {
        this.arena.triggerHitstop(isUlt ? 0.11 : 0.08);
        this.arena.triggerShake(isUlt ? 0.34 : 0.24, 0.30);
      } else {
        this.arena.triggerHitstop(0.045);
        this.arena.triggerShake(0.14, 0.20);
      }

      const { sub } = this.hud.spawnDamagePopup(ev.side, ev.totalDamage, {
        crit: ev.crit,
        typeMult: ev.typeMult,
        isCounter: ev.isCounter
      });
      if (ev.isCounter) {
        const acOrder = document.getElementById('acOrder');
        if (acOrder) {
          acOrder.classList.add('is-counter');
          if (!acOrder.textContent.includes('반격')) {
            acOrder.textContent = `${acOrder.textContent} · 🔥 반격`;
          }
        }
      }
      this.hud.appendActionCalloutResult(`💥 -${ev.totalDamage} 피해${sub ? ` (${sub})` : ''}`);
      this._syncStatusVisuals();
      this.hud.renderHud();
      await this._sleep(Math.max(480, 640 / sp), sid, signal);
      return;
    }

    if (ev.type === 'PASSIVE_TRIGGER' || ev.type === 'PASSIVE_DAMAGE' || ev.type === 'DELAYED_DAMAGE') {
      if (ev.damage) {
        const start = ev.attacker ? this.arena.getSocketWorldPos(ev.attacker, 'front') : this.arena.getSocketWorldPos(ev.side, 'top');
        const end = this.arena.getSocketWorldPos(ev.side, 'center');
        this.arena.vfx.playSkillVfx(ev.vfx || 'PROJECTILE', ev.vfxType || 'CLOUD', start, end, sp);
        if (!(await this._sleep(Math.max(200, 260 / sp), sid, signal))) return;
        this.arena.units[ev.side]?.playMotion('hit', 0.3 / sp);
        this.arena.units[ev.side]?.triggerHitFlash(0.1);
        audio.playHit(1.0, false, false, '', ev.side);
        this.hud.spawnPopup(ev.side, `-${ev.damage}`, 'normal', ev.name || '추가타');
        this.hud.appendActionCalloutResult(`⚡ ${ev.name || '추가타'} -${ev.damage}`);
      } else if (ev.tkDelta) {
        audio.playBuff(ev.side);
        this.hud.spawnPopup(ev.side, `+${ev.tkDelta} TK`, 'tk', ev.name);
        this.hud.appendActionCalloutResult(`⚡ ${ev.name} +${ev.tkDelta} TK`);
      }
      this._syncStatusVisuals();
      this.hud.renderHud();
      await this._sleep(Math.max(440, 520 / sp), sid, signal);
      return;
    }

    if (ev.type === 'HEAL') {
      audio.playBuff(ev.side);
      this.hud.spawnPopup(ev.side, `+${ev.amount} HP`, 'heal', '회복');
      this.hud.appendActionCalloutResult(`💚 +${ev.amount} HP 회복`);
      this.hud.renderHud();
      await this._sleep(Math.max(380, 420 / sp), sid, signal);
      return;
    }

    if (ev.type === 'TK_GAIN') {
      this.hud.spawnPopup(ev.side, `+${ev.amount} TK`, 'tk');
      this.hud.appendActionCalloutResult(`+${ev.amount} TK`);
      this.hud.renderHud();
      return;
    }

    if (ev.type === 'TK_DRAIN') {
      audio.playDebuff(ev.side);
      this.hud.spawnPopup(ev.side, `-${ev.amount} TK`, 'weak', '토큰 소멸');
      this.hud.appendActionCalloutResult(`-${ev.amount} TK 소멸`);
      this.hud.renderHud();
      await this._sleep(Math.max(360, 400 / sp), sid, signal);
      return;
    }

    if (ev.type === 'STATUS_APPLIED') {
      audio.playDebuff(ev.side);
      const st = STATUSES[ev.statusId];
      this.hud.spawnPopup(ev.side, `${st.icon} ${st.name}`, 'weak');
      this.hud.appendActionCalloutResult(`${st.icon} ${st.name} 부여`);
      this._syncStatusVisuals();
      this.hud.renderHud();
      await this._sleep(Math.max(420, 480 / sp), sid, signal);
      return;
    }

    if (ev.type === 'DOT_DAMAGE' || ev.type === 'RECOIL' || ev.type === 'MISS_SELF_HIT') {
      audio.playHit(0.7, false, false, '', ev.side);
      this.arena.units[ev.side]?.playMotion('hit', 0.3 / sp);
      this.arena.units[ev.side]?.triggerHitFlash(0.09);
      this.hud.spawnPopup(ev.side, `-${ev.damage}`, 'weak');
      this.hud.renderHud();
      await this._sleep(Math.max(380, 440 / sp), sid, signal);
      return;
    }

    if (ev.type === 'MISS' || ev.type === 'STALLED' || ev.type === 'SHIELD_BREAK' || ev.type === 'INFO') {
      if (ev.type === 'SHIELD_BREAK') audio.playShield(ev.side);
      if (ev.type === 'MISS') {
        this.hud.spawnPopup(ev.side, 'MISS!', 'tk');
        this.hud.appendActionCalloutResult('💨 빗나감 (MISS)');
      } else if (ev.type === 'SHIELD_BREAK') {
        this.hud.appendActionCalloutResult('🛡️ 방어막 차단!');
      } else if (ev.type === 'STALLED') {
        this.hud.appendActionCalloutResult('⚡ 행동 지연!');
      }
      this._syncStatusVisuals();
      this.hud.renderHud();
      await this._sleep(Math.max(380, 440 / sp), sid, signal);
      return;
    }

    if (ev.type === 'FAINT' || ev.type === 'KO') {
      audio.playKo(ev.side);
      this.arena.setTimeScale(0.30);
      this.arena.triggerShake(0.36, 0.45);
      const koUnit = this.arena.units[ev.side];
      koUnit?.playMotion('ko', 0.95);
      const pos = this.arena.getSocketWorldPos(ev.side, 'center');
      const col = TYPES[this.store.battleState.fighters[ev.side].agent.type].hex;
      this.arena.vfx.spawnKoShatter(pos, col);
      const alive1 = await this._sleep(680, sid, signal);
      this.arena.setTimeScale(1.0);
      if (!alive1) return;
      await this._sleep(460, sid, signal);
    }
  }

  // ==================== RESULT MODAL & PERSISTENCE ====================
  async _showResult() {
    this.hud.hideActionCallout();
    const state = this.store.battleState;
    if (!state) return;
    const m = this.store.mode;
    const p1Won = state.winner === 'player';
    const p = state.fighters.player;
    const e = state.fighters.enemy;

    if (m === 'multi') {
      if (p1Won) this.store.multiScore.p1 += 1;
      else this.store.multiScore.p2 += 1;
      this.hud.renderModeStatusBar();
    }

    audio.playVictory(m === 'multi' ? true : p1Won);
    this.arena.setCameraPreset('VICTORY', state.winner);

    const banner = document.getElementById('resultBanner');
    const nextBtn = document.getElementById('btnNextRound');
    const rematchBtn = document.getElementById('btnRematch');
    const rewardBox = document.getElementById('tourneyRewardBox');
    if (nextBtn) nextBtn.style.display = 'none';
    if (rematchBtn) rematchBtn.style.display = 'block';
    rewardBox?.classList.add('hidden');

    let modeLabel = '싱글 1vs1';
    let headline = p1Won ? '🏆 VICTORY' : '💥 DEFEAT';
    let subline = '';
    let statsForCard = [];
    let isTourneyChampion = false;

    if (m === 'tournament') {
      modeLabel = `5연승 토너먼트 (R${this.store.tourney.round + 1}/5)`;
      this.store.tourney.totalTurns += state.turn;
      this.store.tourney.totalDamage += p.telemetry.totalDamageDealt;

      if (p1Won && this.store.tourney.round < 4) {
        this.store.tourney.carryHpRatio = Math.min(1.0, (p.hp / p.maxHp) + 0.55);
        this.store.tourney.carryTkRatio = Math.min(1.0, (p.tk / p.maxTk) + 0.65);
        this.store.tourney.selectedReward = 'heal';
        document.querySelectorAll('#tourneyRewardGrid .tr-btn').forEach((b) => {
          b.classList.toggle('active', b.dataset.reward === 'heal');
        });
        rewardBox?.classList.remove('hidden');
        headline = `🏆 ROUND ${this.store.tourney.round + 1} CLEAR!`;
        if (banner) banner.className = 'result-banner win';
        subline = `${josa(p.agent.name, '이/가')} ${josa(e.agent.name, '을/를')} 격파! 기본 회복(+55% HP)에 더해 라운드 보상을 선택하세요.`;
        if (nextBtn) {
          nextBtn.style.display = 'block';
          nextBtn.textContent = `▶ ROUND ${this.store.tourney.round + 2} / 5 도전`;
        }
        if (rematchBtn) rematchBtn.style.display = 'none';
      } else if (p1Won && this.store.tourney.round === 4) {
        isTourneyChampion = true;
        setTourneyBest({
          agentId: p.agent.id,
          agentName: p.agent.name,
          totalTurns: this.store.tourney.totalTurns
        });
        headline = '👑 AI 패권 챔피언!';
        if (banner) banner.className = 'result-banner win';
        subline = `${josa(p.agent.name, '이/가')} 5명의 AI 라이벌을 모두 꺾고 아레나 최강자에 등극했습니다!`;
        if (rematchBtn) rematchBtn.textContent = '🏆 토너먼트 재도전';
      } else {
        headline = `💥 ROUND ${this.store.tourney.round + 1} 탈락`;
        if (banner) banner.className = 'result-banner lose';
        subline = `${e.agent.name}에게 패배했습니다. (누적 ${this.store.tourney.round}승 · 총 ${this.store.tourney.totalTurns}턴)`;
        if (rematchBtn) rematchBtn.textContent = '🔄 1라운드부터 재도전';
      }
      statsForCard = [
        { label: '달성 라운드', value: `${this.store.tourney.round + 1} / 5`, color: '#fde047' },
        { label: '누적 턴 수', value: `${this.store.tourney.totalTurns} 턴`, color: '#67e8f9' },
        { label: '누적 총 피해', value: `${this.store.tourney.totalDamage}`, color: '#fb923c' },
        { label: '남은 HP', value: `${p.hp} HP`, color: p.hp > 0 ? '#4ade80' : '#fb7185' }
      ];
    } else if (m === 'multi') {
      modeLabel = `로컬 2P (${this.store.multiScore.p1}승 : ${this.store.multiScore.p2}승)`;
      headline = p1Won ? '🏆 1P VICTORY!' : '🏆 2P VICTORY!';
      if (banner) banner.className = `result-banner ${p1Won ? 'p1win' : 'p2win'}`;
      subline = p1Won
        ? `🔵 1P ${josa(p.agent.name, '이/가')} 🔴 2P ${josa(e.agent.name, '을/를')} 제압했습니다!`
        : `🔴 2P ${josa(e.agent.name, '이/가')} 🔵 1P ${josa(p.agent.name, '을/를')} 제압했습니다!`;
      const winF = p1Won ? p : e;
      if (rematchBtn) rematchBtn.textContent = '🔄 같은 매치 재대결';
      statsForCard = [
        { label: '세션 스코어', value: `${this.store.multiScore.p1}승 : ${this.store.multiScore.p2}승`, color: '#fde047' },
        { label: '🔵 1P 피해/최대', value: `${p.telemetry.totalDamageDealt} / ${p.telemetry.maxSingleHit}`, color: '#67e8f9' },
        { label: '🔴 2P 피해/최대', value: `${e.telemetry.totalDamageDealt} / ${e.telemetry.maxSingleHit}`, color: '#fda4af' },
        { label: '승자 남은 HP', value: `${winF.hp} HP`, color: '#4ade80' }
      ];
    } else if (m === 'team3v3') {
      modeLabel = '3 vs 3 팀 배틀';
      headline = p1Won ? '🏆 TEAM VICTORY!' : '💥 TEAM DEFEAT';
      if (banner) banner.className = `result-banner ${p1Won ? 'win' : 'lose'}`;
      const pTotalDmg = state.teams.player.reduce((acc, f) => acc + f.telemetry.totalDamageDealt, 0);
      const pMaxHit = Math.max(...state.teams.player.map(f => f.telemetry.maxSingleHit));
      const pAlive = state.teams.player.filter(f => f.hp > 0).length;
      subline = p1Won
        ? `내 3인 팀이 상대 AI 팀을 ${state.turn}턴 만에 제압했습니다! (생존 ${pAlive}/3)`
        : '상대 AI 팀에게 패배했습니다. 팀 상성 조합을 바꿔 재도전해 보세요!';
      if (rematchBtn) rematchBtn.textContent = '🔄 3vs3 재대결';
      statsForCard = [
        { label: '총 경과 턴', value: `${state.turn} 턴`, color: '#67e8f9' },
        { label: '팀 총 피해량', value: `${pTotalDmg}`, color: '#fb923c' },
        { label: '팀 최대 타격', value: `${pMaxHit}`, color: '#fde047' },
        { label: '생존 에이전트', value: `${pAlive} / 3`, color: pAlive > 0 ? '#4ade80' : '#fb7185' }
      ];
    } else {
      if (banner) banner.className = `result-banner ${p1Won ? 'win' : 'lose'}`;
      subline = p1Won
        ? `${josa(p.agent.name, '이/가')} ${josa(e.agent.name, '을/를')} ${state.turn}턴 만에 제압했습니다!`
        : `${e.agent.name}에게 패배했습니다. 다른 전략이나 상성으로 재도전해 보세요!`;
      if (rematchBtn) rematchBtn.textContent = '🔄 같은 매치 재대결';
      statsForCard = [
        { label: '총 경과 턴', value: `${state.turn} 턴`, color: '#67e8f9' },
        { label: '입힌 총 피해', value: `${p.telemetry.totalDamageDealt}`, color: '#fb923c' },
        { label: '최대 단일 타격', value: `${p.telemetry.maxSingleHit}`, color: '#fde047' },
        { label: '남은 HP / 치명타', value: `${p.hp} HP · ${p.telemetry.crits}회`, color: p.hp > 0 ? '#4ade80' : '#fb7185' }
      ];
    }

    if (banner) banner.textContent = headline;
    const subEl = document.getElementById('resultSub');
    if (subEl) subEl.textContent = subline;
    const statsEl = document.getElementById('resultStats');
    if (statsEl) {
      statsEl.innerHTML = statsForCard.map((st) => `
        <div class="rs-box"><div class="rk">${escapeHtml(st.label)}</div><div class="rv" style="color:${st.color};">${escapeHtml(st.value)}</div></div>
      `).join('');
    }

    const activeSynergies = m === 'team3v3' ? (state.synergies?.player || []) : null;
    const winnerPluginIds = m === 'multi'
      ? (state.installedPluginIds?.[state.winner] || [])
      : (state.installedPluginIds?.player || []);
    const installedPlugins = winnerPluginIds
      .map(id => PLUGIN_MAP[id])
      .filter(Boolean);

    const pluginsBoxEl = document.getElementById('resultPluginsBox');
    if (pluginsBoxEl) {
      if (installedPlugins.length > 0) {
        const labelPrefix = m === 'multi'
          ? (p1Won ? '🔵 1P 장착 MCP 플러그인' : '🔴 2P 장착 MCP 플러그인')
          : '🔌 장착 MCP 플러그인';
        pluginsBoxEl.innerHTML = `
          <div class="rp-title">${labelPrefix}</div>
          <div class="rp-chips">
            ${installedPlugins.map((pl) =>
              `<span class="rp-chip" style="--plugin-col:${pl.color};border-color:${pl.color}99;color:${pl.glow};background:${pl.color}22;" title="${escapeHtml(pl.desc)}">${pl.icon} ${escapeHtml(pl.name)} <small>${escapeHtml(pl.badge)}</small></span>`
            ).join('')}
          </div>
        `;
        pluginsBoxEl.classList.remove('hidden');
      } else {
        pluginsBoxEl.classList.add('hidden');
        pluginsBoxEl.innerHTML = '';
      }
    }

    this.store.lastResultPayload = {
      modeLabel,
      headline,
      subline,
      winnerAgent: p1Won ? p.agent : e.agent,
      loserAgent: p1Won ? e.agent : p.agent,
      stats: statsForCard,
      isTourneyChampion,
      teamAgents: m === 'team3v3' ? state.teams.player.map(f => f.agent) : null,
      activeSynergies,
      installedPlugins: installedPlugins.length > 0 ? installedPlugins : null
    };

    if (!this.store.battleOutcomeRecorded && state.winner) {
      this.store.battleOutcomeRecorded = true;
      const recordedDifficulty = m === 'multi'
        ? null
        : (m === 'tournament' ? this._getCurrentAiDifficulty() : this.store.difficulty);
      const res = recordBattleOutcome({
        mode: m,
        winner: state.winner,
        battleState: state,
        difficulty: recordedDifficulty,
        isTourneyChampion,
        tourneyTotalTurns: isTourneyChampion ? this.store.tourney.totalTurns : null,
        tourneyRound: m === 'tournament' ? this.store.tourney.round : 0
      });
      this.store.saveData = res.save;
      if (res.newlyUnlocked?.length > 0) {
        this.hud.enqueueAchievementToasts(res.newlyUnlocked);
      }
    }

    this.modals.openResultModal();
  }
}
