import { TYPES, STATUSES, getTypeMultiplier } from '../data/types.js';
import { AGENT_MAP } from '../data/agents.js';
import {
  MAX_CP,
  PLUGIN_INSTALL_COST,
  PLUGINS,
  PLUGIN_MAP,
  canAttachPlugin,
  getEffectiveSkill,
  getInstalledPlugin
} from '../data/plugins.js';
import {
  GUARD_ACTION,
  canUseAction,
  getEffectiveSkillCost,
  getStat,
  getAliveBench,
  getMaxPluginsAllowed
} from '../engine/battleEngine.js';
import { audio } from '../audio/synthAudio.js';
import { escapeHtml, getThumbUrl, renderThumbImg } from './appStore.js';

const MAX_LOG_ENTRIES = 60;

function hasAttachablePluginSlot(state, side, actor) {
  const skills = actor?.agent?.skills;
  if (!Array.isArray(skills) || skills.length === 0) return false;
  const drafted = state?.pluginDrafts?.[side];
  const candidateIds = Array.isArray(drafted) && drafted.length > 0
    ? drafted
    : PLUGINS.map((pl) => pl.id);
  for (const pid of candidateIds) {
    for (let i = 0; i < skills.length; i++) {
      if (canAttachPlugin(actor, i, pid).ok) return true;
    }
  }
  return false;
}

export class BattleHudView {
  constructor(store, arena) {
    this.store = store;
    this.arena = arena;

    this._hudCache = {
      playerHud: null,
      enemyHud: null
    };
    this._cutinTimer = null;
    this._synergyBannerTimer = null;
    this._achievementToastQueue = [];
    this._achievementToastActive = false;
    this._achToastTimer = null;
  }

  resetHudCache() {
    this._hudCache.playerHud = null;
    this._hudCache.enemyHud = null;
  }

  // ==================== MODE STATUS BAR (WITH PLAYER + ENEMY SYNERGIES) ====================
  renderModeStatusBar() {
    const bar = document.getElementById('modeStatusBar');
    if (!bar) return;
    const m = this.store.mode;

    if (m === 'multi') {
      bar.classList.remove('hidden');
      bar.innerHTML = `
        <span>🔵 1P <strong>${this.store.multiScore.p1}</strong> : <strong>${this.store.multiScore.p2}</strong> 🔴 2P</span>
        <button type="button" class="score-reset-btn" id="btnReset2PScore" title="전적 초기화">↺</button>
      `;
      document.getElementById('btnReset2PScore')?.addEventListener('click', () => {
        audio.playClick();
        this.store.multiScore = { p1: 0, p2: 0 };
        this.renderModeStatusBar();
      });
    } else if (m === 'tournament') {
      bar.classList.remove('hidden');
      const r = this.store.tourney.round + 1;
      const buffs = [];
      if (this.store.tourney.maxHpBonusPct > 0) buffs.push(`💚HP+${this.store.tourney.maxHpBonusPct}%`);
      if (this.store.tourney.atkBonusPct > 0) buffs.push(`⚔️+${this.store.tourney.atkBonusPct}%`);
      if (this.store.tourney.prechargeCore || this.store.tourney.nextShield) buffs.push('🔌프리차지');
      const buffTxt = buffs.length ? ` · ${buffs.join(' ')}` : '';
      bar.innerHTML = `<span>🏆 ROUND ${r} / 5 ${r === 5 ? '· 👑 FINAL BOSS' : ''}${buffTxt}</span>`;
    } else if (m === 'team3v3') {
      bar.classList.remove('hidden');
      const pSyns = this.store.battleState?.synergies?.player || [];
      const eSyns = this.store.battleState?.synergies?.enemy || [];
      const pPills = pSyns.map((s) =>
        `<span class="mode-syn-pill syn-player" style="--syn-col:${s.color};border-color:${s.color}88;background:${s.color}22;color:${s.glow};" title="아군 시너지: ${escapeHtml(s.effectText)}">🔵 ${s.icon} ${escapeHtml(s.name)}</span>`
      ).join('');
      const ePills = eSyns.map((s) =>
        `<span class="mode-syn-pill syn-enemy" style="--syn-col:${s.color};border-color:#fb718588;background:rgba(244,63,94,0.18);color:#fecdd3;" title="적군 시너지: ${escapeHtml(s.effectText)}">🔴 ${s.icon} ${escapeHtml(s.name)}</span>`
      ).join('');
      bar.innerHTML = `<span>🔥 3 vs 3 팀 배틀 (상성 1.5x / 0.7x)</span>${pPills}${ePills}`;
    } else {
      bar.classList.add('hidden');
      bar.innerHTML = '';
    }
  }

