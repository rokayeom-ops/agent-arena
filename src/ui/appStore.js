import { loadSave } from '../engine/storage.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getThumbUrl(agent) {
  if (!agent) return '';
  if (agent.id) return `./assets/images/thumbs/${agent.id}.webp`;
  return agent.img || '';
}

export function renderThumbImg(agent, className = '', extraAttrs = '') {
  if (!agent) return '';
  const thumb = escapeHtml(getThumbUrl(agent));
  const fallback = escapeHtml(agent.img || '');
  const alt = escapeHtml(agent.name || '');
  const clsAttr = className ? ` class="${escapeHtml(className)}"` : '';
  const extra = extraAttrs ? ` ${extraAttrs}` : '';
  return `<img${clsAttr} src="${thumb}" onerror="this.onerror=null;this.src='${fallback}'" alt="${alt}"${extra} />`;
}

export function createDefaultTourneyState() {
  return {
    active: false,
    round: 0, // 0..4
    opponents: [],
    totalTurns: 0,
    totalDamage: 0,
    carryHpRatio: 1.0,
    carryTkRatio: 0.38,
    maxHpBonusPct: 0,
    atkBonusPct: 0,
    nextShield: false,
    selectedReward: 'heal'
  };
}

export function createAppStore() {
  const store = {
    // Lobby & mode selections
    mode: 'single', // 'single' | 'multi' | 'tournament' | 'team3v3'
    difficulty: 'normal', // 'easy' | 'normal' | 'hard'
    activeSlot: 'player', // 'player' | 'enemy'
    activeTeamIdx: 0, // 0 | 1 | 2
    typeFilter: 'ALL',

    // 1vs1 / Tournament picks
    playerAgentId: '02_pickle',
    enemyAgentId: '01_meta_muse',
    previewAgentId: '02_pickle',

    // 3vs3 Team picks
    playerTeamIds: ['02_pickle', '03_openai_dots', '14_claude_code'],
    enemyTeamIds: ['01_meta_muse', '07_grok_bot', '17_openclaw'],

    // Playback & scores
    speedMult: 1,
    multiScore: { p1: 0, p2: 0 },
    tourney: createDefaultTourneyState(),

    // Active battle lifecycle
    battleState: null,
    battleSessionId: 0,
    battleAbortController: null,
    transitioning: false,
    activeSide: 'player',
    roundQueue: [],
    roundStepIndex: 0,
    multiTurnMeta: null,
    forcedSwitchPending: false,
    busy: false,
    inputLockUntil: 0,
    actingSide: null,
    calloutResults: [],
    logs: [],
    lastResultPayload: null,
    battleOutcomeRecorded: false,
    p1PendingAction: null,

    // Persistence, drawers, modals
    saveData: loadSave(),
    mobileDrawer: 'none', // 'none' | 'roster' | 'detail'
    activeModal: null,
    activeCodexTab: 'agents',
    tutStep: 0,

    // WebGL status
    isWebGLReady: true
  };

  return store;
}
