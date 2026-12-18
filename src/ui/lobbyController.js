import { TYPES } from '../data/types.js';
import { AGENTS, AGENT_MAP } from '../data/agents.js';
import { AGENT_FLAVOR } from '../data/flavor.js';
import { evaluateTeamSynergies, getAgentSynergies } from '../data/synergies.js';
import { getMaxHpForAgent } from '../engine/battleEngine.js';
import { getTourneyBest } from '../engine/storage.js';
import { audio } from '../audio/synthAudio.js';
import { escapeHtml, renderThumbImg } from './appStore.js';

export class LobbyController {
  constructor(store, arena, callbacks = {}) {
    this.store = store;
    this.arena = arena;
    this.callbacks = callbacks;

    this._renderedTypeFilter = null;
    this._drawerPrevFocus = null;

    this._bindEvents();
  }

  isMobilePortrait() {
    return window.innerWidth <= 860 && window.innerHeight > window.innerWidth;
  }

  setMobileDrawer(mode = 'none', triggerEl = null) {
    const prevMode = this.store.mobileDrawer;
    this.store.mobileDrawer = mode;
    const layout = document.getElementById('lobbyLayout');
    if (!layout) return;

    if (prevMode === 'none' && mode !== 'none') {
      this._drawerPrevFocus = triggerEl || document.activeElement;
    }

    layout.classList.toggle('mobile-drawer-roster', mode === 'roster');
    layout.classList.toggle('mobile-drawer-detail', mode === 'detail');
    this.renderMobileDrawerChrome();

    if (mode === 'none' && prevMode !== 'none' && this._drawerPrevFocus && document.contains(this._drawerPrevFocus)) {
      try {
        this._drawerPrevFocus.focus({ preventScroll: true });
      } catch {}
      this._drawerPrevFocus = null;
    }
  }

  async showPreview(agentId) {
    const a = AGENT_MAP[agentId];
    if (!a) return;
    await this.arena.showPreviewUnit(a);
  }

  renderLobby() {
    const m = this.store.mode;
    const tabP = document.getElementById('tabSlotPlayer');
    const tabE = document.getElementById('tabSlotEnemy');
    const diffGrp = document.getElementById('diffGroup');
    const hint = document.getElementById('modeInfoHint');
    const randBtn = document.getElementById('btnRandomEnemy');
    const startBtn = document.getElementById('btnStartBattle');

    document.getElementById('matchupSingleRow')?.classList.toggle('hidden', m === 'team3v3');
    document.getElementById('matchupTeamRow')?.classList.toggle('hidden', m !== 'team3v3');

    if (m === 'single') {
      if (tabP) tabP.textContent = '1. 내 에이전트 선택';
      if (tabE) {
        tabE.textContent = '2. 상대 AI 선택';
        tabE.classList.remove('hidden');
      }
      diffGrp?.classList.remove('hidden');
      hint?.classList.add('hidden');
      if (randBtn) randBtn.textContent = '🎲 랜덤 상대';
      if (startBtn) startBtn.textContent = '⚔️ 1 vs 1 결투 시작 (vs AI)';
    } else if (m === 'multi') {
      if (tabP) tabP.textContent = '1. 🔵 1P 에이전트';
      if (tabE) {
        tabE.textContent = '2. 🔴 2P 에이전트';
        tabE.classList.remove('hidden');
      }
      diffGrp?.classList.add('hidden');
      if (hint) {
        hint.classList.remove('hidden');
        hint.textContent = `👥 한 PC 1P·2P 교대 · 후공 반격 +10% · +1 CP & MCP 플러그인 (${this.store.multiScore.p1}승 : ${this.store.multiScore.p2}승)`;
      }
      if (randBtn) randBtn.textContent = '🎲 양측 랜덤';
      if (startBtn) startBtn.textContent = '⚔️ 1P vs 2P 로컬 결투 시작';
    } else if (m === 'tournament') {
      if (tabP) tabP.textContent = '🏆 출전 에이전트 선택';
      tabE?.classList.add('hidden');
      diffGrp?.classList.add('hidden');
      if (hint) {
        hint.classList.remove('hidden');
        const saveT = this.store.saveData?.stats?.modes?.tournament;
        const bestRec = getTourneyBest();
        const clears = Number(saveT?.clears) || 0;
        const bestCandidates = [saveT?.bestTurns, bestRec?.totalTurns]
          .map(n => Number(n))
          .filter(n => Number.isFinite(n) && n > 0 && n < 999);
        const bestTurns = bestCandidates.length > 0 ? Math.min(...bestCandidates) : 0;
        const champName = bestRec?.agentName ? ` (${bestRec.agentName})` : '';
        hint.textContent = clears > 0
          ? `🏆 우승 ${clears}회 · 최단 ${bestTurns || '?'}턴 클리어${champName}`
          : '🏆 5명의 AI 라이벌 연속 격파 도전! (R5 보스)';
      }
      if (randBtn) randBtn.textContent = '🎲 랜덤 출전';
      if (startBtn) startBtn.textContent = '🏆 5연승 AI 패권 토너먼트 시작';
    } else if (m === 'team3v3') {
      if (tabP) tabP.textContent = '1. 🔵 내 팀 3체 편성';
      if (tabE) {
        tabE.textContent = '2. 🔴 상대 AI 3체';
        tabE.classList.remove('hidden');
      }
      diffGrp?.classList.remove('hidden');
      hint?.classList.add('hidden');
      if (randBtn) randBtn.textContent = '🎲 팀 랜덤';
      if (startBtn) startBtn.textContent = '🔥 3 vs 3 포켓몬식 팀 배틀 시작';
    }

    this.renderLobbySynergyPreview();
    this.renderRoster();
    this.renderDetail(AGENT_MAP[this.store.previewAgentId] || AGENTS[0]);
    this.renderMatchupSlots();
    this.renderMobileDrawerChrome();
  }