  // ==================== FIGHTER HUD (DIFF / IN-PLACE PATCHING) ====================
  renderHud() {
    const state = this.store.battleState;
    if (!state) return;
    const isMulti = this.store.mode === 'multi';
    const turnBadge = document.getElementById('turnBadge');
    if (turnBadge) {
      const nextTurnTxt = `TURN ${String(state.turn).padStart(2, '0')}`;
      if (turnBadge.textContent !== nextTurnTxt) turnBadge.textContent = nextTurnTxt;
    }

    const p = state.fighters.player;
    const e = state.fighters.enemy;
    const pMorning = state.turn === 1 && p.agent.passive.id === 'morning_brief';
    const eMorning = state.turn === 1 && e.agent.passive.id === 'morning_brief';
    const pSpd = getStat(p, 'spd');
    const eSpd = getStat(e, 'spd');
    const pFaster = pMorning ? !eMorning : eMorning ? false : pSpd > eSpd;
    const eFaster = eMorning ? !pMorning : pMorning ? false : eSpd > pSpd;

    this._patchFighterHud(
      'playerHud',
      p,
      isMulti ? '🔵 1P' : '내 에이전트',
      isMulti && this.store.activeSide === 'player' && !state.winner,
      pFaster
    );
    this._patchFighterHud(
      'enemyHud',
      e,
      isMulti ? '🔴 2P' : (this.store.mode === 'tournament' && this.store.tourney.round === 4 ? '👑 FINAL BOSS' : '상대 AI'),
      isMulti && this.store.activeSide === 'enemy' && !state.winner,
      eFaster
    );
  }

