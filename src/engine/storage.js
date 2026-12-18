import { AGENTS } from '../data/agents.js';
import { SYNERGIES } from '../data/synergies.js';
import { ACHIEVEMENTS, evaluateAchievements } from '../data/achievements.js';

export const SAVE_STORAGE_KEY = 'aa_save_v3';

export function resolveStorage(storageArg) {
  if (storageArg !== undefined) return storageArg;
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function createDefaultAgentRecord() {
  return {
    encountered: false,
    used: false,
    wins: 0,
    losses: 0,
    wins1v1: 0,
    losses1v1: 0,
    wins3v3: 0,
    losses3v3: 0,
    damageDealt: 0,
    koCount: 0,
    tourneyClears: 0
  };
}

export function createDefaultSave() {
  const synergiesTriggered = {};
  for (const syn of SYNERGIES) {
    synergiesTriggered[syn.id] = 0;
  }

  const agents = {};
  for (const agent of AGENTS) {
    agents[agent.id] = createDefaultAgentRecord();
  }

  const achievements = {};
  for (const ach of ACHIEVEMENTS) {
    achievements[ach.id] = { unlocked: false, unlockedAt: null };
  }

  return {
    version: 3,
    updatedAt: null,
    stats: {
      totalBattles: 0,
      totalWins: 0,
      totalLosses: 0,
      currentWinStreak: 0,
      maxWinStreak: 0,
      modes: {
        single: { wins: 0, losses: 0 },
        multi: { matches: 0, p1Wins: 0, p2Wins: 0 },
        tournament: { runs: 0, clears: 0, bestTurns: null },
        team3v3: { wins: 0, losses: 0, zeroDeathWins: 0 }
      },
      synergiesTriggered,
      totalDamageDealt: 0,
      maxSingleHit: 0,
      totalCrits: 0
    },
    agents,
    achievements
  };
}

function toNonNegInt(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export function loadSave(storageArg) {
  const base = createDefaultSave();
  const storage = resolveStorage(storageArg);
  if (!storage) return base;

  let raw = null;
  try {
    raw = storage.getItem(SAVE_STORAGE_KEY);
  } catch {
    return base;
  }
  if (!raw || typeof raw !== 'string') return base;

  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return base;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base;

  base.updatedAt = typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null;

  const pStats = parsed.stats && typeof parsed.stats === 'object' ? parsed.stats : {};
  base.stats.totalBattles = toNonNegInt(pStats.totalBattles);
  base.stats.totalWins = toNonNegInt(pStats.totalWins);
  base.stats.totalLosses = toNonNegInt(pStats.totalLosses);
  base.stats.currentWinStreak = toNonNegInt(pStats.currentWinStreak);
  base.stats.maxWinStreak = toNonNegInt(pStats.maxWinStreak);
  base.stats.totalDamageDealt = toNonNegInt(pStats.totalDamageDealt);
  base.stats.maxSingleHit = toNonNegInt(pStats.maxSingleHit);
  base.stats.totalCrits = toNonNegInt(pStats.totalCrits);

  const pModes = pStats.modes && typeof pStats.modes === 'object' ? pStats.modes : {};
  if (pModes.single && typeof pModes.single === 'object') {
    base.stats.modes.single.wins = toNonNegInt(pModes.single.wins);
    base.stats.modes.single.losses = toNonNegInt(pModes.single.losses);
  }
  if (pModes.multi && typeof pModes.multi === 'object') {
    base.stats.modes.multi.matches = toNonNegInt(pModes.multi.matches);
    base.stats.modes.multi.p1Wins = toNonNegInt(pModes.multi.p1Wins);
    base.stats.modes.multi.p2Wins = toNonNegInt(pModes.multi.p2Wins);
  }
  if (pModes.tournament && typeof pModes.tournament === 'object') {
    base.stats.modes.tournament.runs = toNonNegInt(pModes.tournament.runs);
    base.stats.modes.tournament.clears = toNonNegInt(pModes.tournament.clears);
    const bt = Number(pModes.tournament.bestTurns);
    base.stats.modes.tournament.bestTurns = Number.isFinite(bt) && bt > 0 ? Math.floor(bt) : null;
  }
  if (pModes.team3v3 && typeof pModes.team3v3 === 'object') {
    base.stats.modes.team3v3.wins = toNonNegInt(pModes.team3v3.wins);
    base.stats.modes.team3v3.losses = toNonNegInt(pModes.team3v3.losses);
    base.stats.modes.team3v3.zeroDeathWins = toNonNegInt(pModes.team3v3.zeroDeathWins);
  }

  const pSyns = pStats.synergiesTriggered && typeof pStats.synergiesTriggered === 'object'
    ? pStats.synergiesTriggered
    : {};
  for (const syn of SYNERGIES) {
    base.stats.synergiesTriggered[syn.id] = toNonNegInt(pSyns[syn.id]);
  }

  const pAgents = parsed.agents && typeof parsed.agents === 'object' ? parsed.agents : {};
  for (const agent of AGENTS) {
    const src = pAgents[agent.id];
    if (!src || typeof src !== 'object') continue;
    base.agents[agent.id] = {
      encountered: Boolean(src.encountered),
      used: Boolean(src.used),
      wins: toNonNegInt(src.wins),
      losses: toNonNegInt(src.losses),
      wins1v1: toNonNegInt(src.wins1v1),
      losses1v1: toNonNegInt(src.losses1v1),
      wins3v3: toNonNegInt(src.wins3v3),
      losses3v3: toNonNegInt(src.losses3v3),
      damageDealt: toNonNegInt(src.damageDealt),
      koCount: toNonNegInt(src.koCount),
      tourneyClears: toNonNegInt(src.tourneyClears)
    };
  }

  const pAchs = parsed.achievements && typeof parsed.achievements === 'object' ? parsed.achievements : {};
  for (const ach of ACHIEVEMENTS) {
    const src = pAchs[ach.id];
    if (!src || typeof src !== 'object') continue;
    base.achievements[ach.id] = {
      unlocked: Boolean(src.unlocked),
      unlockedAt: typeof src.unlockedAt === 'string' ? src.unlockedAt : null
    };
  }

  return base;
}

export function persistSave(save, storageArg) {
  if (!save || typeof save !== 'object') return false;
  save.updatedAt = new Date().toISOString();
  const storage = resolveStorage(storageArg);
  if (!storage) return false;
  try {
    storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(save));
    return true;
  } catch {
    return false;
  }
}

export function resetSave(storageArg) {
  const fresh = createDefaultSave();
  fresh.updatedAt = new Date().toISOString();
  const storage = resolveStorage(storageArg);
  if (storage) {
    try {
      storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(fresh));
    } catch {
      // Ignore QuotaExceededError / SecurityError
    }
    try {
      storage.removeItem('aa_tourney_best');
    } catch {
      // Ignore SecurityError
    }
  }
  return fresh;
}

