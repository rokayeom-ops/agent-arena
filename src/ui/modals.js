import { TYPES, getTypeMultiplier } from '../data/types.js';
import { AGENTS, AGENT_MAP } from '../data/agents.js';
import { AGENT_FLAVOR } from '../data/flavor.js';
import { SYNERGIES, getAgentSynergies } from '../data/synergies.js';
import { ACHIEVEMENTS } from '../data/achievements.js';
import {
  PLUGINS,
  PLUGIN_MAP,
  MAX_CP,
  PLUGIN_INSTALL_COST,
  canAttachPlugin,
  getPluginPreviewDiff,
  getInstalledPlugin,
  getEffectiveSkill
} from '../data/plugins.js';
import {
  loadSave,
  resetSave,
  getCodexSummary,
  getTutorialSeen,
  setTutorialSeen,
  exportSaveJson,
  importSaveJson
} from '../engine/storage.js';
import {
  getAliveBench,
  ensurePluginDraft,
  getMaxPluginsAllowed,
  getEffectiveSkillCost
} from '../engine/battleEngine.js';
import { audio } from '../audio/synthAudio.js';
import { downloadShareCard, copyResultText } from './shareCard.js';
import { escapeHtml, renderThumbImg } from './appStore.js';

const ALL_MODAL_IDS = [
  'battleMenuModal',
  'switchModal',
  'pluginModal',
  'resultModal',
  'tutorialModal',
  'audioModal',
  'typeModal',
  'codexModal'
];

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(',');

export class ModalsController {
  constructor(store, callbacks = {}) {
    this.store = store;
    this.callbacks = callbacks;

    this._modalMeta = new Map(); // modalId -> { prevFocus, locked, onClose }
    this._pluginModalState = null;
    this._codexResetTimer = null;
    this._saveNoteTimer = null;
    this._copyResultTimer = null;

    this._bindModalEvents();
    this._setupFocusTrap();
  }