  _patchFighterHud(elId, f, sideLabel, isActiveTurn = false, isFaster = false) {
    const el = document.getElementById(elId);
    if (!el) return;
    const state = this.store.battleState;
    const t = TYPES[f.agent.type];
    const hpPct = Math.max(0, Math.min(100, (f.hp / Math.max(1, f.maxHp)) * 100));
    const tkPct = Math.max(0, Math.min(100, (f.tk / Math.max(1, f.maxTk)) * 100));
    const hpColor = hpPct > 50 ? 'var(--hp-green)' : hpPct > 25 ? 'var(--hp-yellow)' : 'var(--hp-red)';

    el.classList.toggle('active-turn', isActiveTurn);
    el.classList.toggle('acting-now', this.store.actingSide === f.side);

    let cache = this._hudCache[elId];
    const isTeam3v3 = Boolean(state?.isTeam3v3);
    const needsRebuild = !cache || cache.agentId !== f.agent.id || cache.isTeam3v3 !== isTeam3v3 || !el.contains(cache.hpFill);

    if (needsRebuild) {
      const teamBallsShell = isTeam3v3
        ? `<div class="team-balls">${state.teams[f.side].map((m) =>
            `<span class="tball ${f.side === 'enemy' ? 'ai' : ''} ${m.hp <= 0 ? 'fainted' : ''}" title="${escapeHtml(m.agent.name)} (${m.hp}/${m.maxHp})"></span>`
          ).join('')}</div>`
        : '';

      el.innerHTML = `
        <div class="hud-head">
          ${renderThumbImg(f.agent, 'hud-portrait')}
          <div style="min-width:0;flex:1;">
            <div class="hud-name-row">
              <span class="hud-name">${escapeHtml(f.agent.name)}</span>
              <span class="hud-type" style="background:${t.color}28;color:${t.color};">${t.icon} ${t.name}</span>
              <span class="hud-spd" title="현재 스피드 (높을수록 선공)"></span>
              <span class="active-turn-tag hidden">▶ YOUR TURN</span>
              ${teamBallsShell}
            </div>
            <div class="hud-side"></div>
          </div>
        </div>
        <div class="bar-wrap">
          <div class="bar-label"><span>HP</span><span class="hud-hp-text"></span></div>
          <div class="bar-track">
            <div class="bar-trail" data-hp-pct="${hpPct}" style="width:${hpPct}%;"></div>
            <div class="bar-fill hud-hp-fill" style="width:${hpPct}%;background:${hpColor};"></div>
          </div>
        </div>
        <div class="bar-wrap">
          <div class="bar-label"><span style="color:#7dd3fc;">TK (토큰)</span><span class="hud-tk-text" style="color:#7dd3fc;"></span></div>
          <div class="bar-track tk">
            <div class="bar-fill tk hud-tk-fill" style="width:${tkPct}%;"></div>
          </div>
        </div>
        <div class="cp-row" title="컴퓨트 포인트 (2 CP 달성 시 스킬 플러그인 핫플러그 장착 가능)">
          <span class="cp-label">⚡ CP</span>
          <div class="cp-pips">
            <span class="cp-pip"></span>
            <span class="cp-pip"></span>
            <span class="cp-pip"></span>
          </div>
          <span class="cp-count">0/${MAX_CP}</span>
        </div>
        <div class="hud-plugins-row hidden"></div>
        <div class="status-row"></div>
      `;

      cache = {
        agentId: f.agent.id,
        isTeam3v3,
        spdEl: el.querySelector('.hud-spd'),
        turnTagEl: el.querySelector('.active-turn-tag'),
        sideEl: el.querySelector('.hud-side'),
        hpTextEl: el.querySelector('.hud-hp-text'),
        hpTrailEl: el.querySelector('.bar-trail'),
        hpFillEl: el.querySelector('.hud-hp-fill'),
        tkTextEl: el.querySelector('.hud-tk-text'),
        tkFillEl: el.querySelector('.hud-tk-fill'),
        cpRowEl: el.querySelector('.cp-row'),
        cpPipEls: Array.from(el.querySelectorAll('.cp-pip')),
        cpCountEl: el.querySelector('.cp-count'),
        pluginsRowEl: el.querySelector('.hud-plugins-row'),
        statusRowEl: el.querySelector('.status-row'),
        ballEls: isTeam3v3 ? Array.from(el.querySelectorAll('.team-balls .tball')) : [],
        lastPluginsHtml: '',
        lastBadgesHtml: ''
      };
      this._hudCache[elId] = cache;
    }

    // Patch dynamic fields cleanly in place
    const curSpd = getStat(f, 'spd');
    const spdStateCls = curSpd > f.baseSpd ? 'buffed' : curSpd < f.baseSpd ? 'debuffed' : '';
    const spdArrow = curSpd > f.baseSpd ? ' ↑' : curSpd < f.baseSpd ? ' ↓' : '';
    const nextSpdClass = `hud-spd ${isFaster ? 'faster' : ''} ${spdStateCls}`.trim();
    const nextSpdText = `${isFaster ? '⚡선공 ' : ''}SPD ${curSpd}${spdArrow}`;
    if (cache.spdEl.className !== nextSpdClass) cache.spdEl.className = nextSpdClass;
    if (cache.spdEl.textContent !== nextSpdText) cache.spdEl.textContent = nextSpdText;

    const nextTurnTagClass = isActiveTurn
      ? `active-turn-tag ${f.side === 'player' ? 'p1' : 'p2'}`
      : 'active-turn-tag hidden';
    if (cache.turnTagEl.className !== nextTurnTagClass) cache.turnTagEl.className = nextTurnTagClass;

    const nextSideText = `${sideLabel} · 패시브: ${f.agent.passive.name}`;
    if (cache.sideEl.textContent !== nextSideText) cache.sideEl.textContent = nextSideText;

    const nextHpText = `${f.hp} / ${f.maxHp}`;
    if (cache.hpTextEl.textContent !== nextHpText) cache.hpTextEl.textContent = nextHpText;
    cache.hpFillEl.style.width = `${hpPct}%`;
    cache.hpFillEl.style.background = hpColor;

    const prevHpPct = Number(cache.hpTrailEl.dataset.hpPct);
    if (!Number.isFinite(prevHpPct) || Math.abs(prevHpPct - hpPct) > 0.01) {
      cache.hpTrailEl.dataset.hpPct = String(hpPct);
      requestAnimationFrame(() => {
        if (cache.hpTrailEl) cache.hpTrailEl.style.width = `${hpPct}%`;
      });
    }

    const nextTkText = `${f.tk} / ${f.maxTk}`;
    if (cache.tkTextEl.textContent !== nextTkText) cache.tkTextEl.textContent = nextTkText;
    cache.tkFillEl.style.width = `${tkPct}%`;

    // Patch CP 3-pip micro-gauge in place
    if (cache.cpRowEl && cache.cpCountEl) {
      const cp = Math.max(0, Math.min(MAX_CP, Number(state?.cp?.[f.side]) || 0));
      const installs = Number(state?.pluginsInstalledCount?.[f.side]) || 0;
      const maxInstalls = getMaxPluginsAllowed(state);
      const cpReady = cp >= PLUGIN_INSTALL_COST && installs < maxInstalls;
      cache.cpRowEl.classList.toggle('cp-ready', cpReady);
      for (let i = 0; i < cache.cpPipEls.length; i++) {
        cache.cpPipEls[i].classList.toggle('filled', i < cp);
      }
      const nextCpText = `${cp}/${MAX_CP}`;
      if (cache.cpCountEl.textContent !== nextCpText) cache.cpCountEl.textContent = nextCpText;
    }

    // Patch persistent installed MCP plugin badges in place (both player & enemy HUD)
    if (cache.pluginsRowEl) {
      const installedEntries = Object.entries(f.plugins || {});
      const pluginChips = [];
      for (const [skillIdxStr, pluginId] of installedEntries) {
        const plugin = PLUGIN_MAP[pluginId];
        if (!plugin) continue;
        const skillIdx = Number(skillIdxStr);
        const skill = f.agent?.skills?.[skillIdx];
        const skillName = skill?.name || `스킬 ${skillIdx + 1}`;
        const tip = `【${skillName}】 · ${plugin.name}: ${plugin.desc}`;
        pluginChips.push(
          `<span class="hud-plugin-chip" style="--plugin-col:${plugin.color};border-color:${plugin.color}99;color:${plugin.glow};background:${plugin.color}22;" title="${escapeHtml(tip)}">${escapeHtml(plugin.badge)}</span>`
        );
      }
      const pluginsHtml = pluginChips.join('');
      cache.pluginsRowEl.classList.toggle('hidden', pluginChips.length === 0);
      if (cache.lastPluginsHtml !== pluginsHtml) {
        cache.lastPluginsHtml = pluginsHtml;
        cache.pluginsRowEl.innerHTML = pluginsHtml;
      }
    }

    // Patch bench pips in place
    if (isTeam3v3 && cache.ballEls.length > 0) {
      const team = state.teams[f.side];
      team.forEach((m, idx) => {
        const ball = cache.ballEls[idx];
        if (!ball) return;
        ball.classList.toggle('fainted', m.hp <= 0);
        const title = `${m.agent.name} (${m.hp}/${m.maxHp})`;
        if (ball.title !== title) ball.title = title;
      });
    }

    // Patch status & stat-buff chips only when changed
    const badges = [];
    if (f.approval) badges.push('<span class="st-badge" style="color:#38bdf8;border-color:#38bdf8;">🛡️ 승인 대기</span>');
    if (f.guarding) badges.push('<span class="st-badge" style="color:#67e8f9;border-color:#00f0ff;">🛡️ 방어 태세</span>');
    if (f.guardCounterReady) badges.push('<span class="st-badge guard-counter-badge">🔥 반격 +15%</span>');
    if (f.debuff) {
      const st = STATUSES[f.debuff.id];
      badges.push(`<span class="st-badge" style="color:${st.color};border-color:${st.color};">${st.icon} ${st.name} (${f.debuff.turns}턴)</span>`);
    }
    if (f.nextBoost > 1) badges.push('<span class="st-badge" style="color:#fde047;">⚡ 화력 충전</span>');
    if (f.devinAtkBonus > 0) badges.push(`<span class="st-badge" style="color:#fb923c;">ATK +${f.devinAtkBonus}%</span>`);
    for (const stat of ['atk', 'def', 'spd']) {
      const base = stat === 'atk' ? f.baseAtk : stat === 'def' ? f.baseDef : f.baseSpd;
      const cur = getStat(f, stat);
      if (cur > base) badges.push(`<span class="st-badge" style="color:#4ade80;">${stat.toUpperCase()} ↑</span>`);
      else if (cur < base) badges.push(`<span class="st-badge" style="color:#f87171;">${stat.toUpperCase()} ↓</span>`);
    }
    const badgesHtml = badges.join('');
    if (cache.lastBadgesHtml !== badgesHtml) {
      cache.lastBadgesHtml = badgesHtml;
      cache.statusRowEl.innerHTML = badgesHtml;
    }
  }