  renderLobbySynergyPreview() {
    const box = document.getElementById('lobbySynergyPreview');
    if (!box) return;
    if (this.store.mode !== 'team3v3') {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    const activeSyns = evaluateTeamSynergies(this.store.playerTeamIds);
    if (activeSyns.length === 0) {
      box.innerHTML = '<div class="lobby-syn-empty">🔗 3vs3 시너지 조건: 같은 테마 에이전트 2명 이상 편성 시 팀 시너지 발동</div>';
      return;
    }
    box.innerHTML = activeSyns.map((s) => `
      <div class="syn-chip" style="--syn-col:${s.color};border-color:${s.color}88;background:${s.color}1c;">
        <span class="syn-chip-name">${s.icon} ${escapeHtml(s.name)} (${s.count}명)</span>
        <span class="syn-chip-eff">${escapeHtml(s.effectText)}</span>
      </div>
    `).join('');
  }

  renderRoster() {
    const grid = document.getElementById('rosterGrid');
    if (!grid) return;

    const filter = this.store.typeFilter;
    const list = filter === 'ALL' ? AGENTS : AGENTS.filter(a => a.type === filter);

    // Rebuild DOM only when the filtered list changes or grid is empty
    if (this._renderedTypeFilter !== filter || grid.childElementCount !== list.length) {
      this._renderedTypeFilter = filter;
      grid.innerHTML = list.map((a) => {
        const t = TYPES[a.type];
        return `
          <button type="button" class="roster-item" data-id="${escapeHtml(a.id)}">
            ${renderThumbImg(a, 'roster-thumb')}
            <div class="roster-info">
              <div class="roster-name">${escapeHtml(a.name)}</div>
              <div class="roster-type" style="color:${t.color};">${t.icon} ${t.name}</div>
            </div>
            <span class="pick-badge hidden"></span>
          </button>
        `;
      }).join('');
    }

    // Patch selection classes & badges in place (preserves scroll position & focus!)
    const m = this.store.mode;
    grid.querySelectorAll('.roster-item').forEach((el) => {
      const id = el.dataset.id;
      let isP = false;
      let isE = false;
      let badgeCls = 'hidden';
      let badgeText = '';

      if (m === 'team3v3') {
        const pIdx = this.store.playerTeamIds.indexOf(id);
        const eIdx = this.store.enemyTeamIds.indexOf(id);
        isP = pIdx >= 0;
        isE = eIdx >= 0;
        if (isP && isE) {
          badgeCls = 'both';
          badgeText = `P${pIdx + 1}·E${eIdx + 1}`;
        } else if (isP) {
          badgeCls = 'p1';
          badgeText = `팀 ${pIdx + 1}`;
        } else if (isE) {
          badgeCls = 'ai';
          badgeText = `적 ${eIdx + 1}`;
        }
      } else {
        isP = id === this.store.playerAgentId;
        isE = m !== 'tournament' && id === this.store.enemyAgentId;
        if (isP && isE) {
          badgeCls = 'both';
          badgeText = m === 'multi' ? '1P·2P' : '미러';
        } else if (isP) {
          badgeCls = 'p1';
          badgeText = m === 'multi' ? '1P' : '내 팀';
        } else if (isE) {
          badgeCls = 'ai';
          badgeText = m === 'multi' ? '2P' : '상대';
        }
      }

      const isPrev = id === this.store.previewAgentId;
      el.classList.toggle('is-player', isP);
      el.classList.toggle('is-enemy', isE);
      el.classList.toggle('is-preview', isPrev);

      const badge = el.querySelector('.pick-badge');
      if (badge) {
        if (badgeText) {
          badge.className = `pick-badge ${badgeCls}`;
          if (badge.textContent !== badgeText) badge.textContent = badgeText;
        } else {
          badge.className = 'pick-badge hidden';
          if (badge.textContent !== '') badge.textContent = '';
        }
      }
    });
  }

  renderDetail(a) {
    if (!a) return;
    const t = TYPES[a.type];
    const flavor = AGENT_FLAVOR[a.id];
    const syns = getAgentSynergies(a.id);
    const maxHp = getMaxHpForAgent(a);
    const box = document.getElementById('agentDetailBox');
    if (!box) return;

    const synRowHtml = syns.length > 0
      ? `<div class="detail-synergy-row">${syns.map((s) =>
          `<span class="detail-syn-badge ca-syn-tag" style="--syn-col:${s.color};border-color:${s.color}66;color:${s.glow};" title="${escapeHtml(s.effectText)}">${s.icon} ${escapeHtml(s.name)}</span>`
        ).join('')}</div>`
      : '';

    box.innerHTML = `
      <div class="det-head">
        ${renderThumbImg(a, 'det-img')}
        <div>
          <div class="det-title">${escapeHtml(a.name)} <span style="font-size:12px;color:${t.color};">${t.icon} ${t.name}</span></div>
          <div class="det-sub">${escapeHtml(a.en)} · ${escapeHtml(a.dev)} · ${escapeHtml(a.role)}</div>
        </div>
      </div>
      ${flavor?.quote ? `<div class="detail-quote">“${escapeHtml(flavor.quote)}”</div>` : ''}
      ${flavor?.trivia ? `<div class="trivia-bar">💡 ${escapeHtml(flavor.trivia)}</div>` : ''}
      ${synRowHtml}
      <div class="stat-bars">
        <div class="stat-chip"><div class="sk">HP</div><div class="sv" style="color:#4ade80;">${maxHp}</div></div>
        <div class="stat-chip"><div class="sk">TK</div><div class="sv" style="color:#38bdf8;">${a.stats.tk}</div></div>
        <div class="stat-chip"><div class="sk">ATK</div><div class="sv" style="color:#fb923c;">${a.stats.atk}</div></div>
        <div class="stat-chip"><div class="sk">DEF</div><div class="sv" style="color:#a78bfa;">${a.stats.def}</div></div>
        <div class="stat-chip"><div class="sk">SPD</div><div class="sv" style="color:#facc15;">${a.stats.spd}</div></div>
      </div>
      <div class="passive-card">
        <div class="passive-title">⚡ 고유 패시브 · ${escapeHtml(a.passive.name)}</div>
        <div class="passive-desc">${escapeHtml(a.passive.desc)}</div>
      </div>
      <div class="det-skills">
        ${a.skills.map((s) => {
          const st = TYPES[s.type] || t;
          return `
            <div class="det-skill" style="border-left-color:${st.color};">
              <div class="det-skill-top">
                <span>${st.icon} ${escapeHtml(s.name)}</span>
                <span style="color:#7dd3fc;">${s.cost === 0 ? '0 TK (+충전)' : s.cost + ' TK'}${s.power ? ' · 위력 ' + s.power + (s.hits ? '×' + s.hits : '') : ' · 보조'}</span>
              </div>
              <div class="det-skill-desc">${escapeHtml(s.desc)}</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  renderMatchupSlots() {
    if (this.store.mode === 'team3v3') {
      const renderCol = (elId, title, ids, sideKey) => {
        const isAi = sideKey === 'enemy';
        const container = document.getElementById(elId);
        if (!container) return;
        container.innerHTML = `
          <div class="team-col-title ${isAi ? 'ai' : ''}">${title}</div>
          <div class="team-mini-list">
            ${ids.map((id, i) => {
              const a = AGENT_MAP[id];
              const isSel = this.store.activeSlot === sideKey && this.store.activeTeamIdx === i;
              const selCls = isSel ? (isAi ? 'selected-enemy' : 'selected') : '';
              return `<button type="button" class="team-mini-slot ${selCls}" data-side="${sideKey}" data-slot-idx="${i}" title="${i + 1}번 슬롯: ${escapeHtml(a.name)} (클릭하여 교체 위치 지정)" aria-label="${isAi ? '상대' : '내 팀'} ${i + 1}번 슬롯 ${escapeHtml(a.name)}">${renderThumbImg(a)}<span class="slot-num">${i + 1}</span></button>`;
            }).join('')}
          </div>
        `;
        container.querySelectorAll('.team-mini-slot').forEach((slotBtn) => {
          slotBtn.addEventListener('click', () => {
            audio.playClick();
            this.store.activeSlot = slotBtn.dataset.side;
            this.store.activeTeamIdx = Number(slotBtn.dataset.slotIdx);
            document.querySelectorAll('.pick-tab').forEach((b) => {
              b.classList.toggle('active', b.dataset.slot === this.store.activeSlot);
            });
            const targetId = (this.store.activeSlot === 'player' ? this.store.playerTeamIds : this.store.enemyTeamIds)[this.store.activeTeamIdx];
            if (targetId) {
              this.store.previewAgentId = targetId;
              this.showPreview(targetId);
            }
            this.renderLobby();
            if (this.isMobilePortrait()) this.setMobileDrawer('roster', slotBtn);
          });
        });
      };
      renderCol('teamPreviewPlayer', '🔵 내 팀 (슬롯 클릭 후 선택)', this.store.playerTeamIds, 'player');
      renderCol('teamPreviewEnemy', '🔴 상대 AI 팀', this.store.enemyTeamIds, 'enemy');
      return;
    }

    const p = AGENT_MAP[this.store.playerAgentId];
    const e = AGENT_MAP[this.store.enemyAgentId];
    const isMulti = this.store.mode === 'multi';
    const isTourney = this.store.mode === 'tournament';

    const slotPlayer = document.getElementById('slotPlayer');
    if (slotPlayer && p) {
      slotPlayer.innerHTML = `
        ${renderThumbImg(p)}
        <div style="min-width:0;">
          <div class="ms-lbl" style="color:#67e8f9;">${isMulti ? '🔵 1P' : isTourney ? '🏆 도전자' : '내 에이전트'}</div>
          <div class="ms-name">${escapeHtml(p.name)}</div>
        </div>
      `;
    }
    const slotEnemy = document.getElementById('slotEnemy');
    if (slotEnemy) {
      slotEnemy.innerHTML = isTourney
        ? `
          <div style="width:32px;height:32px;display:flex;align-items:center;justify-content:center;font-size:20px;">🏆</div>
          <div style="min-width:0;">
            <div class="ms-lbl" style="color:#fde047;">5라운드 연승전</div>
            <div class="ms-name">랜덤 라이벌 × 5</div>
          </div>
        `
        : `
          ${renderThumbImg(e)}
          <div style="min-width:0;">
            <div class="ms-lbl" style="color:#fda4af;">${isMulti ? '🔴 2P' : '상대 AI'}</div>
            <div class="ms-name">${escapeHtml(e.name)}</div>
          </div>
        `;
    }
  }

  renderMobileDrawerChrome() {
    const a = AGENT_MAP[this.store.previewAgentId] || AGENTS[0];
    const t = TYPES[a.type];
    const heroName = document.getElementById('mobileHeroName');
    if (heroName) {
      heroName.textContent = `${a.name} · ${t.icon} ${t.name} · ${a.role}`;
    }

    const headerSub = document.getElementById('rosterHeaderMatchup');
    if (headerSub) {
      if (this.store.mode === 'team3v3') {
        const team = this.store.activeSlot === 'player' ? this.store.playerTeamIds : this.store.enemyTeamIds;
        const sideLbl = this.store.activeSlot === 'player' ? '🔵 내 팀' : '🔴 상대 AI';
        headerSub.textContent = `${sideLbl} ${this.store.activeTeamIdx + 1}번 슬롯 편집 중 (${team.map(id => AGENT_MAP[id].name).join(' · ')})`;
      } else if (this.store.mode === 'tournament') {
        headerSub.textContent = `🏆 출전: ${AGENT_MAP[this.store.playerAgentId].name}`;
      } else {
        const pLbl = this.store.mode === 'multi' ? '1P' : '내 팀';
        const eLbl = this.store.mode === 'multi' ? '2P' : '상대';
        headerSub.textContent = `${pLbl} ${AGENT_MAP[this.store.playerAgentId].name} vs ${eLbl} ${AGENT_MAP[this.store.enemyAgentId].name}`;
      }
    }

    const summary = document.getElementById('rosterFooterSummary');
    if (summary) {
      summary.textContent = `선택됨: ${a.name} (${t.icon} ${t.name}) · HP ${getMaxHpForAgent(a)} · ATK ${a.stats.atk} · SPD ${a.stats.spd}`;
    }

    const nextBtn = document.getElementById('btnRosterNextOrDone');
    if (nextBtn) {
      if ((this.store.mode === 'single' || this.store.mode === 'multi') && this.store.activeSlot === 'player') {
        nextBtn.textContent = this.store.mode === 'multi' ? '2. 🔴 2P 선택 ▶' : '2. 상대 AI 선택 ▶';
      } else {
        nextBtn.textContent = '✓ 선택 완료 · 3D 보기';
      }
    }

    const bar3v3 = document.getElementById('roster3v3Bar');
    if (bar3v3) {
      if (this.store.mode !== 'team3v3') {
        bar3v3.classList.add('hidden');
      } else {
        bar3v3.classList.remove('hidden');
        const isAi = this.store.activeSlot === 'enemy';
        const ids = isAi ? this.store.enemyTeamIds : this.store.playerTeamIds;
        bar3v3.innerHTML = `
          <span class="md3-label">${isAi ? '🔴 상대 슬롯 선택' : '🔵 내 팀 슬롯 선택'}</span>
          <div class="md3-slots">
            ${ids.map((id, i) => {
              const ag = AGENT_MAP[id];
              const sel = this.store.activeTeamIdx === i ? (isAi ? 'selected-enemy' : 'selected') : '';
              return `<button type="button" class="team-mini-slot ${sel}" data-md3-slot="${i}" title="${i + 1}번: ${escapeHtml(ag.name)}" aria-label="${i + 1}번 슬롯 ${escapeHtml(ag.name)}">${renderThumbImg(ag)}<span class="slot-num">${i + 1}</span></button>`;
            }).join('')}
          </div>
        `;
        bar3v3.querySelectorAll('[data-md3-slot]').forEach((btn) => {
          btn.addEventListener('click', () => {
            audio.playClick();
            this.store.activeTeamIdx = Number(btn.dataset.md3Slot);
            const targetId = (this.store.activeSlot === 'player' ? this.store.playerTeamIds : this.store.enemyTeamIds)[this.store.activeTeamIdx];
            if (targetId) {
              this.store.previewAgentId = targetId;
              this.showPreview(targetId);
            }
            this.renderLobby();
          });
        });
      }
    }
  }

  _bindEvents() {
    // 4-Mode Switcher
    document.querySelectorAll('#modeSwitcher .mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.playClick();
        this.store.mode = btn.dataset.mode;
        if (this.store.mode === 'tournament') this.store.activeSlot = 'player';
        this.store.activeTeamIdx = 0;
        const targetPreview = this.store.mode === 'team3v3'
          ? (this.store.activeSlot === 'player' ? this.store.playerTeamIds[0] : this.store.enemyTeamIds[0])
          : (this.store.activeSlot === 'player' ? this.store.playerAgentId : this.store.enemyAgentId);
        if (targetPreview && targetPreview !== this.store.previewAgentId) {
          this.store.previewAgentId = targetPreview;
          this.showPreview(targetPreview);
        }
        document.querySelectorAll('#modeSwitcher .mode-btn').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        document.querySelectorAll('.pick-tab').forEach((b) => {
          b.classList.toggle('active', b.dataset.slot === this.store.activeSlot);
        });
        this.renderLobby();
      });
    });

