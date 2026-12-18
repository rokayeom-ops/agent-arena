import { TYPES, getTypeMultiplier } from '../data/types.js';
import { AGENTS, AGENT_MAP } from '../data/agents.js';
import { AGENT_FLAVOR } from '../data/flavor.js';
import { SYNERGIES, getAgentSynergies } from '../data/synergies.js';
import { ACHIEVEMENTS } from '../data/achievements.js';
import {
  loadSave,
  resetSave,
  getCodexSummary,
  getTutorialSeen,
  setTutorialSeen,
  exportSaveJson,
  importSaveJson
} from '../engine/storage.js';
import { getAliveBench } from '../engine/battleEngine.js';
import { audio } from '../audio/synthAudio.js';
import { downloadShareCard, copyResultText } from './shareCard.js';
import { escapeHtml, renderThumbImg } from './appStore.js';

const ALL_MODAL_IDS = [
  'battleMenuModal',
  'switchModal',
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
    document.querySelectorAll('#tutSteps .tut-slide').forEach((el, idx) => {
      el.classList.toggle('hidden', idx !== this.store.tutStep);
    });
    document.querySelectorAll('#tutDots .tdot').forEach((el, idx) => {
      el.classList.toggle('active', idx === this.store.tutStep);
    });
    const nextBtn = document.getElementById('btnTutNext');
    if (nextBtn) {
      nextBtn.textContent = this.store.tutStep < 2 ? '다음 ▶' : '🚀 바로 시작하기!';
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

    // 3. Achievements Tab (10)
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
      if (this.store.tutStep < 2) {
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