  _getFocusableElements(container) {
    if (!container) return [];
    const nodes = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR));
    return nodes.filter((el) => {
      if (el.closest('.hidden')) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      return true;
    });
  }

  _setupFocusTrap() {
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const activeId = this.store.activeModal;
      if (!activeId) return;
      const modal = document.getElementById(activeId);
      if (!modal || modal.classList.contains('hidden')) return;

      const focusables = this._getFocusableElements(modal);
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const current = document.activeElement;

      if (e.shiftKey) {
        if (current === first || !modal.contains(current)) {
          e.preventDefault();
          last.focus();
        }
      } else if (current === last || !modal.contains(current)) {
        e.preventDefault();
        first.focus();
      }
    });
  }

  isAnyModalOpen() {
    return ALL_MODAL_IDS.some((id) => {
      const el = document.getElementById(id);
      return el && !el.classList.contains('hidden');
    });
  }

  openModal(modalId, { triggerEl = null, locked = false, onClose = null } = {}) {
    const modal = document.getElementById(modalId);
    if (!modal) return;

    const prevEl = triggerEl || document.activeElement;
    const prevFocus = prevEl && !modal.contains(prevEl) ? prevEl : null;

    this._modalMeta.set(modalId, { prevFocus, locked: Boolean(locked), onClose });
    this.store.activeModal = modalId;
    modal.classList.remove('hidden');

    requestAnimationFrame(() => {
      if (modal.classList.contains('hidden')) return;
      const focusables = this._getFocusableElements(modal);
      if (focusables.length > 0) {
        focusables[0].focus({ preventScroll: true });
      } else {
        const card = modal.querySelector('.modal-card') || modal;
        if (!card.hasAttribute('tabindex')) card.setAttribute('tabindex', '-1');
        card.focus({ preventScroll: true });
      }
    });
  }

  closeModal(modalId, { force = false, restoreFocus = true } = {}) {
    const modal = document.getElementById(modalId);
    if (!modal) return false;

    const meta = this._modalMeta.get(modalId);
    if (meta?.locked && !force) return false;

    const wasVisible = !modal.classList.contains('hidden');
    modal.classList.add('hidden');
    this._modalMeta.delete(modalId);

    if (this.store.activeModal === modalId) {
      const openRemaining = ALL_MODAL_IDS.find((id) => {
        const el = document.getElementById(id);
        return el && !el.classList.contains('hidden');
      });
      this.store.activeModal = openRemaining || null;
    }

    if (wasVisible && typeof meta?.onClose === 'function') {
      meta.onClose();
    }

    if (restoreFocus && meta?.prevFocus && document.contains(meta.prevFocus)) {
      const style = window.getComputedStyle(meta.prevFocus);
      if (style.display !== 'none' && style.visibility !== 'hidden' && !meta.prevFocus.closest('.hidden')) {
        try {
          meta.prevFocus.focus({ preventScroll: true });
        } catch {}
      }
    }
    return true;
  }

  closeTopModal() {
    if (this.store.activeModal) {
      return this.closeModal(this.store.activeModal);
    }
    for (let i = ALL_MODAL_IDS.length - 1; i >= 0; i--) {
      const id = ALL_MODAL_IDS[i];
      const el = document.getElementById(id);
      if (el && !el.classList.contains('hidden')) {
        return this.closeModal(id);
      }
    }
    return false;
  }

  closeAllBattleModals() {
    this.closeModal('resultModal', { force: true, restoreFocus: false });
    this.closeModal('switchModal', { force: true, restoreFocus: false });
    this.closeModal('pluginModal', { force: true, restoreFocus: false });
    this.closeModal('battleMenuModal', { force: true, restoreFocus: false });
  }

  syncMuteUI(muted) {
    const btnLobby = document.getElementById('btnMuteLobby');
    const btnBattle = document.getElementById('btnMuteBattle');
    const menuMute = document.getElementById('btnMenuMute');
    if (btnLobby) btnLobby.textContent = muted ? '🔇' : '🔊';
    if (btnBattle) btnBattle.textContent = muted ? '🔇' : '🔊';
    if (menuMute) menuMute.textContent = muted ? '🔇 사운드 켜기 (음소거 해제)' : '🔊 사운드 음소거';
  }

  // ==================== TUTORIAL ====================
  maybeOpenTutorial() {
    if (!getTutorialSeen()) {
      this.openTutorial();
    }
  }

  openTutorial(triggerEl = null) {
    this.store.tutStep = 0;
    this.renderTutorialStep();
    this.openModal('tutorialModal', {
      triggerEl,
      onClose: () => {
        setTutorialSeen(true);
        this.store.saveData = loadSave();
      }
    });
  }

  renderTutorialStep() {
    const slides = document.querySelectorAll('#tutSteps .tut-slide');
    const totalSteps = Math.max(1, slides.length);
    slides.forEach((el, idx) => {
      el.classList.toggle('hidden', idx !== this.store.tutStep);
    });
    document.querySelectorAll('#tutDots .tdot').forEach((el, idx) => {
      el.classList.toggle('active', idx === this.store.tutStep);
    });
    const nextBtn = document.getElementById('btnTutNext');
    if (nextBtn) {
      nextBtn.textContent = this.store.tutStep < totalSteps - 1 ? '다음 ▶' : '🚀 바로 시작하기!';
    }
  }

  closeTutorial() {
    this.closeModal('tutorialModal');
  }

  // ==================== AUDIO MIXER ====================
  openAudioModal(triggerEl = null) {
    const lbl = document.getElementById('nowPlayingLabel');
    if (lbl) lbl.textContent = audio.getTrackLabel();
    const bgmSlider = document.getElementById('bgmVolSlider');
    const sfxSlider = document.getElementById('sfxVolSlider');
    if (bgmSlider) {
      bgmSlider.value = String(Math.round(audio.bgmVol * 100));
      const v = document.getElementById('bgmVolVal');
      if (v) v.textContent = `${bgmSlider.value}%`;
    }
    if (sfxSlider) {
      sfxSlider.value = String(Math.round(audio.sfxVol * 100));
      const v = document.getElementById('sfxVolVal');
      if (v) v.textContent = `${sfxSlider.value}%`;
    }
    this.openModal('audioModal', {
      triggerEl,
      onClose: () => {
        audio.stopPreviewBgm(0.65);
      }
    });
  }

  closeAudioModal() {
    this.closeModal('audioModal');
  }

  // ==================== TYPE CHART ====================
  openTypeModal(triggerEl = null) {
    this.openModal('typeModal', { triggerEl });
  }

  closeTypeModal() {
    this.closeModal('typeModal');
  }

  // ==================== MOBILE BATTLE MENU ====================
  openBattleMenu(triggerEl = null) {
    this.syncMuteUI(audio.muted);
    this.openModal('battleMenuModal', { triggerEl });
  }

  closeBattleMenu() {
    this.closeModal('battleMenuModal');
  }

  // ==================== 3vs3 SWITCH MODAL ====================
  openSwitchModal(forced = false, onSelect = null, triggerEl = null) {
    const state = this.store.battleState;
    if (!state) return;
    const bench = getAliveBench(state, 'player');
    if (bench.length === 0) return;

    this.store.forcedSwitchPending = forced;

    const opp = state.fighters.enemy;
    const closeBtn = document.getElementById('btnCloseSwitchModal');
    if (closeBtn) closeBtn.style.display = forced ? 'none' : 'inline-flex';

    const titleEl = document.getElementById('switchModalTitle');
    if (titleEl) {
      titleEl.textContent = forced
        ? '💥 에이전트 기절! 다음 주자 선택'
        : '🔄 출전 에이전트 교체';
    }
    const descEl = document.getElementById('switchModalDesc');
    if (descEl) {
      const oppType = TYPES[opp.agent.type];
      descEl.textContent = forced
        ? `상대 ${opp.agent.name} (${oppType.icon} ${oppType.name})에 맞설 다음 에이전트를 투입하세요.`
        : '벤치 에이전트로 즉시 교체합니다. (우선도 +3 선제 교체)';
    }

    const listEl = document.getElementById('switchList');
    if (listEl) {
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
          <button type="button" class="switch-option" data-sidx="${idx}">
            ${renderThumbImg(fighter.agent)}
            <div class="switch-opt-info">
              <div class="switch-opt-name">${escapeHtml(fighter.agent.name)} <span style="color:${t.color};font-size:12px;">${t.icon} ${t.name}</span> ${tag}</div>
              <div class="switch-opt-meta">HP ${fighter.hp} / ${fighter.maxHp} · TK ${fighter.tk} / ${fighter.maxTk}</div>
            </div>
          </button>
        `;
      }).join('');

      listEl.querySelectorAll('.switch-option').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sidx = Number(btn.dataset.sidx);
          const wasForced = this.store.forcedSwitchPending;
          this.store.forcedSwitchPending = false;
          this.closeModal('switchModal', { force: true, restoreFocus: false });
          if (typeof onSelect === 'function') {
            onSelect(sidx, wasForced);
          }
        });
      });
    }

    this.openModal('switchModal', { triggerEl, locked: forced });
  }

  // ==================== v4.0 MCP PLUGIN HOT-PLUG MODAL ====================
  openPluginModal(side = 'player', onInstallCallback = null, triggerEl = null) {
    const state = this.store.battleState;
    if (!state || state.winner || !state.fighters?.[side]) return;

    const draftIds = ensurePluginDraft(state, side) || [];
    const fighter = state.fighters[side];

    let defaultPluginId = null;
    for (const pid of draftIds) {
      const p = PLUGIN_MAP[pid];
      if (!p) continue;
      if (fighter.agent.skills.some((_, idx) => canAttachPlugin(fighter, idx, p).ok)) {
        defaultPluginId = pid;
        break;
      }
    }
    if (!defaultPluginId && draftIds.length > 0) {
      defaultPluginId = draftIds[0];
    }

    this._pluginModalState = {
      side,
      draftIds: [...draftIds],
      selectedPluginId: defaultPluginId,
      selectedSkillIdx: null,
      onInstall: onInstallCallback
    };

    this._renderPluginModal();
    this.openModal('pluginModal', {
      triggerEl,
      onClose: () => {
        this._pluginModalState = null;
      }
    });
  }

  closePluginModal() {
    this.closeModal('pluginModal');
  }

  _renderPluginModal() {
    const pm = this._pluginModalState;
    const state = this.store.battleState;
    if (!pm || !state || !state.fighters?.[pm.side]) return;

    const { side, draftIds, selectedPluginId, selectedSkillIdx } = pm;
    const fighter = state.fighters[side];
    const cp = Number(state.cp?.[side]) || 0;
    const installedCount = Number(state.pluginsInstalledCount?.[side]) || 0;
    const maxAllowed = getMaxPluginsAllowed(state);
    const sidePrefix = this.store.mode === 'multi'
      ? (side === 'enemy' ? '🔴 2P' : '🔵 1P')
      : '🔵 내 에이전트';

    const titleEl = document.getElementById('pluginModalTitle');
    if (titleEl) {
      titleEl.textContent = `🔌 MCP 스킬 플러그인 핫플러그 — ${fighter.agent.name}`;
    }

    const metaEl = document.getElementById('pluginModalMeta');
    if (metaEl) {
      metaEl.innerHTML = `
        <span>${sidePrefix} <strong>${escapeHtml(fighter.agent.name)}</strong></span>
        <span>⚡ CP <strong>${cp}/${MAX_CP}</strong> (장착 -${PLUGIN_INSTALL_COST} CP)</span>
        <span>🔌 장착 <strong>${installedCount}/${maxAllowed}</strong> · ✨ 턴 소모 없음</span>
      `;
    }

    // STEP 1: 3 Draft Plugin Cards
    const draftEl = document.getElementById('pluginDraftGrid');
    if (draftEl) {
      if (draftIds.length === 0) {
        draftEl.innerHTML = '<div class="plugin-empty-note">현재 장착 가능한 드래프트 플러그인이 없습니다.</div>';
      } else {
        draftEl.innerHTML = draftIds.map((pid) => {
          const p = PLUGIN_MAP[pid];
          if (!p) return '';
          const openCount = fighter.agent.skills.filter((_, idx) => canAttachPlugin(fighter, idx, p).ok).length;
          const isSel = selectedPluginId === pid;
          return `
            <button type="button" class="plugin-draft-card ${isSel ? 'selected' : ''} ${openCount === 0 ? 'unavailable' : ''}" data-plugin-id="${escapeHtml(p.id)}" data-color="${escapeHtml(p.color)}" style="--plugin-col:${p.color};" ${openCount === 0 ? 'disabled' : ''}>
              <div class="pd-head">
                <span class="pd-name">${p.icon} ${escapeHtml(p.name)}</span>
                <span class="pd-badge" style="border-color:${p.color};color:${p.glow};">${escapeHtml(p.badge)}</span>
              </div>
              <div class="pd-desc">${escapeHtml(p.desc)}</div>
              <div class="pd-rule">${escapeHtml(p.ruleText)}</div>
              <div class="pd-compat">${openCount > 0 ? `✓ 장착 가능 스킬 ${openCount}개` : '✕ 장착 가능 스킬 없음'}</div>
            </button>
          `;
        }).join('');

        draftEl.querySelectorAll('.plugin-draft-card:not(:disabled)').forEach((btn) => {
          btn.addEventListener('click', () => {
            audio.playClick();
            const nextPid = btn.dataset.pluginId;
            pm.selectedPluginId = nextPid;
            if (pm.selectedSkillIdx != null && !canAttachPlugin(fighter, pm.selectedSkillIdx, nextPid).ok) {
              pm.selectedSkillIdx = null;
            }
            this._renderPluginModal();
          });
        });
      }
    }

    // Mobile Portrait Selected Draft Plugin Summary (1-2 crisp lines right under STEP 1)
    const selectedDescEl = document.getElementById('pluginSelectedDesc');
    if (selectedDescEl) {
      const selPlugin = selectedPluginId ? PLUGIN_MAP[selectedPluginId] : null;
      if (selPlugin) {
        selectedDescEl.style.setProperty('--plugin-col', selPlugin.color);
        selectedDescEl.innerHTML = `<strong style="color:${selPlugin.glow};">${selPlugin.icon} ${escapeHtml(selPlugin.name)}</strong>: ${escapeHtml(selPlugin.desc)} <span class="psd-rule">(${escapeHtml(selPlugin.ruleText)})</span>`;
        selectedDescEl.classList.remove('hidden');
      } else {
        selectedDescEl.classList.add('hidden');
        selectedDescEl.innerHTML = '';
      }
    }

    // STEP 2: 4 Active Fighter Skill Slots
    const skillEl = document.getElementById('pluginSkillGrid');
    if (skillEl) {
      skillEl.innerHTML = fighter.agent.skills.map((baseSkill, idx) => {
        const eff = getEffectiveSkill(fighter, idx) || baseSkill;
        const installedPl = getInstalledPlugin(fighter, idx);
        const attachCheck = selectedPluginId
          ? canAttachPlugin(fighter, idx, selectedPluginId)
          : { ok: false, reason: '먼저 플러그인을 선택하세요' };
        const st = TYPES[eff.type] || TYPES[fighter.agent.type];
        const effCost = getEffectiveSkillCost(fighter, eff);
        const hitsCount = eff.hits || 1;
        const powLabel = eff.kind === 'support'
          ? '보조'
          : eff.kind === 'copy'
            ? '복제'
            : (hitsCount > 1 ? `위력 ${hitsCount}×${eff.power}` : `위력 ${eff.power}`);
        const isSel = selectedSkillIdx === idx && attachCheck.ok;
        const statusHtml = installedPl
          ? `<span class="pd-badge" style="--plugin-col:${installedPl.color};border-color:${installedPl.color};color:${installedPl.glow};">장착됨 ${escapeHtml(installedPl.badge)}</span>`
          : !attachCheck.ok
            ? `<div class="ps-reason">${escapeHtml(attachCheck.reason)}</div>`
            : '<div class="pd-compat">✓ 장착 가능</div>';

        return `
          <button type="button" class="plugin-skill-card ${isSel ? 'selected' : ''} ${attachCheck.ok ? '' : 'disabled'} ${installedPl ? 'has-plugin' : ''}" data-skill-idx="${idx}" style="--skill-col:${st.color};border-left-color:${st.color};" ${attachCheck.ok ? '' : 'disabled'}>
            <div class="ps-head">
              <span class="ps-name">${st.icon} [${idx + 1}] ${escapeHtml(eff.name)}</span>
              <span class="ps-cost">${effCost} TK</span>
            </div>
            <div class="ps-meta">${powLabel}</div>
            ${statusHtml}
          </button>
        `;
      }).join('');

      skillEl.querySelectorAll('.plugin-skill-card:not(:disabled)').forEach((btn) => {
        btn.addEventListener('click', () => {
          audio.playClick();
          pm.selectedSkillIdx = Number(btn.dataset.skillIdx);
          this._renderPluginModal();
        });
      });
    }

    // STEP 3: Before -> After Preview Bar & Confirm Button
    const previewEl = document.getElementById('pluginPreviewBar');
    const confirmBtn = document.getElementById('btnConfirmPlugin');
    const validSelection = Boolean(
      selectedPluginId &&
      selectedSkillIdx != null &&
      canAttachPlugin(fighter, selectedSkillIdx, selectedPluginId).ok
    );

    if (previewEl) {
      if (validSelection) {
        const plugin = PLUGIN_MAP[selectedPluginId];
        const skill = fighter.agent.skills[selectedSkillIdx];
        const diff = getPluginPreviewDiff(fighter, selectedSkillIdx, selectedPluginId, {
          isAlternating2P: this.store.mode === 'multi'
        });
        const tagsHtml = (diff.summaryTags || []).map((tag) =>
          `<span class="plugin-diff-chip">${escapeHtml(tag)}</span>`
        ).join('');
        previewEl.innerHTML = `
          <span>✨ <strong>【${escapeHtml(skill.name)}】</strong> + <strong style="color:${plugin.glow};">${plugin.icon} ${escapeHtml(plugin.name)}</strong></span>
          ${tagsHtml}
        `;
        previewEl.classList.remove('hidden');
      } else {
        previewEl.classList.add('hidden');
        previewEl.innerHTML = '';
      }
    }

    if (confirmBtn) {
      confirmBtn.disabled = !validSelection;
      if (validSelection) {
        const plugin = PLUGIN_MAP[selectedPluginId];
        const skill = fighter.agent.skills[selectedSkillIdx];
        confirmBtn.textContent = `⚡ 【${skill.name}】에 ${plugin.badge} 장착 (-${PLUGIN_INSTALL_COST} CP)`;
      } else {
        confirmBtn.textContent = '⚡ 플러그인 장착 완료';
      }
    }
  }

  // ==================== RESULT MODAL ====================
  openResultModal() {
    this.openModal('resultModal', { locked: false });
  }

  closeResultModal() {
    this.closeModal('resultModal', { force: true, restoreFocus: false });
  }

  // ==================== CODEX & ACHIEVEMENTS MODAL ====================
  _resetCodexResetBtn() {
    if (this._codexResetTimer) {
      clearTimeout(this._codexResetTimer);
      this._codexResetTimer = null;
    }
    const btn = document.getElementById('btnResetRecords');
    if (btn) {
      delete btn.dataset.confirm;
      btn.textContent = '🗑️ 전적 초기화';
    }
  }

  _flashSaveNote(msg, isError = false) {
    const note = document.getElementById('codexSaveNote');
    if (!note) return;
    if (this._saveNoteTimer) clearTimeout(this._saveNoteTimer);
    note.textContent = msg;
    note.style.color = isError ? '#fda4af' : '#67e8f9';
    this._saveNoteTimer = setTimeout(() => {
      note.textContent = '💾 브라우저 localStorage 자동 저장';
      note.style.color = '';
      this._saveNoteTimer = null;
    }, 3200);
  }

  openCodexModal(triggerEl = null) {
    this.store.saveData = loadSave();
    this._resetCodexResetBtn();
    this.switchCodexTab(this.store.activeCodexTab || 'agents');
    this.renderCodexModal();
    this.openModal('codexModal', {
      triggerEl,
      onClose: () => {
        this._resetCodexResetBtn();
      }
    });
  }

  closeCodexModal() {
    this.closeModal('codexModal');
  }

  switchCodexTab(tabName = 'agents') {
    this.store.activeCodexTab = tabName;
    document.querySelectorAll('#codexTabs .codex-tab').forEach((btn) => {
      const isActive = btn.dataset.ctab === tabName;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
    document.getElementById('codexTabAgents')?.classList.toggle('hidden', tabName !== 'agents');
    document.getElementById('codexTabSynergies')?.classList.toggle('hidden', tabName !== 'synergies');
    document.getElementById('codexTabPlugins')?.classList.toggle('hidden', tabName !== 'plugins');
    document.getElementById('codexTabAchievements')?.classList.toggle('hidden', tabName !== 'achievements');
  }

  renderCodexModal() {
    const save = this.store.saveData || loadSave();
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
          ${AGENTS.map((a) => {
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
                  ${renderThumbImg(a, 'ca-thumb')}
                  <div class="ca-title-wrap">
                    <div class="ca-name">${escapeHtml(a.name)} <span class="ca-type" style="color:${t.color};">${t.icon} ${t.name}</span></div>
                    <div class="ca-sub">${escapeHtml(a.en)} · ${escapeHtml(a.dev)}</div>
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
                  ${syns.map((s) => `<span class="ca-syn-tag" style="--syn-col:${s.color};border-color:${s.color}66;color:${s.glow};">${s.icon} ${escapeHtml(s.name)}</span>`).join('')}
                </div>
                ${seen && flavor?.quote ? `<div class="detail-quote">“${escapeHtml(flavor.quote)}”</div>` : ''}
                <div class="ca-trivia">${seen ? escapeHtml(flavor?.trivia || a.role) : '🔒 아레나에서 조우하면 상세 프로필이 해금됩니다.'}</div>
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
          ${SYNERGIES.map((syn) => {
            const count = Number(save.stats?.synergiesTriggered?.[syn.id]) || 0;
            return `
              <div class="codex-synergy-card" style="--syn-col:${syn.color};border-color:${syn.color}55;">
                <div class="cs-head">
                  <div class="cs-title" style="color:${syn.glow};">${syn.icon} ${escapeHtml(syn.name)} <span class="cs-req">(${syn.minCount}명 이상 편성)</span></div>
                  <div class="cs-count ${count > 0 ? 'triggered' : ''}">발동 ${count}회</div>
                </div>
                <div class="cs-effect">${escapeHtml(syn.effectText)}</div>
                <div class="cs-desc">${escapeHtml(syn.desc)}</div>
                <div class="cs-members">
                  ${syn.members.map((id) => {
                    const ag = AGENT_MAP[id];
                    if (!ag) return '';
                    return `<span class="cs-member-pill">${renderThumbImg(ag)}<span>${escapeHtml(ag.name)}</span></span>`;
                  }).join('')}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    // 3. MCP Plugins Tab (8)
    const pluginsEl = document.getElementById('codexTabPlugins');
    if (pluginsEl) {
      pluginsEl.innerHTML = `
        <div class="codex-plugin-grid">
          ${PLUGINS.map((pl) => {
            const installed = Number(save.stats?.pluginsInstalled?.[pl.id]) || 0;
            const won = Number(save.stats?.pluginsWon?.[pl.id]) || 0;
            const wr = installed > 0 ? Math.round((won / installed) * 100) : 0;
            return `
              <div class="codex-plugin-card ${installed > 0 ? 'used' : 'unused'}" style="--plugin-col:${pl.color};border-color:${pl.color}55;">
                <div class="cp-card-head">
                  <span class="cp-card-name">${pl.icon} ${escapeHtml(pl.name)}</span>
                  <span class="cp-card-badge" style="border-color:${pl.color};color:${pl.glow};">${escapeHtml(pl.badge)}</span>
                </div>
                <div class="cp-card-desc">${escapeHtml(pl.desc)}</div>
                <div class="cp-card-rule">장착 조건: ${escapeHtml(pl.ruleText)}</div>
                <div class="cp-card-stats">
                  <span>장착 ${installed}회</span>
                  <span>${installed > 0 ? `승리 ${won}회 · 승률 ${wr}%` : '미사용'}</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    // 4. Achievements Tab (14)
    const achEl = document.getElementById('codexTabAchievements');
    if (achEl) {
      achEl.innerHTML = `
        <div class="codex-ach-list">
          ${ACHIEVEMENTS.map((ach) => {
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
                  <div class="ca-ach-title">${escapeHtml(ach.name)}</div>
                  <div class="ca-ach-desc">${escapeHtml(ach.desc)}</div>
                  <div class="ca-ach-bar"><div class="ca-ach-fill" style="width:${pct}%;"></div></div>
                </div>
                <div class="ca-ach-status">
                  ${unlocked ? `<span>✅ 달성</span>${dateStr ? `<small>${escapeHtml(dateStr)}</small>` : ''}` : `<span>${prog} / ${ach.target}</span>`}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }
  }

  _exportSaveFile() {
    try {
      const json = exportSaveJson();
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const a = document.createElement('a');
      a.href = url;
      a.download = `agent-arena-save-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      this._flashSaveNote('✅ 세이브 파일(JSON) 백업 완료!');
    } catch {
      audio.playError();
      this._flashSaveNote('⚠️ 세이브 백업 중 오류가 발생했습니다.', true);
    }
  }

  async _handleImportSaveFile(file) {
    if (!file) return;
    try {
      const raw = await file.text();
      const res = importSaveJson(raw);
      if (!res.ok) {
        audio.playError();
        this._flashSaveNote(`⚠️ 복원 실패: ${res.error}`, true);
        return;
      }
      this.store.saveData = res.save;
      this.renderCodexModal();
      this.callbacks.onSaveUpdated?.(res.save);
      this._flashSaveNote('✅ 세이브 데이터 복원 완료!');
    } catch {
      audio.playError();
      this._flashSaveNote('⚠️ 파일을 읽을 수 없습니다.', true);
    }
  }

  _bindModalEvents() {
    // 1. Switch Modal close
    document.getElementById('btnCloseSwitchModal')?.addEventListener('click', () => {
      if (this.store.forcedSwitchPending) return;
      audio.playClick();
      this.closeModal('switchModal');
    });
    document.getElementById('switchModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'switchModal' && !this.store.forcedSwitchPending) {
        audio.playClick();
        this.closeModal('switchModal');
      }
    });

    // 1b. v4.0 MCP Plugin Modal events
    document.getElementById('btnClosePluginModal')?.addEventListener('click', () => {
      audio.playClick();
      this.closePluginModal();
    });
    document.getElementById('btnCancelPlugin')?.addEventListener('click', () => {
      audio.playClick();
      this.closePluginModal();
    });
    document.getElementById('pluginModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'pluginModal') {
        audio.playClick();
        this.closePluginModal();
      }
    });
    document.getElementById('btnConfirmPlugin')?.addEventListener('click', () => {
      const pm = this._pluginModalState;
      if (!pm || pm.selectedPluginId == null || pm.selectedSkillIdx == null) return;
      const { side, selectedSkillIdx, selectedPluginId, onInstall } = pm;
      this.closeModal('pluginModal', { force: true, restoreFocus: true });
      if (typeof onInstall === 'function') {
        onInstall(side, selectedSkillIdx, selectedPluginId);
      }
    });

    // 2. Mobile Battle Menu Modal
    document.getElementById('btnBattleMenu')?.addEventListener('click', (e) => {
      audio.playClick();
      this.openBattleMenu(e.currentTarget);
    });
    document.getElementById('btnCloseBattleMenu')?.addEventListener('click', () => {
      audio.playClick();
      this.closeBattleMenu();
    });
    document.getElementById('battleMenuModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'battleMenuModal') this.closeBattleMenu();
    });
    document.getElementById('btnMenuMixer')?.addEventListener('click', () => {
      this.closeModal('battleMenuModal', { restoreFocus: false });
      this.openAudioModal(document.getElementById('btnBattleMenu'));
    });
    document.getElementById('btnMenuMute')?.addEventListener('click', () => {
      this.callbacks.onToggleMute?.();
    });
    document.getElementById('btnMenuTypeChart')?.addEventListener('click', () => {
      this.closeModal('battleMenuModal', { restoreFocus: false });
      this.openTypeModal(document.getElementById('btnBattleMenu'));
    });
    document.getElementById('btnMenuExitLobby')?.addEventListener('click', () => {
      this.closeModal('battleMenuModal', { restoreFocus: false });
      this.callbacks.onReturnToLobby?.();
    });

    // 3. Tutorial Modal
    document.getElementById('btnTutorialLobby')?.addEventListener('click', (e) => {
      audio.playClick();
      this.openTutorial(e.currentTarget);
    });
    document.getElementById('btnSkipTutorial')?.addEventListener('click', () => {
      audio.playClick();
      this.closeTutorial();
    });
    document.getElementById('tutorialModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'tutorialModal') {
        audio.playClick();
        this.closeTutorial();
      }
    });
    document.getElementById('btnTutNext')?.addEventListener('click', () => {
      audio.playClick();
      const totalSteps = Math.max(1, document.querySelectorAll('#tutSteps .tut-slide').length);
      if (this.store.tutStep < totalSteps - 1) {
        this.store.tutStep += 1;
        this.renderTutorialStep();
      } else {
        this.closeTutorial();
      }
    });

    // 4. Audio Mixer Modal
    document.getElementById('btnAudioMixerLobby')?.addEventListener('click', (e) => {
      audio.playClick();
      this.openAudioModal(e.currentTarget);
    });
    document.getElementById('btnAudioMixerBattle')?.addEventListener('click', (e) => {
      audio.playClick();
      this.openAudioModal(e.currentTarget);
    });
    document.getElementById('btnCloseAudioModal')?.addEventListener('click', () => {
      audio.playClick();
      this.closeAudioModal();
    });
    document.getElementById('audioModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'audioModal') this.closeAudioModal();
    });

    const bgmSlider = document.getElementById('bgmVolSlider');
    const sfxSlider = document.getElementById('sfxVolSlider');
    if (bgmSlider) {
      bgmSlider.value = String(Math.round(audio.bgmVol * 100));
      const vEl = document.getElementById('bgmVolVal');
      if (vEl) vEl.textContent = `${bgmSlider.value}%`;
      bgmSlider.addEventListener('input', (e) => {
        const v = Number(e.target.value);
        const valEl = document.getElementById('bgmVolVal');
        if (valEl) valEl.textContent = `${v}%`;
        audio.setBgmVolume(v / 100);
      });
    }
    if (sfxSlider) {
      sfxSlider.value = String(Math.round(audio.sfxVol * 100));
      const vEl = document.getElementById('sfxVolVal');
      if (vEl) vEl.textContent = `${sfxSlider.value}%`;
      sfxSlider.addEventListener('input', (e) => {
        const v = Number(e.target.value);
        const valEl = document.getElementById('sfxVolVal');
        if (valEl) valEl.textContent = `${v}%`;
        audio.setSfxVolume(v / 100);
      });
      sfxSlider.addEventListener('change', () => audio.playClick());
    }

    document.querySelectorAll('#trackPreviewGrid .mini-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.playClick();
        audio.previewBgm(btn.dataset.track, 0.5);
      });
    });

    window.addEventListener('aa-bgm-changed', (e) => {
      const lbl = document.getElementById('nowPlayingLabel');
      if (lbl && e.detail?.title) lbl.textContent = e.detail.title;
    });

    // 5. Type Chart Modal
    document.getElementById('btnTypeChartLobby')?.addEventListener('click', (e) => {
      audio.playClick();
      this.openTypeModal(e.currentTarget);
    });
    document.getElementById('btnTypeChartBattle')?.addEventListener('click', (e) => {
      audio.playClick();
      this.openTypeModal(e.currentTarget);
    });
    document.getElementById('btnCloseTypeModal')?.addEventListener('click', () => {
      audio.playClick();
      this.closeTypeModal();
    });
    document.getElementById('typeModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'typeModal') this.closeTypeModal();
    });

    // 6. Codex & Achievements Modal + Export / Import / 2-Click Reset
    document.getElementById('btnCodexLobby')?.addEventListener('click', (e) => {
      audio.playClick();
      this.openCodexModal(e.currentTarget);
    });
    document.getElementById('btnCloseCodexModal')?.addEventListener('click', () => {
      audio.playClick();
      this.closeCodexModal();
    });
    document.getElementById('codexModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'codexModal') this.closeCodexModal();
    });
    document.querySelectorAll('#codexTabs .codex-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.playClick();
        this.switchCodexTab(btn.dataset.ctab);
      });
    });
    document.getElementById('btnExportSave')?.addEventListener('click', () => {
      audio.playClick();
      this._exportSaveFile();
    });
    const importInput = document.getElementById('importSaveFile');
    document.getElementById('btnImportSave')?.addEventListener('click', () => {
      audio.playClick();
      importInput?.click();
    });
    importInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      await this._handleImportSaveFile(file);
      e.target.value = '';
    });
    document.getElementById('btnResetRecords')?.addEventListener('click', () => {
      const btn = document.getElementById('btnResetRecords');
      if (!btn) return;
      if (btn.dataset.confirm !== 'pending') {
        audio.playClick();
        btn.dataset.confirm = 'pending';
        btn.textContent = '⚠️ 정말 초기화할까요? (다시 클릭)';
        if (this._codexResetTimer) clearTimeout(this._codexResetTimer);
        this._codexResetTimer = setTimeout(() => {
          this._resetCodexResetBtn();
        }, 3000);
      } else {
        audio.playClick();
        this._resetCodexResetBtn();
        this.store.saveData = resetSave();
        this.renderCodexModal();
        this.callbacks.onSaveUpdated?.(this.store.saveData);
        this._flashSaveNote('🗑️ 모든 전적과 업적이 초기화되었습니다.');
      }
    });

    // 7. Result Modal actions (Share Card, Copy, Tournament Rewards, Next Round, Rematch, Back)
    document.getElementById('btnDownloadCard')?.addEventListener('click', () => {
      audio.playClick();
      if (this.store.lastResultPayload) {
        downloadShareCard(this.store.lastResultPayload);
      }
    });
    document.getElementById('btnCopyResult')?.addEventListener('click', async () => {
      audio.playClick();
      if (!this.store.lastResultPayload) return;
      await copyResultText(this.store.lastResultPayload);
      const btn = document.getElementById('btnCopyResult');
      if (!btn) return;
      if (this._copyResultTimer) clearTimeout(this._copyResultTimer);
      btn.textContent = '✅ 복사 완료!';
      this._copyResultTimer = setTimeout(() => {
        btn.textContent = '📋 전적 텍스트 복사';
        this._copyResultTimer = null;
      }, 1600);
    });

    document.querySelectorAll('#tourneyRewardGrid .tr-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.playClick();
        this.store.tourney.selectedReward = btn.dataset.reward;
        document.querySelectorAll('#tourneyRewardGrid .tr-btn').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
      });
    });

    document.getElementById('btnNextRound')?.addEventListener('click', () => {
      this.callbacks.onNextTournamentRound?.();
    });
    document.getElementById('btnRematch')?.addEventListener('click', () => {
      this.callbacks.onRematch?.();
    });
    document.getElementById('btnBackLobby')?.addEventListener('click', () => {
      this.callbacks.onReturnToLobby?.();
    });
  }
}