    // Delegated roster click (attached once — survives in-place updates cleanly)
    document.getElementById('rosterGrid')?.addEventListener('click', (e) => {
      const el = e.target.closest('.roster-item');
      if (!el) return;
      audio.playClick();
      const id = el.dataset.id;
      if (!AGENT_MAP[id]) return;

      if (this.store.mode === 'team3v3') {
        const arr = this.store.activeSlot === 'player' ? this.store.playerTeamIds : this.store.enemyTeamIds;
        const slot = Math.max(0, Math.min(2, this.store.activeTeamIdx || 0));
        const exists = arr.indexOf(id);
        if (exists >= 0) {
          const tmp = arr[slot];
          arr[slot] = arr[exists];
          arr[exists] = tmp;
        } else {
          arr[slot] = id;
          this.store.activeTeamIdx = (slot + 1) % 3;
        }
      } else if (this.store.activeSlot === 'player') {
        this.store.playerAgentId = id;
      } else {
        this.store.enemyAgentId = id;
      }
      this.store.previewAgentId = id;
      this.renderLobby();
      this.showPreview(id);
    });

    // Mobile Lobby Full-Height Drawer triggers & navigation
    document.querySelectorAll('#mobileLobbyTabs .ml-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.playClick();
        const tab = btn.dataset.mtab;
        this.setMobileDrawer(tab === 'detail' ? 'detail' : 'roster', btn);
      });
    });

    document.getElementById('btnCloseRosterDrawer')?.addEventListener('click', () => {
      audio.playClick();
      this.setMobileDrawer('none');
    });
    document.getElementById('btnCloseDetailDrawer')?.addEventListener('click', () => {
      audio.playClick();
      this.setMobileDrawer('none');
    });
    document.getElementById('btnDetailDone')?.addEventListener('click', () => {
      audio.playClick();
      this.setMobileDrawer('none');
    });
    document.getElementById('btnRosterToDetail')?.addEventListener('click', () => {
      audio.playClick();
      this.setMobileDrawer('detail');
    });
    document.getElementById('btnDetailBackToRoster')?.addEventListener('click', () => {
      audio.playClick();
      this.setMobileDrawer('roster');
    });
    document.getElementById('btnDetailToRoster')?.addEventListener('click', () => {
      audio.playClick();
      this.setMobileDrawer('roster');
    });
    document.getElementById('btnRosterNextOrDone')?.addEventListener('click', () => {
      audio.playClick();
      if ((this.store.mode === 'single' || this.store.mode === 'multi') && this.store.activeSlot === 'player') {
        this.store.activeSlot = 'enemy';
        document.querySelectorAll('.pick-tab').forEach((b) => {
          b.classList.toggle('active', b.dataset.slot === 'enemy');
        });
        this.renderLobby();
      } else {
        this.setMobileDrawer('none');
      }
    });

    // Matchup slot buttons (accessible on keyboard + direct tap on mobile)
    document.getElementById('slotPlayer')?.addEventListener('click', (e) => {
      audio.playClick();
      this.store.activeSlot = 'player';
      this.store.previewAgentId = this.store.playerAgentId;
      document.querySelectorAll('.pick-tab').forEach((b) => {
        b.classList.toggle('active', b.dataset.slot === 'player');
      });
      this.renderLobby();
      this.showPreview(this.store.previewAgentId);
      if (this.isMobilePortrait()) this.setMobileDrawer('roster', e.currentTarget);
    });
    document.getElementById('slotEnemy')?.addEventListener('click', (e) => {
      if (this.store.mode === 'tournament') return;
      audio.playClick();
      this.store.activeSlot = 'enemy';
      this.store.previewAgentId = this.store.enemyAgentId;
      document.querySelectorAll('.pick-tab').forEach((b) => {
        b.classList.toggle('active', b.dataset.slot === 'enemy');
      });
      this.renderLobby();
      this.showPreview(this.store.previewAgentId);
      if (this.isMobilePortrait()) this.setMobileDrawer('roster', e.currentTarget);
    });

    // Pick slot tabs
    document.querySelectorAll('.pick-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.store.mode === 'tournament' && btn.dataset.slot === 'enemy') return;
        audio.playClick();
        this.store.activeSlot = btn.dataset.slot;
        this.store.activeTeamIdx = 0;
        document.querySelectorAll('.pick-tab').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        this.renderMatchupSlots();
        this.renderMobileDrawerChrome();
      });
    });

    // Type filters
    document.querySelectorAll('.tf-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.playClick();
        this.store.typeFilter = btn.dataset.type;
        document.querySelectorAll('.tf-btn').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        this.renderRoster();
      });
    });

    // Motion tester in lobby
    document.querySelectorAll('.motion-tester .mini-btn').forEach((btn) => {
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
    document.querySelectorAll('.diff-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.playClick();
        this.store.difficulty = btn.dataset.diff;
        document.querySelectorAll('.diff-btn').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
      });
    });

    // Randomizer
    document.getElementById('btnRandomEnemy')?.addEventListener('click', () => {
      audio.playClick();
      const shuffled = [...AGENTS].sort(() => Math.random() - 0.5);
      if (this.store.mode === 'team3v3') {
        this.store.playerTeamIds = shuffled.slice(0, 3).map(a => a.id);
        this.store.enemyTeamIds = shuffled.slice(3, 6).map(a => a.id);
        this.store.previewAgentId = this.store.playerTeamIds[0];
      } else if (this.store.mode === 'multi') {
        this.store.playerAgentId = shuffled[0].id;
        this.store.enemyAgentId = shuffled[1].id;
        this.store.previewAgentId = this.store.activeSlot === 'player' ? shuffled[0].id : shuffled[1].id;
      } else if (this.store.mode === 'tournament') {
        this.store.playerAgentId = shuffled[0].id;
        this.store.previewAgentId = shuffled[0].id;
      } else {
        const pool = AGENTS.filter(a => a.id !== this.store.playerAgentId);
        const pick = pool[Math.floor(Math.random() * pool.length)];
        this.store.enemyAgentId = pick.id;
        this.store.previewAgentId = pick.id;
      }
      this.renderLobby();
      this.showPreview(this.store.previewAgentId);
    });

    // Start Battle
    document.getElementById('btnStartBattle')?.addEventListener('click', () => {
      this.callbacks.onStartBattle?.();
    });
  }
}