  // ==================== COMMAND DOCK ====================
  renderCommands(onAction) {
    const state = this.store.battleState;
    if (!state) return;
    const isMulti = this.store.mode === 'multi';
    const side = isMulti ? (this.store.activeSide || 'player') : 'player';
    const oppSide = side === 'player' ? 'enemy' : 'player';
    const p = state.fighters[side];
    const e = state.fighters[oppSide];
    const dock = document.getElementById('commandDock');
    const banner = document.getElementById('dockTurnBanner');
    const grid = document.getElementById('skillGrid');
    const tooltip = document.getElementById('skillTooltip');

    if (dock) {
      dock.classList.toggle('dock-p1', side === 'player');
      dock.classList.toggle('dock-p2', side === 'enemy');
    }

    if (banner) {
      if (isMulti) {
        banner.classList.remove('hidden');
        banner.className = `dock-turn-banner ${side === 'player' ? 'p1' : 'p2'}`;
        banner.innerHTML = `
          <span>${side === 'player' ? '🔵 1P TURN' : '🔴 2P TURN'} · ${escapeHtml(p.agent.name)}</span>
          <span>토큰 ${p.tk}/${p.maxTk} TK · ⚡ CP ${state.cp?.[side] || 0}/${MAX_CP}</span>
        `;
      } else {
        banner.classList.add('hidden');
      }
    }

    const isP2Turn = isMulti && side === 'enemy';
    const keyCaps = isP2Turn ? ['U', 'I', 'O', 'P'] : ['1', '2', '3', '4'];
    const guardCap = isP2Turn ? '[' : '5';
    const pluginCap = isP2Turn ? ']' : 'P';

    if (tooltip) {
      tooltip.textContent = isP2Turn
        ? '🔴 2P 차례: 스킬에 마우스를 올리거나 키보드 U·I·O·P·[·] 로 즉시 사용할 수 있습니다.'
        : '스킬에 마우스를 올리거나 키보드 1~5·P(플러그인)로 즉시 사용할 수 있습니다.';
    }

    if (grid) {
      grid.innerHTML = p.agent.skills.map((baseSkill, idx) => {
        const eff = getEffectiveSkill(p, idx) || baseSkill;
        const plugin = getInstalledPlugin(p, idx);
        const check = canUseAction(p, eff);
        const cost = getEffectiveSkillCost(p, eff);
        const effectiveCopySkill = eff.kind === 'copy' ? e.lastAttackSkill : null;
        const effType = effectiveCopySkill ? effectiveCopySkill.type : eff.type;
        const st = TYPES[effType] || TYPES[p.agent.type];
        const mult = (eff.kind === 'attack' || eff.kind === 'copy')
          ? getTypeMultiplier(effType, e.agent.type, state.isTeam3v3)
          : 1.0;
        const isStab = (eff.kind === 'attack' || eff.kind === 'copy') && effType === p.agent.type;
        const effHtml = mult > 1
          ? `<span class="eff-badge eff-super">${mult}x 굉장!</span>`
          : mult < 1
            ? `<span class="eff-badge eff-weak">${mult}x 별로</span>`
            : isStab
              ? '<span class="eff-badge eff-stab">자속 1.15x</span>'
              : '';
        const prioTag = (eff.priority || 0) >= 1
          ? `<span class="eff-badge eff-prio">⚡ 선제 +${eff.priority}</span>`
          : '';
        const hitsCount = eff.hits || 1;
        const powText = eff.kind === 'support'
          ? '보조/버프'
          : eff.kind === 'copy'
            ? (effectiveCopySkill ? `복제: ${escapeHtml(effectiveCopySkill.name.replace(/^\[복제\]\s*/, ''))}` : '복제 · 위력 65')
            : (hitsCount > 1 ? `위력 ${hitsCount}×${eff.power}` : `위력 ${eff.power}`);
        const chargeTag = plugin?.id === 'prompt_cache' && cost === 0 && eff.chargeTk > 0
          ? `<span class="eff-badge eff-stab">+${eff.chargeTk} TK</span>`
          : '';
        let pluginChip = '';
        if (plugin) {
          const isMirror = plugin.id === 'mirror_sandbox';
          const maxUses = plugin.effects?.maxUses || 2;
          const used = isMirror ? (Number(p.pluginUses?.[idx]) || 0) : 0;
          const left = isMirror ? Math.max(0, maxUses - used) : null;
          const badgeLabel = isMirror ? `${plugin.badge} ${left}/${maxUses}` : plugin.badge;
          const depletedCls = isMirror && left === 0 ? ' depleted' : '';
          pluginChip = `<span class="sb-plugin-chip${depletedCls}" style="border-color:${plugin.color}99;color:${plugin.glow};background:${plugin.color}24;">${escapeHtml(badgeLabel)}</span>`;
        }
        const ultReady = check.ok && eff.intensity === 'ultimate' ? ' ult-ready' : '';
        const hasPluginCls = plugin ? ' has-plugin' : '';
        const inlineStyle = `border-left-color:${st.color};${plugin ? `--plugin-col:${plugin.color};` : ''}`;
        return `
          <button type="button" class="skill-btn${ultReady}${hasPluginCls}" data-idx="${idx}" data-color="${st.color}" style="${inlineStyle}" ${check.ok ? '' : 'disabled'}>
            <div class="sb-top">
              <span class="sb-name">${st.icon} ${escapeHtml(eff.name)} <kbd class="kbd-hint">${keyCaps[idx]}</kbd></span>
              ${pluginChip}
              <span class="sb-cost ${cost === 0 ? 'free' : ''}">${cost === 0 ? '0 TK' : cost + ' TK'}</span>
            </div>
            <div class="sb-meta">
              <span>${powText}</span>
              ${effHtml}
              ${prioTag}
              ${chargeTag}
              ${!check.ok ? `<span style="color:#fca5a5;font-weight:700;">${escapeHtml(check.reason)}</span>` : ''}
            </div>
            <div class="sb-mobile-desc">${escapeHtml(eff.desc)}${plugin ? ` · 🔌 ${escapeHtml(plugin.name)}: ${escapeHtml(plugin.desc)}` : ''}</div>
          </button>
        `;
      }).join('');

      grid.querySelectorAll('.skill-btn').forEach((btn) => {
        const idx = Number(btn.dataset.idx);
        const eff = getEffectiveSkill(p, idx) || p.agent.skills[idx];
        const plugin = getInstalledPlugin(p, idx);
        btn.addEventListener('mouseenter', () => {
          if (tooltip) {
            tooltip.textContent = plugin
              ? `[${eff.name} · ${plugin.badge}] ${eff.desc} | 🔌 ${plugin.name}: ${plugin.desc}`
              : `[${eff.name}] ${eff.desc}`;
          }
        });
        btn.addEventListener('click', () => {
          if (this.store.busy) return;
          onAction?.(eff);
        });
      });
    }

    const guardCheck = canUseAction(p, GUARD_ACTION);
    const guardBtn = document.getElementById('btnGuard');
    if (guardBtn) {
      guardBtn.disabled = !guardCheck.ok;
      const guardTitle = guardBtn.querySelector('.guard-title');
      const guardSub = guardBtn.querySelector('.guard-sub');
      if (guardTitle) guardTitle.innerHTML = `🛡️ 방어 &amp; 충전 <kbd class="kbd-hint">${guardCap}</kbd>`;
      if (guardSub) guardSub.textContent = isMulti ? '피해 -40% · +25 TK · 반격' : '선제 +2 · 피해 -40% · +25 TK';
      guardBtn.onmouseenter = () => {
        if (tooltip) tooltip.textContent = guardCheck.ok ? GUARD_ACTION.desc : `사용 불가: ${guardCheck.reason}`;
      };
    }

    // v4.0 MCP Plugin Hot-Plug Button
    const pluginBtn = document.getElementById('btnPlugin');
    const pluginSub = document.getElementById('btnPluginSub');
    if (pluginBtn) {
      const cp = Number(state.cp?.[side]) || 0;
      const installed = Number(state.pluginsInstalledCount?.[side]) || 0;
      const maxAllowed = getMaxPluginsAllowed(state);
      const canAttachAny = hasAttachablePluginSlot(state, side, p);
      const pluginTitle = pluginBtn.querySelector('.guard-title');
      if (pluginTitle) {
        pluginTitle.innerHTML = `🔌 플러그인 <kbd class="kbd-hint">${pluginCap}</kbd>`;
      }
      if (installed >= maxAllowed) {
        pluginBtn.disabled = true;
        pluginBtn.classList.remove('plugin-ready');
        if (pluginSub) pluginSub.textContent = `장착 완료 (${installed}/${maxAllowed})`;
      } else if (cp >= PLUGIN_INSTALL_COST && !canAttachAny) {
        pluginBtn.disabled = true;
        pluginBtn.classList.remove('plugin-ready');
        if (pluginSub) pluginSub.textContent = '장착 불가 (교체 필요)';
      } else if (cp >= PLUGIN_INSTALL_COST) {
        pluginBtn.disabled = false;
        pluginBtn.classList.add('plugin-ready');
        if (pluginSub) pluginSub.textContent = `⚡ 장착 가능! (${installed}/${maxAllowed})`;
      } else {
        pluginBtn.disabled = true;
        pluginBtn.classList.remove('plugin-ready');
        if (pluginSub) pluginSub.textContent = `⚡ ${cp}/${PLUGIN_INSTALL_COST} 충전 (${installed}/${maxAllowed})`;
      }
      pluginBtn.onmouseenter = () => {
        if (tooltip) {
          tooltip.textContent = installed >= maxAllowed
            ? `이번 전투의 MCP 플러그인 최대 장착 한도(${maxAllowed}회)에 도달했습니다.`
            : cp >= PLUGIN_INSTALL_COST && !canAttachAny
              ? '현재 출전 에이전트의 남은 스킬 슬롯에 호환되는 플러그인이 없습니다. 다른 에이전트로 교체해 보세요.'
              : cp >= PLUGIN_INSTALL_COST
                ? `⚡ ${PLUGIN_INSTALL_COST} CP 소모 (턴 소모 없음!) — 3택1 MCP 플러그인을 내 스킬에 즉시 핫플러그 장착합니다.`
                : `⚡ CP ${PLUGIN_INSTALL_COST}칸 도달 시 턴 소모 없이 스킬을 영구 강화하는 MCP 플러그인을 장착할 수 있습니다. (현재 ${cp}/${PLUGIN_INSTALL_COST})`;
        }
      };
    }

    if (this.store.mode === 'team3v3') {
      const swBtn = document.getElementById('btnSwitch');
      if (swBtn) {
        const benchCount = getAliveBench(state, 'player').length;
        swBtn.disabled = benchCount === 0;
        const sub = swBtn.querySelector('.guard-sub');
        if (sub) sub.textContent = `벤치 ${benchCount}체 대기`;
      }
    }
  }