export function recordBattleOutcome(
  {
    mode,
    winner,
    battleState,
    isTourneyChampion = false,
    tourneyTotalTurns = null,
    tourneyRound = 0
  } = {},
  storageArg
) {
  const save = loadSave(storageArg);

  const playerTeam = battleState?.teams?.player || [];
  const enemyTeam = battleState?.teams?.enemy || [];

  // Mark all participating agents (both sides) as encountered
  for (const f of [...playerTeam, ...enemyTeam]) {
    if (f?.id && save.agents[f.id]) {
      save.agents[f.id].encountered = true;
    }
  }

  if (mode === 'multi') {
    save.stats.modes.multi.matches += 1;
    if (winner === 'player') save.stats.modes.multi.p1Wins += 1;
    else if (winner === 'enemy') save.stats.modes.multi.p2Wins += 1;

    const seenMultiIds = new Set();
    for (const f of [...playerTeam, ...enemyTeam]) {
      if (f?.id && !seenMultiIds.has(f.id) && save.agents[f.id]) {
        seenMultiIds.add(f.id);
        save.agents[f.id].used = true;
      }
    }
  } else if (mode === 'single' || mode === 'tournament' || mode === 'team3v3') {
    const isWin = winner === 'player';
    save.stats.totalBattles += 1;
    if (isWin) {
      save.stats.totalWins += 1;
      save.stats.currentWinStreak += 1;
      save.stats.maxWinStreak = Math.max(save.stats.maxWinStreak, save.stats.currentWinStreak);
    } else {
      save.stats.totalLosses += 1;
      save.stats.currentWinStreak = 0;
    }

    if (mode === 'single') {
      if (isWin) save.stats.modes.single.wins += 1;
      else save.stats.modes.single.losses += 1;
    } else if (mode === 'team3v3') {
      if (isWin) {
        save.stats.modes.team3v3.wins += 1;
        if (playerTeam.length > 0 && playerTeam.every(f => f.hp > 0)) {
          save.stats.modes.team3v3.zeroDeathWins += 1;
        }
      } else {
        save.stats.modes.team3v3.losses += 1;
      }
    } else if (mode === 'tournament') {
      if (tourneyRound === 0) {
        save.stats.modes.tournament.runs += 1;
      }
      if (isTourneyChampion) {
        save.stats.modes.tournament.clears += 1;
        if (typeof tourneyTotalTurns === 'number' && Number.isFinite(tourneyTotalTurns) && tourneyTotalTurns > 0) {
          const prevBest = save.stats.modes.tournament.bestTurns;
          const turns = Math.floor(tourneyTotalTurns);
          save.stats.modes.tournament.bestTurns = prevBest === null ? turns : Math.min(prevBest, turns);
        }
      }
    }

    for (const syn of (battleState?.synergies?.player || [])) {
      if (syn?.id && Object.prototype.hasOwnProperty.call(save.stats.synergiesTriggered, syn.id)) {
        save.stats.synergiesTriggered[syn.id] += 1;
      }
    }

    const seenPlayerIds = new Set();
    for (const pf of playerTeam) {
      if (!pf?.id || !save.agents[pf.id]) continue;
      const ag = save.agents[pf.id];

      const dmg = toNonNegInt(pf.telemetry?.totalDamageDealt);
      const singleHit = toNonNegInt(pf.telemetry?.maxSingleHit);
      const crits = toNonNegInt(pf.telemetry?.crits);
      const kos = toNonNegInt(pf.telemetry?.kos);

      ag.damageDealt += dmg;
      ag.koCount += kos;
      save.stats.totalDamageDealt += dmg;
      save.stats.totalCrits += crits;
      save.stats.maxSingleHit = Math.max(save.stats.maxSingleHit, singleHit);

      if (!seenPlayerIds.has(pf.id)) {
        seenPlayerIds.add(pf.id);
        ag.used = true;
        if (isWin) ag.wins += 1;
        else ag.losses += 1;

        if (mode === 'team3v3') {
          if (isWin) ag.wins3v3 += 1;
          else ag.losses3v3 += 1;
        } else {
          if (isWin) ag.wins1v1 += 1;
          else ag.losses1v1 += 1;
        }

        if (mode === 'tournament' && isTourneyChampion) {
          ag.tourneyClears += 1;
        }
      }
    }
  }

  const { newlyUnlocked } = evaluateAchievements(save);
  persistSave(save, storageArg);
  return { save, newlyUnlocked };
}

