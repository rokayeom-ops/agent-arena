import { getTypeMultiplier, STATUSES } from '../data/types.js';
import { AGENT_MAP } from '../data/agents.js';
import { josa } from '../data/korean.js';
import { SYNERGY_MAP, evaluateTeamSynergies, aggregateSynergyBonuses } from '../data/synergies.js';
import {
  MAX_CP,
  PLUGIN_INSTALL_COST,
  MAX_PLUGINS_1V1,
  MAX_PLUGINS_3V3,
  PLUGINS,
  PLUGIN_MAP,
  GLITCH_TYPE_STATUS,
  canAttachPlugin,
  getEffectiveSkill
} from '../data/plugins.js';
import { PASSIVE_HOOKS, getPassiveHook } from './passiveHooks.js';

export { PASSIVE_HOOKS, MAX_CP, PLUGIN_INSTALL_COST, MAX_PLUGINS_1V1, MAX_PLUGINS_3V3 };

export const GUARD_ACTION = {
  id: '__guard__',
  name: '방어 & 집중 충전',
  type: null,
  kind: 'guard',
  cost: 0,
  priority: 2,
  vfx: 'SHIELD_DOME',
  intensity: 'medium',
  desc: '이번 턴 받는 피해 -40%, 즉시 +25 TK 충전 · 피격 방어 성공 시 +1 CP & 다음 공격 +15% (연속 사용 불가)'
};

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function createMulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return function mulberry32() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function nextStateRandom(state) {
  if (state._customRng && typeof state._customRngFn === 'function') {
    return state._customRngFn();
  }
  const next = ((state.rngState >>> 0) + 0x6D2B79F5) >>> 0;
  state.rngState = next;
  let t = Math.imul(next ^ (next >>> 15), 1 | next);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function attachStateRng(state, opts = {}) {
  const customRng = typeof opts === 'function' ? opts : opts.rng;
  if (typeof customRng === 'function') {
    state._customRng = true;
    state._customRngFn = customRng;
    state.rng = customRng;
  } else {
    const seed = (opts.seed != null ? (opts.seed >>> 0) : (state.seed != null ? (state.seed >>> 0) : (Date.now() >>> 0))) || 1;
    state.seed = seed;
    state.rngState = state.rngState != null ? (state.rngState >>> 0) : seed;
    state._customRng = false;
    state._customRngFn = null;
    state.rng = () => nextStateRandom(state);
  }
  return state;
}

export function getMaxHpForAgent(agent) {
  const tpl = typeof agent === 'string' ? AGENT_MAP[agent] : agent;
  if (!tpl) throw new Error(`Unknown agent: ${agent}`);
  return Math.round(tpl.stats.hp * 1.8);
}

export function createFighter(agentId, side) {
  const tpl = AGENT_MAP[agentId];
  if (!tpl) throw new Error(`Unknown agent: ${agentId}`);
  const maxHp = getMaxHpForAgent(tpl);
  return {
    side,
    id: tpl.id,
    agent: tpl,
    hp: maxHp,
    maxHp,
    tk: Math.round(tpl.stats.tk * 0.42),
    maxTk: tpl.stats.tk,
    baseAtk: tpl.stats.atk,
    baseDef: tpl.stats.def,
    baseSpd: tpl.stats.spd,
    modTimers: [],
    debuff: null,
    approval: false,
    guarding: false,
    usedGuardLastTurn: false,
    guardCounterReady: false,
    plugins: {},
    pluginUses: {},
    nextBoost: 1.0,
    nextFree: false,
    critBuff: { val: 0, turns: 0 },
    regen: { pct: 0, turns: 0 },
    pendingHits: [],
    lastAttackSkill: null,
    lastHitType: null,
    attackCount: 0,
    devinAtkBonus: 0,
    tourneyAtkBonus: 0,
    tourneyWeakShield: false,
    enteredOnce: false,
    faintEmitted: false,
    flags: {
      museVmUsed: false,
      pickleResetUsed: false,
      ghAsyncUsed: false,
      ghTagGiftCount: 0
    },
    synergyBonuses: {
      atkPct: 0,
      defPct: 0,
      spdPct: 0,
      skillPowerPct: 0,
      critBonus: 0,
      tkCostReduce: 0,
      openingTk: 0,
      openingApprovalLead: false,
      statusResist: 0
    },
    telemetry: {
      totalDamageDealt: 0,
      maxSingleHit: 0,
      crits: 0,
      kos: 0,
      tkSpent: 0,
      skillsUsed: 0
    }
  };
}

export function createBattleState(playerAgentId, enemyAgentId, opts = {}) {
  const normOpts = typeof opts === 'function' ? { rng: opts } : (opts || {});
  const p = createFighter(playerAgentId, 'player');
  const e = createFighter(enemyAgentId, 'enemy');
  const state = {
    turn: 1,
    winner: null,
    seed: normOpts.seed != null ? ((normOpts.seed >>> 0) || 1) : ((Date.now() >>> 0) || 1),
    rngState: null,
    isTeam3v3: false,
    isAlternating2P: !!normOpts.isAlternating2P,
    teams: { player: [p], enemy: [e] },
    activeIdx: { player: 0, enemy: 0 },
    fighters: { player: p, enemy: e },
    sidePendingHits: { player: [], enemy: [] },
    synergies: { player: [], enemy: [] },
    synergiesApplied: false,
    cp: { player: 0, enemy: 0 },
    pluginsInstalledCount: { player: 0, enemy: 0 },
    installedPluginIds: { player: [], enemy: [] },
    pluginDrafts: { player: [], enemy: [] },
    counterActionTriggered: { player: false, enemy: false },
    tourneyPrechargeCp: !!normOpts.tourneyPrechargeCp,
    tourneyPrechargeApplied: false
  };
  return attachStateRng(state, normOpts);
}

export function createTeamBattleState(playerIds, enemyIds, opts = {}) {
  const normOpts = typeof opts === 'function' ? { rng: opts } : (opts || {});
  const pTeam = playerIds.map(id => createFighter(id, 'player'));
  const eTeam = enemyIds.map(id => createFighter(id, 'enemy'));
  const pSyns = evaluateTeamSynergies(playerIds);
  const eSyns = evaluateTeamSynergies(enemyIds);
  const pBonus = aggregateSynergyBonuses(pSyns);
  const eBonus = aggregateSynergyBonuses(eSyns);
  for (const f of pTeam) f.synergyBonuses = { ...pBonus };
  for (const f of eTeam) f.synergyBonuses = { ...eBonus };
  const state = {
    turn: 1,
    winner: null,
    seed: normOpts.seed != null ? ((normOpts.seed >>> 0) || 1) : ((Date.now() >>> 0) || 1),
    rngState: null,
    isTeam3v3: true,
    isAlternating2P: false,
    teams: { player: pTeam, enemy: eTeam },
    activeIdx: { player: 0, enemy: 0 },
    fighters: { player: pTeam[0], enemy: eTeam[0] },
    sidePendingHits: { player: [], enemy: [] },
    synergies: { player: pSyns, enemy: eSyns },
    synergiesApplied: false,
    cp: { player: 0, enemy: 0 },
    pluginsInstalledCount: { player: 0, enemy: 0 },
    installedPluginIds: { player: [], enemy: [] },
    pluginDrafts: { player: [], enemy: [] },
    counterActionTriggered: { player: false, enemy: false },
    tourneyPrechargeCp: false,
    tourneyPrechargeApplied: false
  };
  return attachStateRng(state, normOpts);
}

function cloneFighter(f) {
  return {
    side: f.side,
    id: f.id,
    agent: f.agent,
    hp: f.hp,
    maxHp: f.maxHp,
    tk: f.tk,
    maxTk: f.maxTk,
    baseAtk: f.baseAtk,
    baseDef: f.baseDef,
    baseSpd: f.baseSpd,
    modTimers: f.modTimers.map(m => ({ stat: m.stat, val: m.val, turns: m.turns, justApplied: !!m.justApplied })),
    debuff: f.debuff ? { id: f.debuff.id, turns: f.debuff.turns, justApplied: !!f.debuff.justApplied } : null,
    approval: f.approval,
    guarding: f.guarding,
    usedGuardLastTurn: f.usedGuardLastTurn,
    guardCounterReady: !!f.guardCounterReady,
    plugins: f.plugins ? { ...f.plugins } : {},
    pluginUses: f.pluginUses ? { ...f.pluginUses } : {},
    nextBoost: f.nextBoost,
    nextFree: f.nextFree,
    critBuff: { val: f.critBuff.val, turns: f.critBuff.turns, justApplied: !!f.critBuff.justApplied },
    regen: { pct: f.regen.pct, turns: f.regen.turns },
    pendingHits: f.pendingHits ? f.pendingHits.map(p => ({ ...p })) : [],
    lastAttackSkill: f.lastAttackSkill,
    lastHitType: f.lastHitType,
    attackCount: f.attackCount,
    devinAtkBonus: f.devinAtkBonus,
    tourneyAtkBonus: f.tourneyAtkBonus,
    tourneyWeakShield: f.tourneyWeakShield,
    enteredOnce: f.enteredOnce,
    faintEmitted: f.faintEmitted,
    flags: { ...f.flags },
    synergyBonuses: { ...f.synergyBonuses },
    telemetry: { ...f.telemetry }
  };
}

export function cloneBattleState(state, opts = {}) {
  const pTeam = state.teams.player.map(cloneFighter);
  const eTeam = state.teams.enemy.map(cloneFighter);
  const pIdx = state.activeIdx.player;
  const eIdx = state.activeIdx.enemy;
  const cloned = {
    turn: state.turn,
    winner: state.winner,
    seed: state.seed,
    rngState: state.rngState,
    isTeam3v3: state.isTeam3v3,
    isAlternating2P: state.isAlternating2P,
    teams: { player: pTeam, enemy: eTeam },
    activeIdx: { player: pIdx, enemy: eIdx },
    fighters: { player: pTeam[pIdx], enemy: eTeam[eIdx] },
    sidePendingHits: {
      player: (state.sidePendingHits?.player || []).map(h => ({ ...h })),
      enemy: (state.sidePendingHits?.enemy || []).map(h => ({ ...h }))
    },
    synergies: {
      player: (state.synergies?.player || []).map(s => ({ ...s, matchedIds: [...(s.matchedIds || [])] })),
      enemy: (state.synergies?.enemy || []).map(s => ({ ...s, matchedIds: [...(s.matchedIds || [])] }))
    },
    synergiesApplied: !!state.synergiesApplied,
    cp: {
      player: state.cp?.player || 0,
      enemy: state.cp?.enemy || 0
    },
    pluginsInstalledCount: {
      player: state.pluginsInstalledCount?.player || 0,
      enemy: state.pluginsInstalledCount?.enemy || 0
    },
    installedPluginIds: {
      player: [...(state.installedPluginIds?.player || [])],
      enemy: [...(state.installedPluginIds?.enemy || [])]
    },
    pluginDrafts: {
      player: [...(state.pluginDrafts?.player || [])],
      enemy: [...(state.pluginDrafts?.enemy || [])]
    },
    counterActionTriggered: {
      player: !!state.counterActionTriggered?.player,
      enemy: !!state.counterActionTriggered?.enemy
    },
    tourneyPrechargeCp: !!state.tourneyPrechargeCp,
    tourneyPrechargeApplied: !!state.tourneyPrechargeApplied
  };

  if (typeof opts.rng === 'function') {
    return attachStateRng(cloned, { rng: opts.rng });
  }
  if (opts.seed != null) {
    cloned.seed = (opts.seed >>> 0) || 1;
    cloned.rngState = cloned.seed;
    return attachStateRng(cloned, { seed: cloned.seed });
  }
  if (state._customRng && typeof state._customRngFn === 'function') {
    return attachStateRng(cloned, { rng: state._customRngFn });
  }
  return attachStateRng(cloned, {});
}

function serializeFighter(f) {
  const { agent, ...rest } = f;
  return {
    ...rest,
    guardCounterReady: !!f.guardCounterReady,
    plugins: f.plugins ? { ...f.plugins } : {},
    pluginUses: f.pluginUses ? { ...f.pluginUses } : {},
    modTimers: f.modTimers.map(m => ({ ...m })),
    debuff: f.debuff ? { ...f.debuff } : null,
    critBuff: { ...f.critBuff },
    regen: { ...f.regen },
    pendingHits: (f.pendingHits || []).map(p => ({ ...p })),
    lastAttackSkill: f.lastAttackSkill ? { ...f.lastAttackSkill, plugin: null } : null,
    flags: { ...f.flags },
    synergyBonuses: { ...f.synergyBonuses },
    telemetry: { ...f.telemetry }
  };
}

export function serializeBattleState(state) {
  const payload = {
    version: 2,
    turn: state.turn,
    winner: state.winner,
    seed: state.seed ?? 1,
    rngState: state.rngState ?? (state.seed ?? 1),
    isTeam3v3: !!state.isTeam3v3,
    isAlternating2P: !!state.isAlternating2P,
    activeIdx: { ...state.activeIdx },
    teams: {
      player: state.teams.player.map(serializeFighter),
      enemy: state.teams.enemy.map(serializeFighter)
    },
    sidePendingHits: {
      player: (state.sidePendingHits?.player || []).map(h => ({ ...h })),
      enemy: (state.sidePendingHits?.enemy || []).map(h => ({ ...h }))
    },
    synergies: {
      player: (state.synergies?.player || []).map(s => ({ id: s.id, matchedIds: [...(s.matchedIds || [])], count: s.count })),
      enemy: (state.synergies?.enemy || []).map(s => ({ id: s.id, matchedIds: [...(s.matchedIds || [])], count: s.count }))
    },
    synergiesApplied: !!state.synergiesApplied,
    cp: {
      player: state.cp?.player || 0,
      enemy: state.cp?.enemy || 0
    },
    pluginsInstalledCount: {
      player: state.pluginsInstalledCount?.player || 0,
      enemy: state.pluginsInstalledCount?.enemy || 0
    },
    installedPluginIds: {
      player: [...(state.installedPluginIds?.player || [])],
      enemy: [...(state.installedPluginIds?.enemy || [])]
    },
    pluginDrafts: {
      player: [...(state.pluginDrafts?.player || [])],
      enemy: [...(state.pluginDrafts?.enemy || [])]
    },
    counterActionTriggered: {
      player: !!state.counterActionTriggered?.player,
      enemy: !!state.counterActionTriggered?.enemy
    },
    tourneyPrechargeCp: !!state.tourneyPrechargeCp,
    tourneyPrechargeApplied: !!state.tourneyPrechargeApplied
  };
  return JSON.stringify(payload);
}

export function deserializeBattleState(json, opts = {}) {
  const raw = typeof json === 'string' ? JSON.parse(json) : json;
  const rehydrateFighter = (f) => {
    const tpl = AGENT_MAP[f.id];
    if (!tpl) throw new Error(`Unknown agent in serialized state: ${f.id}`);
    return {
      ...f,
      agent: tpl,
      guardCounterReady: !!f.guardCounterReady,
      plugins: f.plugins ? { ...f.plugins } : {},
      pluginUses: f.pluginUses ? { ...f.pluginUses } : {},
      modTimers: (f.modTimers || []).map(m => ({ ...m })),
      debuff: f.debuff ? { ...f.debuff } : null,
      critBuff: f.critBuff ? { ...f.critBuff } : { val: 0, turns: 0 },
      regen: f.regen ? { ...f.regen } : { pct: 0, turns: 0 },
      pendingHits: (f.pendingHits || []).map(p => ({ ...p })),
      lastAttackSkill: f.lastAttackSkill ? { ...f.lastAttackSkill } : null,
      flags: { ...f.flags },
      synergyBonuses: { ...f.synergyBonuses },
      telemetry: { ...f.telemetry }
    };
  };
  const rehydrateSyn = (s) => {
    const tpl = SYNERGY_MAP[s.id];
    return tpl ? { ...tpl, matchedIds: [...(s.matchedIds || [])], count: s.count } : { ...s };
  };
  const pTeam = raw.teams.player.map(rehydrateFighter);
  const eTeam = raw.teams.enemy.map(rehydrateFighter);
  const pIdx = raw.activeIdx?.player || 0;
  const eIdx = raw.activeIdx?.enemy || 0;

  const state = {
    turn: raw.turn ?? 1,
    winner: raw.winner ?? null,
    seed: (raw.seed >>> 0) || 1,
    rngState: (raw.rngState >>> 0) || ((raw.seed >>> 0) || 1),
    isTeam3v3: !!raw.isTeam3v3,
    isAlternating2P: !!raw.isAlternating2P,
    teams: { player: pTeam, enemy: eTeam },
    activeIdx: { player: pIdx, enemy: eIdx },
    fighters: { player: pTeam[pIdx], enemy: eTeam[eIdx] },
    sidePendingHits: {
      player: (raw.sidePendingHits?.player || []).map(h => ({ ...h })),
      enemy: (raw.sidePendingHits?.enemy || []).map(h => ({ ...h }))
    },
    synergies: {
      player: (raw.synergies?.player || []).map(rehydrateSyn),
      enemy: (raw.synergies?.enemy || []).map(rehydrateSyn)
    },
    synergiesApplied: !!raw.synergiesApplied,
    cp: {
      player: raw.cp?.player || 0,
      enemy: raw.cp?.enemy || 0
    },
    pluginsInstalledCount: {
      player: raw.pluginsInstalledCount?.player || 0,
      enemy: raw.pluginsInstalledCount?.enemy || 0
    },
    installedPluginIds: {
      player: [...(raw.installedPluginIds?.player || [])],
      enemy: [...(raw.installedPluginIds?.enemy || [])]
    },
    pluginDrafts: {
      player: [...(raw.pluginDrafts?.player || [])],
      enemy: [...(raw.pluginDrafts?.enemy || [])]
    },
    counterActionTriggered: {
      player: !!raw.counterActionTriggered?.player,
      enemy: !!raw.counterActionTriggered?.enemy
    },
    tourneyPrechargeCp: !!raw.tourneyPrechargeCp,
    tourneyPrechargeApplied: !!raw.tourneyPrechargeApplied
  };
  return attachStateRng(state, opts);
}

// ==================== v4.0 MCP SKILL PLUGIN LIFECYCLE ====================
export function getMaxPluginsAllowed(state) {
  return state?.isTeam3v3 ? MAX_PLUGINS_3V3 : MAX_PLUGINS_1V1;
}

export function ensurePluginDraft(state, side) {
  if (!state || !state.fighters?.[side]) return [];
  if (!state.cp) state.cp = { player: 0, enemy: 0 };
  if (!state.pluginsInstalledCount) state.pluginsInstalledCount = { player: 0, enemy: 0 };
  if (!state.installedPluginIds) state.installedPluginIds = { player: [], enemy: [] };
  if (!state.pluginDrafts) state.pluginDrafts = { player: [], enemy: [] };

  if ((state.cp[side] || 0) < PLUGIN_INSTALL_COST) return state.pluginDrafts[side];
  if ((state.pluginsInstalledCount[side] || 0) >= getMaxPluginsAllowed(state)) return state.pluginDrafts[side];
  if (state.pluginDrafts[side].length > 0) return state.pluginDrafts[side];

  const fighter = state.fighters[side];
  const installedSet = new Set(state.installedPluginIds[side] || []);
  const eligible = PLUGINS.filter(p =>
    !installedSet.has(p.id) &&
    fighter.agent.skills.some((_, idx) => canAttachPlugin(fighter, idx, p).ok)
  );

  // Deterministic Fisher-Yates shuffle using state PRNG
  const pool = [...eligible];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(nextStateRandom(state) * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }

  state.pluginDrafts[side] = pool.slice(0, 3).map(p => p.id);
  return state.pluginDrafts[side];
}

function revalidatePluginDraftForActiveFighter(state, side) {
  if (!state || !state.fighters?.[side]) return [];
  if (!state.pluginDrafts) state.pluginDrafts = { player: [], enemy: [] };
  const fighter = state.fighters[side];
  const installedSet = new Set(state.installedPluginIds?.[side] || []);
  const currentDraft = state.pluginDrafts[side] || [];
  const kept = currentDraft.filter(pid =>
    !installedSet.has(pid) &&
    Boolean(PLUGIN_MAP[pid]) &&
    fighter.agent.skills.some((_, idx) => canAttachPlugin(fighter, idx, pid).ok)
  );

  const canDraft = (state.cp?.[side] || 0) >= PLUGIN_INSTALL_COST &&
    (state.pluginsInstalledCount?.[side] || 0) < getMaxPluginsAllowed(state);
  if (!canDraft) {
    state.pluginDrafts[side] = kept;
    return kept;
  }

  if (kept.length < 3) {
    const keptSet = new Set(kept);
    const remaining = PLUGINS.filter(p =>
      !installedSet.has(p.id) &&
      !keptSet.has(p.id) &&
      fighter.agent.skills.some((_, idx) => canAttachPlugin(fighter, idx, p).ok)
    );
    const pool = [...remaining];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(nextStateRandom(state) * (i + 1));
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    while (kept.length < 3 && pool.length > 0) {
      kept.push(pool.shift().id);
    }
  }

  state.pluginDrafts[side] = kept;
  return kept;
}

export function hasAttachablePluginInDraft(state, side) {
  if (!state || state.winner || !state.fighters?.[side]) return false;
  if ((state.cp?.[side] || 0) < PLUGIN_INSTALL_COST) return false;
  if ((state.pluginsInstalledCount?.[side] || 0) >= getMaxPluginsAllowed(state)) return false;
  const draft = state.pluginDrafts?.[side] || [];
  if (draft.length === 0) return false;
  const fighter = state.fighters[side];
  const skills = fighter.agent?.skills || [];
  for (let d = 0; d < draft.length; d++) {
    const pid = draft[d];
    for (let s = 0; s < skills.length; s++) {
      if (canInstallPlugin(state, side, s, pid).ok) return true;
    }
  }
  return false;
}

export function canInstallPlugin(state, side, skillIdx, pluginId) {
  if (!state || !state.fighters?.[side]) return { ok: false, reason: '유효하지 않은 전투 상태' };
  if (state.winner) return { ok: false, reason: '이미 종료된 전투' };
  if ((state.cp?.[side] || 0) < PLUGIN_INSTALL_COST) {
    return { ok: false, reason: `CP 부족 (${PLUGIN_INSTALL_COST} CP 필요)` };
  }
  if ((state.pluginsInstalledCount?.[side] || 0) >= getMaxPluginsAllowed(state)) {
    return { ok: false, reason: '최대 플러그인 장착 횟수 도달' };
  }
  const plugin = PLUGIN_MAP[pluginId];
  if (!plugin) return { ok: false, reason: '알 수 없는 플러그인' };
  if ((state.installedPluginIds?.[side] || []).includes(pluginId)) {
    return { ok: false, reason: '이미 이번 전투에 장착한 플러그인' };
  }
  const draft = state.pluginDrafts?.[side] || [];
  if (draft.length > 0 && !draft.includes(pluginId)) {
    return { ok: false, reason: '현재 드래프트 목록에 없는 플러그인' };
  }
  return canAttachPlugin(state.fighters[side], skillIdx, plugin);
}

export function installSkillPlugin(state, side, skillIdx, pluginId) {
  const check = canInstallPlugin(state, side, skillIdx, pluginId);
  if (!check.ok) {
    return { ok: false, reason: check.reason, events: [] };
  }

  const fighter = state.fighters[side];
  const plugin = PLUGIN_MAP[pluginId];
  const baseSkill = fighter.agent.skills[skillIdx];

  state.cp[side] = Math.max(0, (state.cp[side] || 0) - PLUGIN_INSTALL_COST);
  if (!fighter.plugins) fighter.plugins = {};
  if (!fighter.pluginUses) fighter.pluginUses = {};
  fighter.plugins[skillIdx] = plugin.id;
  fighter.pluginUses[skillIdx] = 0;

  state.pluginsInstalledCount[side] = (state.pluginsInstalledCount[side] || 0) + 1;
  state.installedPluginIds[side].push(plugin.id);
  state.pluginDrafts[side] = [];

  if (state.cp[side] >= PLUGIN_INSTALL_COST && state.pluginsInstalledCount[side] < getMaxPluginsAllowed(state)) {
    ensurePluginDraft(state, side);
  }

  const ev = {
    type: 'PLUGIN_INSTALLED',
    side,
    fighterId: fighter.id,
    skillIdx,
    skillId: baseSkill.id,
    skillName: baseSkill.name,
    pluginId: plugin.id,
    pluginName: plugin.name,
    pluginIcon: plugin.icon,
    pluginBadge: plugin.badge,
    pluginColor: plugin.color,
    pluginHex: plugin.hex,
    cpRemaining: state.cp[side],
    message: `🔌 ${fighter.agent.name}의 【${baseSkill.name}】에 [${plugin.icon} ${plugin.name}] 플러그인 핫플러그 장착!`
  };

  return { ok: true, events: [ev] };
}

export function getAliveBench(state, side) {
  const active = state.activeIdx[side];
  return state.teams[side]
    .map((fighter, idx) => ({ fighter, idx }))
    .filter(x => x.idx !== active && x.fighter.hp > 0);
}

export function getTeamAliveCount(state, side) {
  return state.teams[side].filter(f => f.hp > 0).length;
}

export function switchFighter(state, side, newIdx) {
  const events = [];
  const team = state.teams[side];
  if (!team || newIdx < 0 || newIdx >= team.length || newIdx === state.activeIdx[side]) return events;
  if (team[newIdx].hp <= 0) return events;

  const outgoing = state.fighters[side];
  const incoming = team[newIdx];
  const oppSide = side === 'player' ? 'enemy' : 'player';
  const opp = state.fighters[oppSide];

  // Clear temporary turn-only flags on outgoing
  outgoing.guarding = false;
  outgoing.usedGuardLastTurn = false;
  outgoing.guardCounterReady = false;

  // Dispatch onSwitchOut passive hook (e.g. GitHub Copilot 3vs3 tag-out gift)
  let giftNote = '';
  const outHook = getPassiveHook(outgoing);
  if (outHook?.onSwitchOut) {
    giftNote = outHook.onSwitchOut({ state, outgoing, incoming, side, events }) || '';
  }

  state.activeIdx[side] = newIdx;
  state.fighters[side] = incoming;

  events.push({
    type: 'SWITCH',
    side,
    newIdx,
    agent: incoming.agent,
    message: `🔄 ${josa(outgoing.agent.name, '이/가')} 물러나고 ${josa(incoming.agent.name, '이/가')} 출전했다!${giftNote}`
  });

  // Dispatch onSwitchIn passive hook (e.g. Kakao Seontok first-time entry)
  const inHook = getPassiveHook(incoming);
  if (inHook?.onSwitchIn) {
    inHook.onSwitchIn({ state, incoming, opponent: opp, side, events });
  }
  incoming.enteredOnce = true;

  revalidatePluginDraftForActiveFighter(state, side);

  return events;
}

export function getEffectiveSkillCost(fighter, skill) {
  if (!skill || skill.kind === 'guard' || skill.kind === 'switch') return 0;
  const eff = getEffectiveSkill(fighter, skill);
  if (fighter.nextFree && eff.kind === 'attack') return 0;
  let cost = eff.cost || 0;
  if (cost > 0) {
    const hook = getPassiveHook(fighter);
    if (hook?.onSkillCost) {
      cost = hook.onSkillCost({ fighter, skill: eff, cost });
    }
    if (cost > 0 && fighter.synergyBonuses?.tkCostReduce > 0) {
      cost = Math.max(0, cost - fighter.synergyBonuses.tkCostReduce);
    }
  }
  return cost;
}

export function canUseAction(fighter, action) {
  if (!action) return { ok: false, reason: '선택 불가' };
  if (action.kind === 'switch') return { ok: true };
  if (action.kind === 'guard') {
    if (fighter.usedGuardLastTurn) return { ok: false, reason: '연속 방어 불가' };
    return { ok: true };
  }
  const eff = getEffectiveSkill(fighter, action) || action;
  const baseCost = eff.baseCost != null ? eff.baseCost : (action.baseCost != null ? action.baseCost : (action.cost || 0));
  if (fighter.debuff?.id === 'BLOCKED' && baseCost >= 30) {
    return { ok: false, reason: '🔒 접근 차단 (30 TK↑ 봉인)' };
  }
  const cost = getEffectiveSkillCost(fighter, eff);
  if (fighter.tk < cost) {
    // Allow Skill 0 / 0-TK basic fallback when overclock_burst raises cost above remaining TK (prevents 2P/3v3 soft-lock)
    if ((eff.skillIdx === 0 || baseCost === 0) && eff.pluginId === 'overclock_burst') {
      return { ok: true };
    }
    return { ok: false, reason: `토큰 부족 (${cost} TK 필요)` };
  }
  return { ok: true };
}

export function getStat(fighter, stat, opts = {}) {
  const base = stat === 'atk' ? fighter.baseAtk : stat === 'def' ? fighter.baseDef : fighter.baseSpd;
  let pct = 0;
  for (const m of fighter.modTimers) {
    if (m.stat !== stat) continue;
    if (opts.ignorePosMods && m.val > 0) continue;
    pct += m.val;
  }
  if (stat === 'atk') pct += fighter.devinAtkBonus + (fighter.tourneyAtkBonus || 0) + (fighter.synergyBonuses?.atkPct || 0);
  if (stat === 'def') pct += (fighter.synergyBonuses?.defPct || 0);
  if (stat === 'spd') pct += (fighter.synergyBonuses?.spdPct || 0);
  if (stat === 'spd' && fighter.debuff?.id === 'RATE_LIMIT') pct -= 35;
  pct = clamp(pct, -50, 80);
  return Math.max(10, Math.round(base * (1 + pct / 100)));
}

function resolveHitChance(state, actor, target, skill) {
  const actorHook = getPassiveHook(actor);
  const targetHook = getPassiveHook(target);
  const atkAcc = actorHook?.onAccuracyCheck?.({ state, actor, target, skill, role: 'attacker' });
  const sureHit = Boolean(atkAcc?.sureHit);
  if (sureHit) return { sureHit: true, hitChance: 1.0 };

  let hitChance = 1.0;
  if (actor.debuff?.id === 'HALLUCINATION') hitChance -= 0.25;
  const defAcc = targetHook?.onAccuracyCheck?.({ state, actor, target, skill, role: 'defender' });
  if (defAcc?.hitChanceDelta) hitChance += defAcc.hitChanceDelta;
  return { sureHit: false, hitChance: clamp(hitChance, 0.1, 1.0) };
}

function computeAttackParams(state, actor, target, action, actedFirst, { previewMode = false, isSecondMover = false, firstMoverHitTarget = false } = {}) {
  const fx = action.effects || {};
  const hits = action.hits || 1;
  let typeMult = getTypeMultiplier(action.type, target.agent.type, state.isTeam3v3);
  if (target.tourneyWeakShield && typeMult > 1.0) typeMult = 1.0;
  const stab = action.type === actor.agent.type ? 1.15 : 1.0;

  let basePower = action.power || 40;
  if (fx.turnScalePower) {
    basePower += Math.min(fx.turnScaleMax || 30, (state.turn - 1) * fx.turnScalePower);
  }
  if (fx.bonusIfDebuffed && target.debuff) basePower *= fx.bonusIfDebuffed;
  if (fx.bonusIfHighHp && target.hp / target.maxHp >= 0.5) basePower *= fx.bonusIfHighHp;

  const actorHasBuff = actor.modTimers.some(m => m.val > 0) || actor.critBuff.turns > 0 || actor.approval || actor.regen.turns > 0;
  const targetDispelled = previewMode && Boolean(fx.dispelEnemy);
  const targetHasBuff = targetDispelled
    ? false
    : (target.modTimers.some(m => m.val > 0) || target.critBuff.turns > 0 || target.approval);
  const effectiveTargetApproval = targetDispelled ? false : target.approval;

  if (fx.bonusIfSelfBuffed && actorHasBuff) basePower *= fx.bonusIfSelfBuffed;
  if (fx.executeThreshold && target.hp / target.maxHp <= fx.executeThreshold) basePower *= fx.executeBonus;
  if (fx.fasterBonus && getStat(actor, 'spd') > getStat(target, 'spd')) basePower *= fx.fasterBonus;

  let brokeShieldByBreaker = false;
  if (fx.shieldBreaker && effectiveTargetApproval) {
    basePower *= fx.shieldBreaker;
    brokeShieldByBreaker = true;
  }

  let atkStat = fx.useDefAsAtk ? getStat(actor, 'def') : getStat(actor, 'atk');
  const rawTargetDef = targetDispelled
    ? getStat(target, 'def', { ignorePosMods: true })
    : getStat(target, 'def');
  let defStat = fx.ignoreDefBuff ? Math.min(target.baseDef, rawTargetDef) : rawTargetDef;
  let critChance = 0.08 + (fx.bonusCrit || 0) + (actor.critBuff.turns > 0 ? actor.critBuff.val : 0) + (actor.synergyBonuses?.critBonus || 0);

  // Dispatch attacker passive damage hook
  const actorHook = getPassiveHook(actor);
  if (actorHook?.onDamageCalc) {
    const mod = actorHook.onDamageCalc({
      state,
      actor,
      target,
      skill: action,
      hits,
      actedFirst,
      targetHasBuff,
      basePower,
      atkStat,
      defStat,
      critChance
    });
    if (mod) {
      if (mod.basePower != null) basePower = mod.basePower;
      if (mod.atkStat != null) atkStat = mod.atkStat;
      if (mod.defStat != null) defStat = mod.defStat;
      if (mod.critChance != null) critChance = mod.critChance;
    }
  }

  if (actor.synergyBonuses?.skillPowerPct > 0) {
    basePower *= (1 + actor.synergyBonuses.skillPowerPct / 100);
  }

  // v4.1 Honest Second-Mover Counter Bonus (+3%), Local 2P turbo_priority (+15%), Guard Counter Bonus & Conditional Plugin Damage
  if (state.isAlternating2P && action.pluginId === 'turbo_priority') {
    basePower *= 1.15;
  }
  if (isSecondMover && firstMoverHitTarget) {
    basePower *= 1.03;
  }
  if (isSecondMover && action.pluginId === 'guardrail_counter') {
    const basePct = action.plugin?.effects?.basePowerPct ?? 16;
    const addPct = action.plugin?.effects?.secondMoverPowerPct ?? 12;
    basePower *= (1 + (basePct + addPct) / 100) / (1 + basePct / 100);
  }
  if (actor.guardCounterReady) {
    basePower *= 1.15;
  }
  if (action.pluginId === 'glitch_payload' && target.debuff) {
    basePower *= (1 + (action.plugin?.effects?.debuffedPowerPct ?? 26) / 100);
  }

  basePower *= actor.nextBoost;

  critChance = clamp(critChance, 0, 1);

  return {
    fx,
    hits,
    typeMult,
    stab,
    basePower,
    atkStat,
    defStat,
    critChance,
    pluginSecondHitCritBonus: action.pluginSecondHitCritBonus || 0,
    effectiveTargetApproval,
    brokeShieldByBreaker
  };
}

export function calculateDamagePreview(state, actor, target, rawSkill, opts = {}) {
  if (!rawSkill || (rawSkill.kind !== 'attack' && rawSkill.kind !== 'copy')) {
    return {
      min: 0,
      max: 0,
      avg: 0,
      expected: 0,
      hits: 0,
      typeMult: 1.0,
      stab: 1.0,
      critChance: 0,
      hitChance: 1.0,
      isSureHit: true,
      effectiveCost: getEffectiveSkillCost(actor, rawSkill),
      canKO: false,
      likelyKO: false,
      willBreakShield: false
    };
  }

  let action = getEffectiveSkill(actor, rawSkill);
  if (action.kind === 'copy') {
    const copyPluginId = action.pluginId;
    const copyPlugin = action.plugin;
    const copyPowerMult = copyPluginId === 'turbo_priority'
      ? (1 + (((action.basePriority || 0) >= 1 ? (copyPlugin?.effects?.alreadyPriorityPowerPct ?? 6) : (copyPlugin?.effects?.powerPct ?? 0)) / 100))
      : copyPluginId === 'prompt_cache'
        ? (1 + ((copyPlugin?.effects?.powerPct ?? 18) / 100))
        : copyPluginId === 'guardrail_counter'
          ? (1 + ((copyPlugin?.effects?.basePowerPct ?? 16) / 100))
          : copyPluginId === 'glitch_payload'
            ? (1 + ((copyPlugin?.effects?.basePowerPct ?? 8) / 100))
            : 1.0;
    if (target.lastAttackSkill) {
      action = {
        ...target.lastAttackSkill,
        cost: 0,
        power: Math.round((target.lastAttackSkill.power || 40) * copyPowerMult),
        pluginId: copyPluginId,
        plugin: copyPlugin,
        pluginSecondHitCritBonus: 0
      };
    } else {
      action = {
        ...action,
        kind: 'attack',
        power: Math.round(65 * copyPowerMult)
      };
    }
  }

  const actedFirst = opts.actedFirst != null
    ? Boolean(opts.actedFirst)
    : (opts.isSecondMover != null ? !opts.isSecondMover : ((action.priority || 0) > 0 || getStat(actor, 'spd') > getStat(target, 'spd')));
  const isSecondMover = opts.isSecondMover != null ? Boolean(opts.isSecondMover) : !actedFirst;
  const firstMoverHitTarget = opts.firstMoverHitTarget != null
    ? Boolean(opts.firstMoverHitTarget)
    : isSecondMover;

  const { sureHit, hitChance } = resolveHitChance(state, actor, target, action);
  const params = computeAttackParams(state, actor, target, action, actedFirst, { previewMode: true, isSecondMover, firstMoverHitTarget });
  const targetHook = getPassiveHook(target);
  const critAllowed = targetHook?.onCritCheck
    ? targetHook.onCritCheck({ state, actor, target, skill: action, isCrit: true }) !== false
    : true;
  const effCritChance = critAllowed ? params.critChance : 0;

  const basePerHit = params.basePower * (params.atkStat / params.defStat) * 0.36 * params.typeMult * params.stab;
  const targetApprovalForHit = params.effectiveTargetApproval && !params.brokeShieldByBreaker;

  let minTotal = 0;
  let maxTotal = 0;
  let avgTotal = 0;
  let expTotal = 0;

  for (let i = 0; i < params.hits; i++) {
    let dmgFactor = 1.0;
    if (targetHook?.onIncomingDamage) {
      dmgFactor = targetHook.onIncomingDamage({
        state,
        target,
        attackType: action.type,
        dmg: dmgFactor,
        isDelayed: false
      });
    }
    if (!params.fx.ignoreShield) {
      if (target.guarding) dmgFactor *= 0.60;
      if (targetApprovalForHit && i === 0) dmgFactor *= 0.50;
    }
    const perHit = basePerHit * dmgFactor;
    const hitCritChance = critAllowed
      ? clamp(params.critChance + (i === 1 ? (params.pluginSecondHitCritBonus || 0) : 0), 0, 1)
      : 0;
    const hitCritExpMult = 1 + hitCritChance * 0.4;
    minTotal += Math.max(3, Math.round(perHit * 0.93));
    maxTotal += Math.max(3, Math.round(perHit * 1.07));
    avgTotal += Math.max(3, Math.round(perHit));
    expTotal += Math.max(3, Math.round(perHit * hitCritExpMult));
  }

  // Include expected multibot_relay follow-up if this attack triggers it (every 2nd attack)
  let passiveBonus = 0;
  if (actor.agent.passive.id === 'multibot_relay' && ((actor.attackCount + 1) % 2 === 0)) {
    passiveBonus = Math.max(4, Math.round(21 * (params.atkStat / params.defStat) * 0.36 * params.typeMult));
  }

  const expected = Math.round((expTotal + passiveBonus) * hitChance);

  return {
    min: minTotal + passiveBonus,
    max: maxTotal + passiveBonus,
    avg: avgTotal + passiveBonus,
    expected,
    hits: params.hits,
    typeMult: params.typeMult,
    stab: params.stab,
    critChance: effCritChance,
    hitChance,
    isSureHit: sureHit,
    effectiveCost: getEffectiveSkillCost(actor, rawSkill),
    canKO: (minTotal + passiveBonus) >= target.hp && hitChance >= 0.99,
    likelyKO: expected >= target.hp,
    willBreakShield: Boolean(target.approval && (params.fx.shieldBreaker || params.fx.dispelEnemy || !params.fx.ignoreShield))
  };
}

export function applyOpeningPassives(state) {
  const events = [];
  if (state.tourneyPrechargeCp && !state.tourneyPrechargeApplied) {
    state.tourneyPrechargeApplied = true;
    const prevCp = state.cp?.player || 0;
    const nextCp = Math.min(MAX_CP, prevCp + 1);
    state.cp.player = nextCp;
    state.fighters.player.approval = true;
    ensurePluginDraft(state, 'player');
    events.push({
      type: 'CP_GAIN',
      side: 'player',
      amount: nextCp - prevCp,
      cp: nextCp,
      reason: 'tourney_precharge',
      message: `🔌 프리차지 코어 발동! 개전 +1 CP (${nextCp}/${MAX_CP}) & 🛡️ 승인 대기 획득!`
    });
  }
  if (state.isTeam3v3 && !state.synergiesApplied) {
    state.synergiesApplied = true;
    for (const side of ['player', 'enemy']) {
      const activeSyns = state.synergies?.[side] || [];
      for (const syn of activeSyns) {
        if (syn.effects?.openingTk > 0) {
          for (const tf of state.teams[side]) {
            tf.tk = Math.min(tf.maxTk, tf.tk + syn.effects.openingTk);
          }
        }
        if (syn.effects?.openingApprovalLead && state.teams[side]?.[0]) {
          state.teams[side][0].approval = true;
        }
        events.push({
          type: 'SYNERGY_TRIGGER',
          side,
          synergy: syn,
          matchedIds: syn.matchedIds,
          message: `🔗 ${side === 'player' ? '내 팀' : '상대 팀'} 시너지 [${syn.icon} ${syn.name}] 발동! (${syn.effectText})`
        });
      }
    }
  }
  for (const side of ['player', 'enemy']) {
    const f = state.fighters[side];
    const opp = state.fighters[side === 'player' ? 'enemy' : 'player'];
    const hook = getPassiveHook(f);
    if (hook?.onBattleStart) {
      hook.onBattleStart({ state, fighter: f, opponent: opp, side, events });
    }
    f.enteredOnce = true;
  }
  ensurePluginDraft(state, 'player');
  ensurePluginDraft(state, 'enemy');
  return events;
}

function addMod(fighter, stat, val, turns) {
  fighter.modTimers.push({ stat, val, turns, justApplied: true });
}

function applyDispel(target, events, reasonText = '제거되었다') {
  const hadPosBuff = target.modTimers.some(m => m.val > 0) || target.critBuff.turns > 0;
  const hadApproval = target.approval;
  target.modTimers = target.modTimers.filter(m => m.val < 0);
  target.critBuff = { val: 0, turns: 0 };
  target.approval = false;
  if (hadPosBuff || hadApproval) {
    events.push({
      type: 'INFO',
      side: target.side,
      message: `${target.agent.name}의 버프와 방어막이 ${reasonText}!`
    });
    return true;
  }
  return false;
}

function applyCleanse(fighter, events, reasonText = '해제되었다') {
  if (!fighter.debuff) return false;
  const statusName = STATUSES[fighter.debuff.id]?.name || fighter.debuff.id;
  fighter.debuff = null;
  events.push({
    type: 'INFO',
    side: fighter.side,
    message: `${fighter.agent.name}의 ${statusName} 상태가 ${reasonText}!`
  });
  return true;
}

function tryApplyDebuff(state, target, debuffId, chance, events, opts = {}) {
  if (!debuffId) return;
  const hook = getPassiveHook(target);

  if (hook?.onReceiveStatus) {
    const imm = hook.onReceiveStatus({ state, target, debuffId, phase: 'immune', events });
    if (imm?.immune) return;
  }

  let effChance = chance;
  if (hook?.onReceiveStatus) {
    const ch = hook.onReceiveStatus({ state, target, debuffId, chance: effChance, phase: 'chance', events });
    if (ch?.chance != null) effChance = ch.chance;
  }
  if (target.synergyBonuses?.statusResist > 0) effChance *= (1 - target.synergyBonuses.statusResist);
  if (opts.secondMoverResist) effChance *= 0.90;
  if (nextStateRandom(state) > effChance) return;

  if (hook?.onReceiveStatus) {
    const blk = hook.onReceiveStatus({ state, target, debuffId, phase: 'block', events });
    if (blk?.blocked) return;
  }

  let dur = STATUSES[debuffId].duration;
  if (hook?.onReceiveStatus) {
    const dr = hook.onReceiveStatus({ state, target, debuffId, duration: dur, phase: 'duration', events });
    if (dr?.duration != null) dur = dr.duration;
  }

  // OVERLOAD ticks immediately at end-of-turn (so dur=2 gives exact 2 ticks);
  // action/stat debuffs (BLOCKED, RATE_LIMIT, HALLUCINATION) skip same-turn decrement via justApplied.
  target.debuff = { id: debuffId, turns: dur, justApplied: debuffId !== 'OVERLOAD' };
  events.push({
    type: 'STATUS_APPLIED',
    side: target.side,
    statusId: debuffId,
    turns: dur,
    message: `${josa(target.agent.name, '이/가')} ${STATUSES[debuffId].icon} ${STATUSES[debuffId].name} 상태가 되었다!`
  });
}

function checkThresholdPassives(state, fighter, events) {
  if (fighter.hp <= 0) return;
  const hook = getPassiveHook(fighter);
  if (hook?.onThreshold) {
    hook.onThreshold({ state, fighter, events });
  }
}

function checkFaintOrWin(state, fallenSide, events) {
  const oppSide = fallenSide === 'player' ? 'enemy' : 'player';
  const fallen = state.fighters[fallenSide];
  if (fallen.faintEmitted) return;
  fallen.faintEmitted = true;
  const aliveBench = getAliveBench(state, fallenSide);

  if (state.isTeam3v3 && aliveBench.length > 0) {
    events.push({
      type: 'FAINT',
      side: fallenSide,
      needSwitch: true,
      message: `💥 ${fallen.agent.name} 서비스 다운! 다음 에이전트를 투입해야 한다!`
    });
  } else {
    state.winner = oppSide;
    events.push({
      type: 'KO',
      side: fallenSide,
      winner: oppSide,
      message: `💥 ${fallen.agent.name} 서비스 다운! ${state.fighters[oppSide].agent.name} 승리!`
    });
  }
}

export function resolveAlternatingOrder(state) {
  const p = state.fighters.player;
  const e = state.fighters.enemy;
  const pBonus = getPassiveHook(p)?.onTurnOrderPriority?.({ state, fighter: p, action: null })?.bonus || 0;
  const eBonus = getPassiveHook(e)?.onTurnOrderPriority?.({ state, fighter: e, action: null })?.bonus || 0;
  if (pBonus !== eBonus) return pBonus > eBonus ? ['player', 'enemy'] : ['enemy', 'player'];
  const pSpd = getStat(p, 'spd');
  const eSpd = getStat(e, 'spd');
  if (pSpd !== eSpd) return pSpd > eSpd ? ['player', 'enemy'] : ['enemy', 'player'];
  return nextStateRandom(state) < 0.5 ? ['player', 'enemy'] : ['enemy', 'player'];
}

export function resolveActionOrderDetailed(state, playerAction, enemyAction) {
  const p = state.fighters.player;
  const e = state.fighters.enemy;
  const pEff = getEffectiveSkill(p, playerAction) || playerAction;
  const eEff = getEffectiveSkill(e, enemyAction) || enemyAction;

  const pOrderHook = getPassiveHook(p)?.onTurnOrderPriority?.({ state, fighter: p, action: pEff }) || null;
  const eOrderHook = getPassiveHook(e)?.onTurnOrderPriority?.({ state, fighter: e, action: eEff }) || null;
  const pBasePrio = pEff.priority || 0;
  const eBasePrio = eEff.priority || 0;
  const pPrio = pBasePrio + (pOrderHook?.bonus || 0);
  const ePrio = eBasePrio + (eOrderHook?.bonus || 0);

  const prioLabel = (act, hookRes) => {
    if (hookRes?.label) return hookRes.label;
    if (act.kind === 'switch') return '🔄 최우선 교체 (+3)';
    if (act.kind === 'guard') return '🛡️ 선제 방어 (+2)';
    if (act.pluginId === 'turbo_priority' && (act.priority || 0) >= 1) return `⚡ 인터럽트 선제 (+${act.priority})`;
    if ((act.priority || 0) >= 1) return `⚡ 선제 스킬 (+${act.priority})`;
    return '⚡ 우선도 우위';
  };

  if (pPrio !== ePrio) {
    const first = pPrio > ePrio ? 'player' : 'enemy';
    const second = first === 'player' ? 'enemy' : 'player';
    const firstAct = first === 'player' ? pEff : eEff;
    const firstHook = first === 'player' ? pOrderHook : eOrderHook;
    return {
      order: [first, second],
      reasonFirst: prioLabel(firstAct, firstHook),
      reasonSecond: '🔥 후공 반격 (+3%)'
    };
  }

  const pSpd = getStat(p, 'spd');
  const eSpd = getStat(e, 'spd');
  if (pSpd !== eSpd) {
    const first = pSpd > eSpd ? 'player' : 'enemy';
    const second = first === 'player' ? 'enemy' : 'player';
    const fast = Math.max(pSpd, eSpd);
    const slow = Math.min(pSpd, eSpd);
    return {
      order: [first, second],
      reasonFirst: `⚡ SPD 우위 (${fast} > ${slow})`,
      reasonSecond: `🔥 후공 반격 (SPD ${slow} · +3%)`
    };
  }

  const first = nextStateRandom(state) < 0.5 ? 'player' : 'enemy';
  const second = first === 'player' ? 'enemy' : 'player';
  return {
    order: [first, second],
    reasonFirst: `🎲 동속 선공 (SPD ${pSpd})`,
    reasonSecond: `🔥 후공 반격 (동속 ${pSpd} · +3%)`
  };
}

export function resolveActionOrder(state, playerAction, enemyAction) {
  return resolveActionOrderDetailed(state, playerAction, enemyAction).order;
}

export function executeSingleAction(state, side, rawAction, actedFirstOrMeta = false) {
  const events = [];
  const actor = state.fighters[side];
  const oppSide = side === 'player' ? 'enemy' : 'player';
  const target = state.fighters[oppSide];

  if (actor.hp <= 0 || state.winner) return events;

  const hasTurnMeta = Boolean(actedFirstOrMeta && typeof actedFirstOrMeta === 'object');
  const turnMeta = hasTurnMeta ? (actedFirstOrMeta.turnMeta || actedFirstOrMeta) : null;
  const isSecondMover = hasTurnMeta
    ? Boolean(actedFirstOrMeta.isSecondMover ?? (actedFirstOrMeta.actedFirst === false))
    : !Boolean(actedFirstOrMeta);
  const actedFirst = hasTurnMeta
    ? Boolean(actedFirstOrMeta.actedFirst ?? !isSecondMover)
    : Boolean(actedFirstOrMeta);

  // Switch action (3vs3)
  if (rawAction.kind === 'switch') {
    return switchFighter(state, side, rawAction.switchIdx);
  }

  // Rate limit stall check
  if (actor.debuff?.id === 'RATE_LIMIT' && nextStateRandom(state) < 0.25) {
    actor.guarding = false;
    actor.usedGuardLastTurn = false;
    events.push({
      type: 'STALLED',
      side,
      message: `⚡ ${josa(actor.agent.name, '은/는')} 레이트 리밋으로 응답이 지연되었다!`
    });
    return events;
  }

  // Guard & Charge
  if (rawAction.kind === 'guard') {
    actor.guarding = true;
    actor.usedGuardLastTurn = true;
    const gain = Math.min(25, actor.maxTk - actor.tk);
    actor.tk = Math.min(actor.maxTk, actor.tk + 25);
    events.push({
      type: 'GUARD',
      side,
      tkDelta: gain,
      vfx: 'SHIELD_DOME',
      vfxType: actor.agent.type,
      message: `🛡️ ${josa(actor.agent.name, '이/가')} 방어 태세를 갖추며 +25 TK를 집중 충전했다!`
    });
    return events;
  }

  actor.guarding = false;
  actor.usedGuardLastTurn = false;

  const origBaseCost = rawAction.baseCost != null ? rawAction.baseCost : (rawAction.cost || 0);
  let action = getEffectiveSkill(actor, rawAction);
  let cost = getEffectiveSkillCost(actor, action);
  if (actor.debuff?.id === 'BLOCKED' && origBaseCost >= 30) {
    events.push({
      type: 'INFO',
      side,
      message: `🔒 ${josa(actor.agent.name, '은/는')} 접근 차단으로 【${rawAction.name}】 시전이 봉인되어 기본기로 전환했다!`
    });
    action = getEffectiveSkill(actor, 0);
    cost = getEffectiveSkillCost(actor, action);
  }
  if (actor.tk < cost) {
    action = getEffectiveSkill(actor, 0);
    cost = getEffectiveSkillCost(actor, action);
    if (actor.tk < cost) {
      // Safety fallback if overclock_burst raised skill 0 cost above remaining TK
      action = { ...actor.agent.skills[0], skillIdx: 0, baseCost: actor.agent.skills[0].cost || 0, pluginId: null, plugin: null };
      cost = 0;
    }
  }
  if (cost > 0) {
    actor.tk -= cost;
    actor.telemetry.tkSpent += cost;
  }
  if (actor.nextFree && rawAction.kind === 'attack') {
    actor.nextFree = false;
  }
  actor.telemetry.skillsUsed += 1;

  let copiedNote = '';
  if (action.kind === 'copy') {
    const copyPluginId = action.pluginId;
    const copyPlugin = action.plugin;
    const copySkillIdx = action.skillIdx;
    const copyPowerMult = copyPluginId === 'turbo_priority'
      ? (1 + (((action.basePriority || 0) >= 1 ? (copyPlugin?.effects?.alreadyPriorityPowerPct ?? 6) : (copyPlugin?.effects?.powerPct ?? 0)) / 100))
      : copyPluginId === 'prompt_cache'
        ? (1 + ((copyPlugin?.effects?.powerPct ?? 18) / 100))
        : copyPluginId === 'guardrail_counter'
          ? (1 + ((copyPlugin?.effects?.basePowerPct ?? 16) / 100))
          : copyPluginId === 'glitch_payload'
            ? (1 + ((copyPlugin?.effects?.basePowerPct ?? 8) / 100))
            : 1.0;
    if (target.lastAttackSkill) {
      const cleanName = target.lastAttackSkill.name.replace(/^\[복제\]\s*/, '');
      action = {
        ...target.lastAttackSkill,
        id: 'copied_' + target.lastAttackSkill.id.replace(/^copied_/, ''),
        name: `[복제] ${cleanName}`,
        cost: 0,
        power: Math.round((target.lastAttackSkill.power || 40) * copyPowerMult),
        skillIdx: copySkillIdx,
        pluginId: copyPluginId,
        plugin: copyPlugin,
        pluginSecondHitCritBonus: 0
      };
      copiedNote = ` (상대의 ${cleanName} 복제!)`;
    } else {
      action = {
        ...action,
        kind: 'attack',
        power: Math.round(65 * copyPowerMult)
      };
    }
  }

  events.push({
    type: 'CAST',
    side,
    target: oppSide,
    skill: action,
    cost,
    pluginId: action.pluginId || null,
    pluginBadge: action.plugin?.badge || null,
    pluginColorHex: action.plugin?.hex || null,
    isSecondMover,
    message: `${actor.agent.name}의 【${action.name}】!${copiedNote}`
  });

  // v4.1 Plugin: mirror_sandbox (up to 2 uses per battle on that skill -> cleanse + approval + 6% HP rollback heal)
  if (action.pluginId === 'mirror_sandbox' && action.skillIdx >= 0) {
    if (!actor.pluginUses) actor.pluginUses = {};
    const used = actor.pluginUses[action.skillIdx] || 0;
    if (used < 2) {
      actor.pluginUses[action.skillIdx] = used + 1;
      applyCleanse(actor, events, '샌드박스 실드로 정화되었다');
      actor.approval = true;
      const sbHealPct = action.plugin?.effects?.healPct ?? 6;
      let actualSbHeal = 0;
      if (sbHealPct > 0 && actor.hp > 0 && actor.hp < actor.maxHp) {
        const healAmt = Math.round(actor.maxHp * (sbHealPct / 100));
        actualSbHeal = Math.min(healAmt, actor.maxHp - actor.hp);
        actor.hp += actualSbHeal;
      }
      events.push({
        type: 'INFO',
        side,
        message: `🔄 ${actor.agent.name}의 [샌드박스 실드] 발동! 🛡️ 승인 대기${actualSbHeal > 0 ? ` + HP +${actualSbHeal}` : ''} (${actor.pluginUses[action.skillIdx]}/2)`
      });
    }
  }

  const fx = action.effects || {};

  // Support skill
  if (action.kind === 'support') {
    if (fx.selfStat) {
      const k = Object.keys(fx.selfStat).find(x => x !== 'turns');
      addMod(actor, k, fx.selfStat[k], fx.selfStat.turns);
    }
    if (fx.selfStat2) {
      const k = Object.keys(fx.selfStat2).find(x => x !== 'turns');
      addMod(actor, k, fx.selfStat2[k], fx.selfStat2.turns);
    }
    if (fx.enemyStat) {
      const k = Object.keys(fx.enemyStat).find(x => x !== 'turns');
      addMod(target, k, fx.enemyStat[k], fx.enemyStat.turns);
    }
    if (fx.selfApproval) actor.approval = true;
    if (fx.selfRegen) actor.regen = { ...fx.selfRegen };

    const extraCounterHealPct = (isSecondMover && action.pluginId === 'guardrail_counter')
      ? (action.plugin?.effects?.secondMoverSupportHealPct ?? 12)
      : 0;
    const totalHealPct = (fx.selfHealPct || 0) + extraCounterHealPct;
    if (totalHealPct > 0) {
      const heal = Math.round(actor.maxHp * (totalHealPct / 100));
      const actual = Math.min(heal, actor.maxHp - actor.hp);
      actor.hp += actual;
      events.push({ type: 'HEAL', side, amount: actual, message: `${actor.agent.name}의 HP가 +${actual} 회복되었다!` });
    }
    if (action.pluginId === 'guardrail_counter') {
      addMod(actor, 'def', action.plugin?.effects?.postDefBuffPct ?? 20, action.plugin?.effects?.postDefBuffTurns ?? 2);
      if (isSecondMover && state.counterActionTriggered) {
        state.counterActionTriggered[side] = true;
      }
    }
    if (fx.cleanse) {
      applyCleanse(actor, events, '해제되었다');
    }
    if (fx.selfTk) {
      const g = Math.min(fx.selfTk, actor.maxTk - actor.tk);
      actor.tk += g;
      events.push({ type: 'TK_GAIN', side, amount: g, message: `${actor.agent.name} 토큰 +${g} TK!` });
    }
    if (fx.nextBoost) actor.nextBoost = Math.max(actor.nextBoost, fx.nextBoost);
    if (fx.nextFree) actor.nextFree = true;
    if (fx.selfCritBuff) actor.critBuff = { ...fx.selfCritBuff, justApplied: true };
    if (fx.dispelEnemy) {
      applyDispel(target, events, '해제되었다');
    }
    if (fx.delayedHit) {
      if (!state.sidePendingHits) state.sidePendingHits = { player: [], enemy: [] };
      state.sidePendingHits[oppSide].push({
        ...fx.delayedHit,
        sourceSide: side,
        sourceFighterIdx: state.activeIdx[side],
        sourceAtk: getStat(actor, 'atk'),
        sourceStab: fx.delayedHit.type === actor.agent.type ? 1.15 : 1.0,
        justApplied: true
      });
      events.push({
        type: 'INFO',
        side,
        message: `${fx.delayedHit.delay}턴 후 ${josa(`[${fx.delayedHit.name}]`, '이/가')} 예약되었다!`
      });
    }
    events.push({
      type: 'SUPPORT_RESOLVE',
      side,
      target: oppSide,
      vfx: action.vfx || 'BUFF_AURA',
      vfxType: action.type || actor.agent.type,
      pluginColorHex: action.plugin?.hex || null
    });
    return events;
  }

  // Attack skill
  actor.lastAttackSkill = action;
  actor.attackCount += 1;
  const hadGuardCounter = Boolean(actor.guardCounterReady);
  const targetHadDebuffBeforeHit = Boolean(target.debuff);

  // Accuracy / Evasion check
  const { sureHit, hitChance } = resolveHitChance(state, actor, target, action);
  if (!sureHit && nextStateRandom(state) > hitChance) {
    if (actor.debuff?.id === 'HALLUCINATION') {
      const selfDmg = 10;
      actor.hp = Math.max(0, actor.hp - selfDmg);
      events.push({
        type: 'MISS_SELF_HIT',
        side,
        damage: selfDmg,
        message: `🌀 ${josa(actor.agent.name, '이/가')} 환각으로 빗나가며 스스로 -${selfDmg} 피해를 입었다!`
      });
      checkThresholdPassives(state, actor, events);
      if (actor.hp <= 0) checkFaintOrWin(state, side, events);
    } else {
      events.push({
        type: 'MISS',
        side: oppSide,
        message: `💨 ${josa(target.agent.name, '이/가')} 공격을 회피했다!`
      });
    }
    actor.nextBoost = 1.0;
    actor.guardCounterReady = false;
    return events;
  }

  if (fx.dispelEnemy) {
    applyDispel(target, events, '팩트체크로 제거되었다');
  }

  const firstMoverHitTarget = hasTurnMeta ? Boolean(turnMeta?.firstMoverHitTarget) : false;
  const params = computeAttackParams(state, actor, target, action, actedFirst, {
    previewMode: false,
    isSecondMover,
    firstMoverHitTarget
  });
  if (params.brokeShieldByBreaker) {
    target.approval = false;
  }
  actor.nextBoost = 1.0;
  actor.guardCounterReady = false;

  const targetHook = getPassiveHook(target);
  const hitResults = [];
  let totalDealt = 0;
  let anyCrit = false;

  for (let i = 0; i < params.hits; i++) {
    const hitCritChance = clamp(params.critChance + (i === 1 ? (params.pluginSecondHitCritBonus || 0) : 0), 0, 1);
    let isCrit = nextStateRandom(state) < hitCritChance;
    if (isCrit && targetHook?.onCritCheck) {
      isCrit = targetHook.onCritCheck({ state, actor, target, skill: action, isCrit }) !== false;
    }
    const critMult = isCrit ? 1.4 : 1.0;
    if (isCrit) {
      anyCrit = true;
      actor.telemetry.crits += 1;
    }

    const variance = 0.93 + nextStateRandom(state) * 0.14;
    let dmg = params.basePower * (params.atkStat / params.defStat) * 0.36 * params.typeMult * params.stab * critMult * variance;

    if (targetHook?.onIncomingDamage) {
      dmg = targetHook.onIncomingDamage({
        state,
        target,
        attackType: action.type,
        dmg,
        isDelayed: false
      });
    }

    if (!fx.ignoreShield) {
      if (target.guarding) dmg *= 0.60;
      if (target.approval && i === 0) {
        dmg *= 0.50;
        target.approval = false;
        events.push({ type: 'SHIELD_BREAK', side: oppSide, message: `🛡️ ${target.agent.name}의 승인 대기 방어막이 피해를 반감했다!` });
      }
    }

    const finalDmg = Math.max(3, Math.round(dmg));
    target.hp = Math.max(0, target.hp - finalDmg);
    totalDealt += finalDmg;
    hitResults.push({ damage: finalDmg, crit: isCrit });
    if (target.hp <= 0) break;
  }

  target.lastHitType = action.type;
  actor.telemetry.totalDamageDealt += totalDealt;
  actor.telemetry.maxSingleHit = Math.max(actor.telemetry.maxSingleHit, totalDealt);

  const isCounterHit = Boolean(
    hadGuardCounter ||
    (isSecondMover && (turnMeta?.firstMoverHitTarget || action.pluginId === 'guardrail_counter'))
  );
  if (isCounterHit && state.counterActionTriggered) {
    state.counterActionTriggered[side] = true;
  }

  const effText = params.typeMult > 1 ? '효과가 굉장했다!' : params.typeMult < 1 ? '효과가 별로인 듯하다...' : '';
  events.push({
    type: 'DAMAGE',
    side: oppSide,
    attacker: side,
    skill: action,
    vfx: action.vfx || 'PROJECTILE',
    vfxType: action.type || actor.agent.type,
    intensity: action.intensity || 'medium',
    pluginId: action.pluginId || null,
    pluginColorHex: action.plugin?.hex || null,
    isCounter: Boolean(isCounterHit),
    hits: hitResults,
    totalDamage: totalDealt,
    typeMult: params.typeMult,
    crit: anyCrit,
    message: `${target.agent.name}에게 ${totalDealt} 피해!${anyCrit ? ' 급소에 맞았다!' : ''}${effText ? ' ' + effText : ''}`
  });

  if (fx.selfTk) {
    const g = Math.min(fx.selfTk, actor.maxTk - actor.tk);
    actor.tk += g;
    if (g > 0) events.push({ type: 'TK_GAIN', side, amount: g });
  }
  if (fx.selfApproval) actor.approval = true;
  if (fx.selfHealPct) {
    const heal = Math.round(actor.maxHp * (fx.selfHealPct / 100));
    const actual = Math.min(heal, actor.maxHp - actor.hp);
    actor.hp += actual;
    if (actual > 0) events.push({ type: 'HEAL', side, amount: actual, message: `${actor.agent.name} HP +${actual} 회복!` });
  }
  if (fx.cleanse) {
    applyCleanse(actor, events, '디버깅으로 해제되었다');
  }
  if (fx.selfStat) {
    const k = Object.keys(fx.selfStat).find(x => x !== 'turns');
    addMod(actor, k, fx.selfStat[k], fx.selfStat.turns);
  }
  if (fx.selfStat2) {
    const k = Object.keys(fx.selfStat2).find(x => x !== 'turns');
    addMod(actor, k, fx.selfStat2[k], fx.selfStat2.turns);
  }
  if (action.pluginId === 'guardrail_counter' && actor.hp > 0) {
    addMod(actor, 'def', action.plugin?.effects?.postDefBuffPct ?? 20, action.plugin?.effects?.postDefBuffTurns ?? 2);
  }
  if (state.isAlternating2P && action.pluginId === 'turbo_priority' && actor.hp > 0) {
    addMod(actor, 'spd', 25, 2);
    events.push({
      type: 'INFO',
      side,
      message: `⚡ ${actor.agent.name}의 [인터럽트 훅] 발동! 2턴간 SPD +25%!`
    });
  }
  if (action.pluginId === 'siphon_webhook' && totalDealt > 0) {
    const lsPct = (action.plugin?.effects?.lifestealPct || 20) / 100;
    const drainCap = action.plugin?.effects?.drainTk || 8;
    if (actor.hp > 0) {
      const siphonHeal = Math.round(totalDealt * lsPct);
      const actualHeal = Math.min(siphonHeal, actor.maxHp - actor.hp);
      actor.hp += actualHeal;
      if (actualHeal > 0) {
        events.push({
          type: 'HEAL',
          side,
          amount: actualHeal,
          message: `🩸 ${actor.agent.name}의 [웹훅 드레인]으로 HP +${actualHeal} 흡수!`
        });
      }
    }
    if (target.hp > 0 && target.tk > 0) {
      const drained = Math.min(target.tk, drainCap);
      if (drained > 0) {
        target.tk -= drained;
        actor.tk = Math.min(actor.maxTk, actor.tk + drained);
        events.push({
          type: 'TK_DRAIN',
          side: oppSide,
          attacker: side,
          amount: drained,
          message: `🩸 ${actor.agent.name}의 [웹훅 드레인]으로 ${target.agent.name}의 토큰 ${drained} TK 탈취!`
        });
      }
    }
  }
  if (fx.delayedHit) {
    if (!state.sidePendingHits) state.sidePendingHits = { player: [], enemy: [] };
    state.sidePendingHits[oppSide].push({
      ...fx.delayedHit,
      sourceSide: side,
      sourceFighterIdx: state.activeIdx[side],
      sourceAtk: getStat(actor, 'atk'),
      sourceStab: fx.delayedHit.type === actor.agent.type ? 1.15 : 1.0,
      justApplied: true
    });
    events.push({
      type: 'INFO',
      side,
      message: `${fx.delayedHit.delay}턴 후 ${josa(`[${fx.delayedHit.name}]`, '이/가')} 예약되었다!`
    });
  }

  if (target.hp > 0) {
    const secondMoverResist = hasTurnMeta && actedFirst && !isSecondMover;
    if (fx.status) {
      tryApplyDebuff(state, target, fx.status.id, fx.status.chance, events, { secondMoverResist });
    }
    if (action.pluginId === 'glitch_payload' && !targetHadDebuffBeforeHit && !target.debuff) {
      const glitchStatusId = GLITCH_TYPE_STATUS[action.type || actor.agent.type] || 'RATE_LIMIT';
      const glitchChance = action.plugin?.effects?.statusChance || 0.48;
      tryApplyDebuff(state, target, glitchStatusId, glitchChance, events, { secondMoverResist });
    }
    if (fx.enemyStatChance && nextStateRandom(state) < fx.enemyStatChance.chance) {
      addMod(target, fx.enemyStatChance.stat, fx.enemyStatChance.val, fx.enemyStatChance.turns);
      events.push({ type: 'INFO', side: oppSide, message: `${target.agent.name}의 ${josa(fx.enemyStatChance.stat.toUpperCase(), '이/가')} 하락했다!` });
    }
    if (fx.drainEnemyTk) {
      const drained = Math.min(fx.drainEnemyTk, target.tk);
      target.tk -= drained;
      events.push({ type: 'TK_DRAIN', side: oppSide, amount: drained, message: `${target.agent.name}의 토큰 -${drained} TK 소멸!` });
    }
    if (targetHook?.onPostHitTaken) {
      targetHook.onPostHitTaken({ state, actor, target, side, oppSide, events });
    }

    // v4.0 Guard Counter Reward: defending target hit & survives -> guardCounterReady + 1 CP
    if (totalDealt > 0 && target.guarding) {
      target.guardCounterReady = true;
      const prevCp = state.cp[oppSide] || 0;
      const nextCp = Math.min(MAX_CP, prevCp + 1);
      const gained = nextCp - prevCp;
      state.cp[oppSide] = nextCp;
      ensurePluginDraft(state, oppSide);
      events.push({
        type: 'COUNTER_READY',
        side: oppSide,
        cpDelta: gained,
        cp: nextCp,
        message: `🛡️ ${target.agent.name} 방어 성공! 다음 공격 +15% 반격 준비${gained > 0 ? ` (+1 CP, ${nextCp}/${MAX_CP})` : ''}!`
      });
    }

    // v4.1 Honest Second-Mover Momentum:
    // Always grant +8% counter reaction on surviving a 1st-mover hit (every turn),
    // while awarding +1 CP catch-up ONLY before 1st plugin AND on a real chunk (remaining HP <= 82% or dmg >= 18% maxHp).
    if (totalDealt > 0 && actedFirst && !isSecondMover) {
      if (turnMeta) {
        turnMeta.firstMoverHitTarget = true;
      }
      const needsFirstPluginBoost = (state.pluginsInstalledCount?.[oppSide] || 0) === 0;
      const tookRealChunk = (target.hp <= Math.round(target.maxHp * 0.72)) || (totalDealt >= Math.round(target.maxHp * 0.28));
      if (needsFirstPluginBoost && tookRealChunk && !(turnMeta && turnMeta.secondMoverCpAwarded)) {
        if (turnMeta) {
          turnMeta.secondMoverCpAwarded = true;
        }
        const prevCp = state.cp[oppSide] || 0;
        const nextCp = Math.min(MAX_CP, prevCp + 1);
        const gained = nextCp - prevCp;
        state.cp[oppSide] = nextCp;
        ensurePluginDraft(state, oppSide);
        if (gained > 0) {
          events.push({
            type: 'CP_GAIN',
            side: oppSide,
            amount: gained,
            cp: nextCp,
            reason: 'second_mover',
            message: `⚡ ${target.agent.name} 후공 리액션! +1 CP (${nextCp}/${MAX_CP}) · 반격 태세!`
          });
        }
      }
    }

    checkThresholdPassives(state, target, events);
  }

  const actorHook = getPassiveHook(actor);
  if (actorHook?.onPostAttack) {
    actorHook.onPostAttack({
      state,
      actor,
      target,
      side,
      oppSide,
      atkStat: params.atkStat,
      defStat: params.defStat,
      typeMult: params.typeMult,
      events,
      checkThresholdPassives: (f, evs) => checkThresholdPassives(state, f, evs)
    });
  }

  let recoilDmg = 0;
  if (fx.recoilPct) recoilDmg += Math.round(actor.maxHp * (fx.recoilPct / 100));
  if (fx.localRecoil && target.agent.type === 'LOCAL') recoilDmg += fx.localRecoil;
  if (recoilDmg > 0) {
    actor.hp = Math.max(0, actor.hp - recoilDmg);
    events.push({
      type: 'RECOIL',
      side,
      damage: recoilDmg,
      message: `${josa(actor.agent.name, '이/가')} 반동으로 -${recoilDmg} 피해를 입었다!`
    });
    checkThresholdPassives(state, actor, events);
  }

  if (target.hp <= 0) {
    if (!target.faintEmitted) actor.telemetry.kos += 1;
    checkFaintOrWin(state, oppSide, events);
  }
  if (!state.winner && actor.hp <= 0) {
    checkFaintOrWin(state, side, events);
  }

  return events;
}

export function resolveTurnEnd(state, { preserveGuards = false, preserveGuardSide = null } = {}) {
  const events = [];
  if (state.winner) return events;
  if (!state.sidePendingHits) state.sidePendingHits = { player: [], enemy: [] };

  for (const side of ['player', 'enemy']) {
    const f = state.fighters[side];
    const fHook = getPassiveHook(f);
    const wasGuarding = f.guarding;

    const stillPending = [];
    for (const ph of state.sidePendingHits[side]) {
      if (ph.justApplied) {
        ph.justApplied = false;
        stillPending.push(ph);
        continue;
      }
      ph.delay -= 1;
      if (ph.delay <= 0) {
        if (f.hp > 0) {
          const srcTeam = state.teams?.[ph.sourceSide];
          const src = (srcTeam && ph.sourceFighterIdx != null && srcTeam[ph.sourceFighterIdx])
            ? srcTeam[ph.sourceFighterIdx]
            : state.fighters[ph.sourceSide];

          let mult = getTypeMultiplier(ph.type, f.agent.type, state.isTeam3v3);
          if (f.tourneyWeakShield && mult > 1.0) mult = 1.0;
          const srcAtk = ph.sourceAtk || (src ? getStat(src, 'atk') : 80);
          const stab = ph.sourceStab || 1.0;
          let rawDmg = ph.power * (srcAtk / getStat(f, 'def')) * 0.36 * mult * stab;
          if (fHook?.onIncomingDamage) {
            rawDmg = fHook.onIncomingDamage({
              state,
              target: f,
              attackType: ph.type,
              dmg: rawDmg,
              isDelayed: true
            });
          }
          if (wasGuarding) rawDmg *= 0.60;
          if (f.approval) {
            rawDmg *= 0.50;
            f.approval = false;
            events.push({ type: 'SHIELD_BREAK', side, message: `🛡️ ${f.agent.name}의 승인 대기 방어막이 예약 피해를 반감했다!` });
          }
          const dmg = Math.max(5, Math.round(rawDmg));
          f.hp = Math.max(0, f.hp - dmg);
          f.lastHitType = ph.type;
          if (src) {
            src.telemetry.totalDamageDealt += dmg;
            src.telemetry.maxSingleHit = Math.max(src.telemetry.maxSingleHit, dmg);
          }
          if (f.hp <= 0 && !f.faintEmitted && src) src.telemetry.kos += 1;
          events.push({
            type: 'DELAYED_DAMAGE',
            side,
            attacker: ph.sourceSide,
            damage: dmg,
            vfx: 'PROJECTILE',
            vfxType: ph.type,
            message: `⏱️ 예약된 [${ph.name}] 발동! ${f.agent.name}에게 -${dmg} 피해!`
          });
          checkThresholdPassives(state, f, events);
        } else {
          // Target already fainted this turn before replacement; defer 1 turn so it detonates on incoming fighter
          ph.delay = 1;
          stillPending.push(ph);
        }
      } else {
        stillPending.push(ph);
      }
    }
    state.sidePendingHits[side] = stillPending;

    if (!(preserveGuards && (!preserveGuardSide || preserveGuardSide === side))) {
      f.guarding = false;
    }

    if (f.hp > 0 && f.debuff?.id === 'OVERLOAD') {
      const dot = Math.max(5, Math.round(f.maxHp * 0.10));
      f.hp = Math.max(0, f.hp - dot);
      events.push({
        type: 'DOT_DAMAGE',
        side,
        damage: dot,
        message: `🔥 ${josa(f.agent.name, '이/가')} 과부하로 -${dot} 지속 피해를 입었다!`
      });
      checkThresholdPassives(state, f, events);
    }

    if (f.hp > 0 && f.regen.turns > 0) {
      const heal = Math.round(f.maxHp * (f.regen.pct / 100));
      const actual = Math.min(heal, f.maxHp - f.hp);
      f.hp += actual;
      f.regen.turns -= 1;
      if (actual > 0) events.push({ type: 'HEAL', side, amount: actual, message: `💚 ${f.agent.name} 지속 회복 +${actual} HP!` });
    }

    // Active fighter onTurnEnd passive hook (e.g. OpenAI Dots Always-On, Devin Auto Pipeline)
    if (fHook?.onTurnEnd) {
      fHook.onTurnEnd({ state, fighter: f, side, events });
    }

    // Bench TK regen + onBenchTurnEnd passive hook in 3vs3
    if (state.isTeam3v3) {
      for (const b of getAliveBench(state, side)) {
        const bf = b.fighter;
        bf.tk = Math.min(bf.maxTk, bf.tk + 8);
        const bHook = getPassiveHook(bf);
        if (bHook?.onBenchTurnEnd) {
          bHook.onBenchTurnEnd({ state, fighter: bf, side });
        }
      }
    }

    const suddenTurn = state.isTeam3v3 ? 28 : 16;
    if (f.hp > 0 && state.turn >= suddenTurn) {
      const sd = Math.max(6, Math.round(f.maxHp * 0.08));
      f.hp = Math.max(0, f.hp - sd);
      events.push({
        type: 'DOT_DAMAGE',
        side,
        damage: sd,
        message: `⚠️ 서든데스 서버 과열! ${f.agent.name} -${sd} 피해!`
      });
      checkThresholdPassives(state, f, events);
    }

    if (f.debuff) {
      if (f.debuff.justApplied) {
        f.debuff.justApplied = false;
      } else {
        f.debuff.turns -= 1;
        if (f.debuff.turns <= 0) f.debuff = null;
      }
    }
    f.modTimers = f.modTimers
      .map(m => (m.justApplied ? { ...m, justApplied: false } : { ...m, turns: m.turns - 1 }))
      .filter(m => m.turns > 0);
    if (f.critBuff.turns > 0) {
      if (f.critBuff.justApplied) {
        f.critBuff.justApplied = false;
      } else {
        f.critBuff.turns -= 1;
      }
    }

    if (f.hp > 0) {
      f.tk = Math.min(f.maxTk, f.tk + 15);
    }
    if (f.hp > 0 || (state.isTeam3v3 && getAliveBench(state, side).length > 0)) {
      if (!state.cp) state.cp = { player: 0, enemy: 0 };
      state.cp[side] = Math.min(MAX_CP, (state.cp[side] || 0) + 1);
    }
  }

  const pDead = state.fighters.player.hp <= 0 && !state.fighters.player.faintEmitted;
  const eDead = state.fighters.enemy.hp <= 0 && !state.fighters.enemy.faintEmitted;
  if (pDead && eDead) {
    const pBench = state.isTeam3v3 ? getAliveBench(state, 'player').length : 0;
    const eBench = state.isTeam3v3 ? getAliveBench(state, 'enemy').length : 0;
    if (pBench > 0 && eBench > 0) {
      checkFaintOrWin(state, 'player', events);
      checkFaintOrWin(state, 'enemy', events);
    } else if (pBench > 0) {
      checkFaintOrWin(state, 'enemy', events);
    } else if (eBench > 0) {
      checkFaintOrWin(state, 'player', events);
    } else {
      const pSpd = getStat(state.fighters.player, 'spd');
      const eSpd = getStat(state.fighters.enemy, 'spd');
      const loser = pSpd > eSpd ? 'enemy' : eSpd > pSpd ? 'player' : (nextStateRandom(state) < 0.5 ? 'enemy' : 'player');
      checkFaintOrWin(state, loser, events);
    }
  } else {
    if (pDead) checkFaintOrWin(state, 'player', events);
    if (!state.winner && eDead) checkFaintOrWin(state, 'enemy', events);
  }

  if (!state.winner) {
    state.turn += 1;
    ensurePluginDraft(state, 'player');
    ensurePluginDraft(state, 'enemy');
  }

  return events;
}

/**
 * Resolves one complete turn in-place (action order -> single actions -> optional 3vs3 autoSwitch -> turn end).
 */
export function resolveTurn(state, playerAction, enemyAction, opts = {}) {
  const events = [];
  if (state.winner) return { state, events, order: null };

  const orderInfo = resolveActionOrderDetailed(state, playerAction, enemyAction);
  const { order } = orderInfo;
  const secondSide = order[1];
  const turnMeta = { firstMoverHitTarget: false, secondMoverCpAwarded: false };
  let secondMoverFainted = false;

  for (let i = 0; i < order.length; i++) {
    if (state.winner) break;
    const side = order[i];
    if (i === 1 && (secondMoverFainted || state.fighters[side].hp <= 0)) break;
    if (state.fighters[side].hp <= 0) continue;
    const action = side === 'player' ? playerAction : enemyAction;
    const evs = executeSingleAction(state, side, action, {
      actedFirst: i === 0,
      isSecondMover: i === 1,
      turnMeta
    });
    for (let k = 0; k < evs.length; k++) {
      events.push(evs[k]);
      if (evs[k].type === 'FAINT' && evs[k].side === secondSide) {
        secondMoverFainted = true;
      }
    }
    if (state.isTeam3v3 && typeof opts.autoSwitch === 'function') {
      for (const sd of ['player', 'enemy']) {
        if (!state.winner && state.fighters[sd].hp <= 0 && getAliveBench(state, sd).length > 0) {
          const nextIdx = opts.autoSwitch(state, sd);
          if (nextIdx >= 0) {
            const swEvs = switchFighter(state, sd, nextIdx);
            for (let k = 0; k < swEvs.length; k++) events.push(swEvs[k]);
          }
        }
      }
    }
    if (i === 0 && (secondMoverFainted || state.fighters[secondSide].hp <= 0)) break;
  }

  if (!state.winner) {
    const endEvs = resolveTurnEnd(state, opts.turnEndOpts);
    for (let k = 0; k < endEvs.length; k++) events.push(endEvs[k]);
    if (state.isTeam3v3 && typeof opts.autoSwitch === 'function') {
      for (const sd of ['player', 'enemy']) {
        if (!state.winner && state.fighters[sd].hp <= 0 && getAliveBench(state, sd).length > 0) {
          const nextIdx = opts.autoSwitch(state, sd);
          if (nextIdx >= 0) {
            const swEvs = switchFighter(state, sd, nextIdx);
            for (let k = 0; k < swEvs.length; k++) events.push(swEvs[k]);
          }
        }
      }
    }
  }

  return { state, events, order: orderInfo };
}

/**
 * Deterministic turn-step wrapper around resolveTurn.
 * By default returns a cloned next state (pure reducer). Pass { mutate: true } for in-place execution.
 */
export function stepTurn(state, playerAction, enemyAction, opts = {}) {
  const targetState = opts.mutate ? state : cloneBattleState(state);
  return resolveTurn(targetState, playerAction, enemyAction, opts);
}