  setDockLocked(locked) {
    document.getElementById('commandDock')?.classList.toggle('locked', locked);
  }

  setCaption(msg) {
    const el = document.getElementById('captionBar');
    if (el) el.textContent = msg;
  }

  // ==================== BATTLE LOG (APPEND/PREPEND NODE, CAPPED AT 60) ====================
  clearLogs() {
    this.store.logs = [];
    const el = document.getElementById('battleLog');
    if (el) {
      el.innerHTML = '';
      el.classList.add('hidden');
    }
    document.getElementById('btnLogToggle')?.classList.remove('active');
  }

  addLog(msg) {
    const turnTag = this.store.battleState ? `[T${this.store.battleState.turn}] ` : '';
    const line = `${turnTag}${msg}`;
    this.store.logs.unshift(line);
    if (this.store.logs.length > MAX_LOG_ENTRIES) {
      this.store.logs.length = MAX_LOG_ENTRIES;
    }

    const el = document.getElementById('battleLog');
    if (!el) return;
    const entry = document.createElement('div');
    entry.className = 'log-entry';
    entry.textContent = line;
    el.prepend(entry);
    while (el.childElementCount > MAX_LOG_ENTRIES) {
      el.lastElementChild?.remove();
    }
  }

  // ==================== ACTION CALLOUT & LAST-ACTION STRIP ====================
  showActionCallout(side, orderText, agent, action, { isCounter = false } = {}) {
    this.store.actingSide = side;
    this.store.calloutResults = [];
    const el = document.getElementById('actionCallout');
    if (!el) return;
    const isEnemy = side === 'enemy';
    const sideTag = this.store.mode === 'multi'
      ? (isEnemy ? '🔴 2P' : '🔵 1P')
      : (isEnemy ? '🔴 상대' : '🔵 내 팀');
    const stIcon = action.kind === 'guard'
      ? '🛡️'
      : action.kind === 'switch'
        ? '🔄'
        : (TYPES[action.type]?.icon || TYPES[agent.type]?.icon || '⚡');

    el.className = `action-callout ${isEnemy ? 'side-enemy' : 'side-player'}`;
    const acOrder = document.getElementById('acOrder');
    const acActor = document.getElementById('acActor');
    const acSkill = document.getElementById('acSkill');
    const acResult = document.getElementById('acResult');
    if (acOrder) {
      acOrder.textContent = isCounter && !String(orderText).includes('반격')
        ? `${orderText} · 🔥 반격`
        : orderText;
      acOrder.classList.toggle('is-counter', Boolean(isCounter));
    }
    if (acActor) acActor.textContent = `${sideTag} ${agent.name}`;
    const badgeTag = action?.plugin?.badge
      ? ` [${action.plugin.badge}]`
      : (action?.pluginId && PLUGIN_MAP[action.pluginId] ? ` [${PLUGIN_MAP[action.pluginId].badge}]` : '');
    if (acSkill) acSkill.textContent = `${stIcon} 【${action.name}】${badgeTag}`;
    if (acResult) {
      acResult.textContent = action.kind === 'switch'
        ? '벤치 에이전트 투입 중...'
        : action.kind === 'guard'
          ? '방어 태세 전개 중...'
          : '스킬 시전 중...';
    }

    document.getElementById('captionBar')?.classList.add('hidden');
    document.getElementById('lastActionStrip')?.classList.add('hidden');
    el.classList.remove('hidden');
    this.renderHud();
  }