export function getCodexSummary(save) {
  const s = save && typeof save === 'object' ? save : createDefaultSave();
  const agents = Object.values(s.agents || {});
  const achievements = Object.values(s.achievements || {});
  const synCounts = Object.values(s.stats?.synergiesTriggered || {});

  const encounteredCount = agents.filter(a => a?.encountered === true).length;
  const usedCount = agents.filter(a => a?.used === true).length;
  const unlockedAchievements = achievements.filter(a => a?.unlocked === true).length;
  const synergiesTriggeredCount = synCounts.filter(n => (Number(n) || 0) > 0).length;

  const totalBattles = toNonNegInt(s.stats?.totalBattles);
  const totalWins = toNonNegInt(s.stats?.totalWins);
  const totalLosses = toNonNegInt(s.stats?.totalLosses);
  const winRate = totalBattles > 0 ? Math.round((totalWins / totalBattles) * 100) : 0;

  return {
    encounteredCount,
    usedCount,
    totalAgents: AGENTS.length,
    unlockedAchievements,
    totalAchievements: ACHIEVEMENTS.length,
    synergiesTriggeredCount,
    totalSynergies: SYNERGIES.length,
    totalBattles,
    totalWins,
    totalLosses,
    winRate,
    currentWinStreak: toNonNegInt(s.stats?.currentWinStreak),
    maxWinStreak: toNonNegInt(s.stats?.maxWinStreak),
    totalCrits: toNonNegInt(s.stats?.totalCrits),
    totalDamageDealt: toNonNegInt(s.stats?.totalDamageDealt),
    maxSingleHit: toNonNegInt(s.stats?.maxSingleHit)
  };
}