  updateActionCalloutSkill(agent, skill) {
    const acSkillEl = document.getElementById('acSkill');
    if (acSkillEl && skill?.name) {
      const stIcon = TYPES[skill.type]?.icon || TYPES[agent?.type]?.icon || '⚡';
      const badgeTag = skill?.plugin?.badge
        ? ` [${skill.plugin.badge}]`
        : (skill?.pluginId && PLUGIN_MAP[skill.pluginId] ? ` [${PLUGIN_MAP[skill.pluginId].badge}]` : '');
      acSkillEl.textContent = `${stIcon} 【${skill.name}】${badgeTag}`;
    }
  }

  appendActionCalloutResult(part) {
    if (!part) return;
    if (!this.store.calloutResults.includes(part)) this.store.calloutResults.push(part);
    const el = document.getElementById('acResult');
    if (el) el.textContent = this.store.calloutResults.slice(0, 3).join(' · ');
  }

  hideActionCallout() {
    this.store.actingSide = null;
    document.getElementById('actionCallout')?.classList.add('hidden');
    document.getElementById('captionBar')?.classList.remove('hidden');
    const strip = document.getElementById('lastActionStrip');
    if (strip && strip.innerHTML.trim()) strip.classList.remove('hidden');
    document.getElementById('playerHud')?.classList.remove('acting-now');
    document.getElementById('enemyHud')?.classList.remove('acting-now');
  }

  setLastActionSummary(html) {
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

  formatActionSummaryChip(side, agentName, act, evs) {
    const dot = side === 'enemy' ? '🔴' : '🔵';
    const dmgEv = evs.find(e => e.type === 'DAMAGE');
    const swEv = evs.find(e => e.type === 'SWITCH');
    const missEv = evs.find(e => e.type === 'MISS');
    const brkEv = evs.find(e => e.type === 'SHIELD_BREAK');
    const healEv = evs.find(e => e.type === 'HEAL');
    let outcome = '';
    if (swEv) outcome = `→ ${escapeHtml(swEv.agent.name)}`;
    else if (dmgEv) outcome = `(-${dmgEv.totalDamage}${dmgEv.typeMult > 1 ? ' 굉장!' : dmgEv.typeMult < 1 ? ' 별로' : ''})`;
    else if (brkEv) outcome = '(방어막 차단)';
    else if (missEv) outcome = '(빗나감)';
    else if (act.kind === 'guard') outcome = '(방어 +25TK)';
    else if (healEv) outcome = `(+${healEv.amount}HP)`;
    else outcome = '(보조)';
    return `${dot} <strong>${escapeHtml(agentName)}</strong> 【${escapeHtml(act.name)}】 ${outcome}`;
  }

  // ==================== FLOATING FX POPUPS, CUT-IN, BANNERS, TOASTS ====================
  clearFxOverlay() {
    const overlay = document.getElementById('fxOverlay');
    if (overlay) overlay.innerHTML = '';
  }

  _getSafePopupBounds() {
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 800;
    const topBar = document.querySelector('#battleScreen .battle-top');
    const dock = document.getElementById('commandDock');
    const topRect = topBar ? topBar.getBoundingClientRect() : null;
    const dockRect = dock ? dock.getBoundingClientRect() : null;

    const minY = Math.max(110, Math.min(h * 0.45, (topRect?.bottom || 120) + 18));
    const maxY = Math.max(minY + 48, Math.min(h - 160, (dockRect?.top || (h - 190)) - 22));
    return { w, h, minY, maxY };
  }

  spawnQuoteBubble(side, quote) {
    if (!this.store.battleState) return;
    const overlay = document.getElementById('fxOverlay');
    if (!overlay) return;
    const pt = this.arena.projectToScreen(side, 'top');
    const { w, minY, maxY } = this._getSafePopupBounds();
    const div = document.createElement('div');
    div.className = 'quote-bubble';
    const padX = Math.min(150, Math.max(96, w * 0.28));
    const safeMinY = Math.max(minY + 56, w <= 860 ? 270 : 210);
    const clampedX = Math.max(padX, Math.min(w - padX, pt.x));
    const clampedY = Math.max(safeMinY, Math.min(maxY, pt.y - 14));
    div.style.left = `${clampedX}px`;
    div.style.top = `${clampedY}px`;
    div.textContent = `“${quote}”`;
    overlay.appendChild(div);
    setTimeout(() => div.remove(), 1700);
  }

  spawnDamagePopup(side, totalDamage, { crit = false, typeMult = 1.0, isCounter = false } = {}) {
    const pCls = crit ? 'crit' : typeMult > 1 ? 'super' : typeMult < 1 ? 'weak' : 'normal';
    const sub = crit ? 'CRITICAL!' : typeMult > 1 ? '효과 굉장!' : typeMult < 1 ? '효과 별로' : '';
    const counterPrefix = isCounter ? 'COUNTER!' : '';
    const displaySub = [sub, counterPrefix].filter(Boolean).join(' · ');

    if (!this.store.battleState) return { pCls, sub: displaySub };
    const overlay = document.getElementById('fxOverlay');
    if (!overlay) return { pCls, sub: displaySub };

    const pt = this.arena.projectToScreen(side, 'top');
    const { w, minY, maxY } = this._getSafePopupBounds();
    const div = document.createElement('div');
    div.className = `dmg-popup ${pCls}`;
    const clampedX = Math.max(70, Math.min(w - 70, pt.x + (Math.random() - 0.5) * 24));
    const clampedY = Math.max(minY, Math.min(maxY, pt.y));
    div.style.left = `${clampedX}px`;
    div.style.top = `${clampedY}px`;
    const counterBadge = isCounter ? '<span class="dmg-counter-tag">🔥 COUNTER!</span><br/>' : '';
    div.innerHTML = `${counterBadge}${escapeHtml(`-${totalDamage}`)}${sub ? `<span class="sub-tag">${escapeHtml(sub)}</span>` : ''}`;
    overlay.appendChild(div);
    setTimeout(() => div.remove(), 1100);
    return { pCls, sub: displaySub };
  }

  spawnPopup(side, text, cls = 'normal', subText = '') {
    if (!this.store.battleState) return;
    const overlay = document.getElementById('fxOverlay');
    if (!overlay) return;
    const pt = this.arena.projectToScreen(side, 'top');
    const { w, minY, maxY } = this._getSafePopupBounds();
    const div = document.createElement('div');
    div.className = `dmg-popup ${cls}`;
    const clampedX = Math.max(70, Math.min(w - 70, pt.x + (Math.random() - 0.5) * 24));
    const clampedY = Math.max(minY, Math.min(maxY, pt.y));
    div.style.left = `${clampedX}px`;
    div.style.top = `${clampedY}px`;
    div.innerHTML = `${escapeHtml(text)}${subText ? `<span class="sub-tag">${escapeHtml(subText)}</span>` : ''}`;
    overlay.appendChild(div);
    setTimeout(() => div.remove(), 1100);
  }

  clearCutin() {
    if (this._cutinTimer) {
      clearTimeout(this._cutinTimer);
      this._cutinTimer = null;
    }
    document.getElementById('ultCutin')?.classList.add('hidden');
  }

  showUltimateCutin(agent, skillName) {
    this.clearCutin();
    const el = document.getElementById('ultCutin');
    if (!el || !agent) return;
    const portrait = document.getElementById('cutinPortrait');
    if (portrait) {
      portrait.onerror = () => {
        portrait.onerror = null;
        portrait.src = agent.img;
      };
      portrait.src = getThumbUrl(agent);
      portrait.alt = agent.name;
    }
    const agentEl = document.getElementById('cutinAgent');
    const skillEl = document.getElementById('cutinSkill');
    if (agentEl) agentEl.textContent = `${agent.name} (${agent.en}) — ULTIMATE`;
    if (skillEl) skillEl.textContent = skillName;
    el.classList.remove('hidden');
    const stripe = el.querySelector('.cutin-stripe');
    const durMs = Math.max(680, Math.round(900 / this.store.speedMult));
    if (stripe) {
      stripe.style.animation = 'none';
      stripe.offsetHeight;
      stripe.style.animation = `cutinSlide ${durMs}ms cubic-bezier(0.22, 1, 0.36, 1) forwards`;
    }
    this._cutinTimer = setTimeout(() => {
      el.classList.add('hidden');
      this._cutinTimer = null;
    }, durMs + 20);
  }

  clearSynergyBanner() {
    if (this._synergyBannerTimer) {
      clearTimeout(this._synergyBannerTimer);
      this._synergyBannerTimer = null;
    }
    document.getElementById('synergyBanner')?.classList.add('hidden');
  }

  showSynergyBanner(side, synergy, matchedIds = []) {
    this.clearSynergyBanner();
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
        .map(a => `<span class="syn-member-pill">${renderThumbImg(a)}<span>${escapeHtml(a.name)}</span></span>`)
        .join('');
    }

    banner.classList.remove('hidden');
    const sp = this.store.speedMult || 1;
    const durMs = Math.max(950, Math.round(1350 / sp));
    this._synergyBannerTimer = setTimeout(() => {
      banner.classList.add('hidden');
      this._synergyBannerTimer = null;
    }, durMs);
  }

  enqueueAchievementToasts(newlyUnlocked) {
    if (!Array.isArray(newlyUnlocked) || newlyUnlocked.length === 0) return;
    this._achievementToastQueue.push(...newlyUnlocked);
    if (!this._achievementToastActive) {
      this._drainAchievementToastQueue();
    }
  }

  _drainAchievementToastQueue() {
    if (this._achievementToastQueue.length === 0) {
      this._achievementToastActive = false;
      return;
    }
    this._achievementToastActive = true;
    const ach = this._achievementToastQueue.shift();
    const toast = document.getElementById('achievementToast');
    const iconEl = document.getElementById('achToastIcon');
    const titleEl = document.getElementById('achToastTitle');
    const descEl = document.getElementById('achToastDesc');
    if (!toast) {
      this._achievementToastActive = false;
      return;
    }
    if (iconEl) iconEl.textContent = ach.icon || '🏆';
    if (titleEl) titleEl.textContent = ach.name || '';
    if (descEl) descEl.textContent = ach.desc || '';
    toast.classList.remove('hidden');

    if (this._achToastTimer) clearTimeout(this._achToastTimer);
    this._achToastTimer = setTimeout(() => {
      toast.classList.add('hidden');
      this._achToastTimer = setTimeout(() => {
        this._achToastTimer = null;
        this._drainAchievementToastQueue();
      }, 220);
    }, 2600);
  }
}
