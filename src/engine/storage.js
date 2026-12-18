import { AGENTS } from '../data/agents.js';
import { SYNERGIES } from '../data/synergies.js';
import { ACHIEVEMENTS, evaluateAchievements } from '../data/achievements.js';

export const SAVE_STORAGE_KEY = 'aa_save_v3';

export const PLUGIN_IDS = [
  'turbo_priority',
  'parallel_thread',
  'prompt_cache',
  'guardrail_counter',
  'glitch_payload',
  'siphon_webhook',
  'overclock_burst',
  'mirror_sandbox'
];

const LEGACY_TUTORIAL_KEY = 'aa_tutorial_seen';
const LEGACY_TOURNEY_BEST_KEY = 'aa_tourney_best';
const LEGACY_MUTED_KEY = 'aa_muted';
const VALID_DIFFICULTIES = ['easy', 'normal', 'hard'];

export function resolveStorage(storageArg) {
  if (storageArg !== undefined) return storageArg;
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function safeGetItem(storage, key) {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(storage, key, value) {
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemoveItem(storage, key) {
  if (!storage) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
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

  const pluginsInstalled = {};
  const pluginsWon = {};
  for (const pid of PLUGIN_IDS) {
    pluginsInstalled[pid] = 0;
    pluginsWon[pid] = 0;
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
    prefs: {
      tutorialSeen: false,
      muted: false
    },
    stats: {
      totalBattles: 0,
      totalWins: 0,
      totalLosses: 0,
      currentWinStreak: 0,
      maxWinStreak: 0,
      modes: {
        single: { wins: 0, losses: 0 },
        multi: { matches: 0, p1Wins: 0, p2Wins: 0 },
        tournament: { runs: 0, clears: 0, bestTurns: null, bestRecord: null },
        team3v3: { wins: 0, losses: 0, zeroDeathWins: 0 }
      },
      difficulties: {
        easy: { wins: 0, losses: 0 },
        normal: { wins: 0, losses: 0 },
        hard: { wins: 0, losses: 0 }
      },
      synergiesTriggered,
      pluginsInstalled,
      pluginsWon,
      totalPluginsInstalled: 0,
      counterWins: 0,
      hardPluginWins: 0,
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

function parseBoolFlag(raw) {
  if (typeof raw !== 'string') return false;
  const v = raw.trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

function normalizeTourneyBestRecord(rec) {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return null;
  const rawTurns = rec.totalTurns !== undefined ? rec.totalTurns : rec.bestTurns;
  const turns = Number(rawTurns);
  if (!Number.isFinite(turns) || turns <= 0 || turns >= 999) return null;
  return {
    agentId: typeof rec.agentId === 'string' && rec.agentId.trim() ? rec.agentId.trim() : null,
    agentName: typeof rec.agentName === 'string' && rec.agentName.trim() ? rec.agentName.trim() : null,
    totalTurns: Math.floor(turns),
    date: typeof rec.date === 'string' && rec.date.trim() ? rec.date.trim() : null
  };
}

function normalizeSaveObject(parsed) {
  const base = createDefaultSave();
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base;

  base.updatedAt = typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null;

  const pPrefs = parsed.prefs && typeof parsed.prefs === 'object' && !Array.isArray(parsed.prefs)
    ? parsed.prefs
    : {};
  base.prefs.tutorialSeen = Boolean(pPrefs.tutorialSeen);
  base.prefs.muted = Boolean(pPrefs.muted);

  const pStats = parsed.stats && typeof parsed.stats === 'object' && !Array.isArray(parsed.stats)
    ? parsed.stats
    : {};
  base.stats.totalBattles = toNonNegInt(pStats.totalBattles);
  base.stats.totalWins = toNonNegInt(pStats.totalWins);
  base.stats.totalLosses = toNonNegInt(pStats.totalLosses);
  base.stats.currentWinStreak = toNonNegInt(pStats.currentWinStreak);
  base.stats.maxWinStreak = toNonNegInt(pStats.maxWinStreak);
  base.stats.totalDamageDealt = toNonNegInt(pStats.totalDamageDealt);
  base.stats.maxSingleHit = toNonNegInt(pStats.maxSingleHit);
  base.stats.totalCrits = toNonNegInt(pStats.totalCrits);

  const pModes = pStats.modes && typeof pStats.modes === 'object' && !Array.isArray(pStats.modes)
    ? pStats.modes
    : {};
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
    base.stats.modes.tournament.bestTurns = Number.isFinite(bt) && bt > 0 && bt < 999 ? Math.floor(bt) : null;
    const normalizedBest = normalizeTourneyBestRecord(pModes.tournament.bestRecord);
    base.stats.modes.tournament.bestRecord = normalizedBest;
    if (normalizedBest && (base.stats.modes.tournament.bestTurns === null || normalizedBest.totalTurns < base.stats.modes.tournament.bestTurns)) {
      base.stats.modes.tournament.bestTurns = normalizedBest.totalTurns;
    }
  }
  if (pModes.team3v3 && typeof pModes.team3v3 === 'object') {
    base.stats.modes.team3v3.wins = toNonNegInt(pModes.team3v3.wins);
    base.stats.modes.team3v3.losses = toNonNegInt(pModes.team3v3.losses);
    base.stats.modes.team3v3.zeroDeathWins = toNonNegInt(pModes.team3v3.zeroDeathWins);
  }

  const pDiffs = pStats.difficulties && typeof pStats.difficulties === 'object' && !Array.isArray(pStats.difficulties)
    ? pStats.difficulties
    : {};
  for (const diff of VALID_DIFFICULTIES) {
    const src = pDiffs[diff];
    if (src && typeof src === 'object') {
      base.stats.difficulties[diff] = {
        wins: toNonNegInt(src.wins),
        losses: toNonNegInt(src.losses)
      };
    }
  }

  const pSyns = pStats.synergiesTriggered && typeof pStats.synergiesTriggered === 'object'
    ? pStats.synergiesTriggered
    : {};
  for (const syn of SYNERGIES) {
    base.stats.synergiesTriggered[syn.id] = toNonNegInt(pSyns[syn.id]);
  }

  const pPluginsInstalled = pStats.pluginsInstalled && typeof pStats.pluginsInstalled === 'object' && !Array.isArray(pStats.pluginsInstalled)
    ? pStats.pluginsInstalled
    : {};
  const pPluginsWon = pStats.pluginsWon && typeof pStats.pluginsWon === 'object' && !Array.isArray(pStats.pluginsWon)
    ? pStats.pluginsWon
    : {};
  let pluginInstallSum = 0;
  for (const pid of PLUGIN_IDS) {
    const installedCount = toNonNegInt(pPluginsInstalled[pid]);
    base.stats.pluginsInstalled[pid] = installedCount;
    base.stats.pluginsWon[pid] = toNonNegInt(pPluginsWon[pid]);
    pluginInstallSum += installedCount;
  }
  base.stats.totalPluginsInstalled = Math.max(toNonNegInt(pStats.totalPluginsInstalled), pluginInstallSum);
  base.stats.counterWins = toNonNegInt(pStats.counterWins);
  base.stats.hardPluginWins = toNonNegInt(pStats.hardPluginWins);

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

function migrateLegacyKeys(save, parsed, storage) {
  if (!storage) return save;

  const hasExplicitTutorial = typeof parsed?.prefs?.tutorialSeen === 'boolean';
  if (!hasExplicitTutorial) {
    const legacyTutorial = safeGetItem(storage, LEGACY_TUTORIAL_KEY);
    if (parseBoolFlag(legacyTutorial)) {
      save.prefs.tutorialSeen = true;
    }
  }

  const hasExplicitMuted = typeof parsed?.prefs?.muted === 'boolean';
  if (!hasExplicitMuted) {
    const legacyMuted = safeGetItem(storage, LEGACY_MUTED_KEY);
    if (parseBoolFlag(legacyMuted)) {
      save.prefs.muted = true;
    }
  }

  const hasExplicitBestRecord =
    parsed?.stats?.modes?.tournament !== undefined &&
    Object.prototype.hasOwnProperty.call(parsed.stats.modes.tournament, 'bestRecord');
  if (!hasExplicitBestRecord) {
    const legacyTourneyRaw = safeGetItem(storage, LEGACY_TOURNEY_BEST_KEY);
    if (legacyTourneyRaw && typeof legacyTourneyRaw === 'string') {
      let legacyObj = null;
      try {
        legacyObj = JSON.parse(legacyTourneyRaw);
      } catch {
        legacyObj = null;
      }
      if (legacyObj && typeof legacyObj === 'object' && !Array.isArray(legacyObj)) {
        const legacyClears = toNonNegInt(legacyObj.clears);
        if (legacyClears > save.stats.modes.tournament.clears) {
          save.stats.modes.tournament.clears = legacyClears;
        }
        const normalized = normalizeTourneyBestRecord(legacyObj);
        if (normalized) {
          const prevTurns = save.stats.modes.tournament.bestTurns;
          if (prevTurns === null || normalized.totalTurns < prevTurns) {
            save.stats.modes.tournament.bestTurns = normalized.totalTurns;
          }
          if (
            !save.stats.modes.tournament.bestRecord ||
            normalized.totalTurns < save.stats.modes.tournament.bestRecord.totalTurns
          ) {
            save.stats.modes.tournament.bestRecord = normalized;
          }
        }
      }
    }
  }

  return save;
}

export function loadSave(storageArg) {
  const storage = resolveStorage(storageArg);
  if (!storage) return createDefaultSave();

  const raw = safeGetItem(storage, SAVE_STORAGE_KEY);
  let parsed = null;
  if (raw && typeof raw === 'string') {
    try {
      const candidate = JSON.parse(raw);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate;
      }
    } catch {
      parsed = null;
    }
  }

  const save = normalizeSaveObject(parsed);
  return migrateLegacyKeys(save, parsed, storage);
}

export function persistSave(save, storageArg) {
  if (!save || typeof save !== 'object') return false;
  save.updatedAt = new Date().toISOString();
  const storage = resolveStorage(storageArg);
  if (!storage) return false;
  try {
    return safeSetItem(storage, SAVE_STORAGE_KEY, JSON.stringify(save));
  } catch {
    return false;
  }
}

export function resetSave(storageArg) {
  const existing = loadSave(storageArg);
  const fresh = createDefaultSave();
  fresh.prefs.tutorialSeen = Boolean(existing.prefs?.tutorialSeen);
  fresh.prefs.muted = Boolean(existing.prefs?.muted);
  fresh.updatedAt = new Date().toISOString();
  const storage = resolveStorage(storageArg);
  if (storage) {
    try {
      safeSetItem(storage, SAVE_STORAGE_KEY, JSON.stringify(fresh));
    } catch {
      // Ignore QuotaExceededError / SecurityError
    }
    safeRemoveItem(storage, LEGACY_TOURNEY_BEST_KEY);
  }
  return fresh;
}

export function getTutorialSeen(storageArg) {
  return Boolean(loadSave(storageArg).prefs.tutorialSeen);
}

export function setTutorialSeen(seen = true, storageArg) {
  const save = loadSave(storageArg);
  save.prefs.tutorialSeen = Boolean(seen);
  persistSave(save, storageArg);
  return save.prefs.tutorialSeen;
}

export function getMutedPref(storageArg) {
  return Boolean(loadSave(storageArg).prefs.muted);
}

export function setMutedPref(muted, storageArg) {
  const save = loadSave(storageArg);
  save.prefs.muted = Boolean(muted);
  persistSave(save, storageArg);
  return save.prefs.muted;
}

export function getTourneyBest(storageArg) {
  return loadSave(storageArg).stats.modes.tournament.bestRecord;
}

export function setTourneyBest(record, storageArg) {
  const save = loadSave(storageArg);
  if (record === null) {
    save.stats.modes.tournament.bestRecord = null;
    persistSave(save, storageArg);
    return null;
  }

  const candidate = normalizeTourneyBestRecord({
    ...record,
    date: typeof record?.date === 'string' && record.date.trim()
      ? record.date.trim()
      : new Date().toISOString()
  });
  if (!candidate) {
    return save.stats.modes.tournament.bestRecord;
  }

  const current = save.stats.modes.tournament.bestRecord;
  if (!current || candidate.totalTurns <= current.totalTurns) {
    save.stats.modes.tournament.bestRecord = candidate;
  }

  const prevTurns = save.stats.modes.tournament.bestTurns;
  save.stats.modes.tournament.bestTurns = prevTurns === null
    ? candidate.totalTurns
    : Math.min(prevTurns, candidate.totalTurns);

  persistSave(save, storageArg);
  return save.stats.modes.tournament.bestRecord;
}

export function exportSaveJson(storageArg) {
  const save = loadSave(storageArg);
  return JSON.stringify(save, null, 2);
}

export function importSaveJson(rawJson, storageArg) {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return { ok: false, error: '비어 있거나 올바르지 않은 JSON 문자열입니다.' };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return { ok: false, error: `JSON 파싱 오류: ${err?.message || 'invalid JSON'}` };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '세이브 데이터는 JSON 객체여야 합니다.' };
  }

  const hasKnownShape =
    (parsed.stats && typeof parsed.stats === 'object' && !Array.isArray(parsed.stats)) ||
    (parsed.agents && typeof parsed.agents === 'object' && !Array.isArray(parsed.agents)) ||
    typeof parsed.version === 'number';
  if (!hasKnownShape) {
    return { ok: false, error: '유효한 AGENT ARENA 세이브 구조(stats/agents/version)가 아닙니다.' };
  }

  const save = normalizeSaveObject(parsed);
  persistSave(save, storageArg);
  return { ok: true, save };
}

export function recordBattleOutcome(
  {
    mode,
    winner,
    battleState,
    difficulty = null,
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

    if (typeof difficulty === 'string' && VALID_DIFFICULTIES.includes(difficulty)) {
      if (isWin) save.stats.difficulties[difficulty].wins += 1;
      else save.stats.difficulties[difficulty].losses += 1;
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

          const lead = playerTeam[0];
          const prevRecord = save.stats.modes.tournament.bestRecord;
          if (!prevRecord || turns <= prevRecord.totalTurns) {
            save.stats.modes.tournament.bestRecord = {
              agentId: lead?.id || null,
              agentName: lead?.agent?.name || null,
              totalTurns: turns,
              date: new Date().toISOString()
            };
          }
        }
      }
    }

    for (const syn of (battleState?.synergies?.player || [])) {
      if (syn?.id && Object.prototype.hasOwnProperty.call(save.stats.synergiesTriggered, syn.id)) {
        save.stats.synergiesTriggered[syn.id] += 1;
      }
    }

    const pPlugins = Array.isArray(battleState?.installedPluginIds?.player)
      ? battleState.installedPluginIds.player
      : [];
    let validPluginsCount = 0;
    for (const pid of pPlugins) {
      if (typeof pid === 'string' && Object.prototype.hasOwnProperty.call(save.stats.pluginsInstalled, pid)) {
        save.stats.pluginsInstalled[pid] += 1;
        save.stats.totalPluginsInstalled += 1;
        validPluginsCount += 1;
        if (isWin) {
          save.stats.pluginsWon[pid] += 1;
        }
      }
    }
    if (isWin && battleState?.counterActionTriggered?.player) {
      save.stats.counterWins += 1;
    }
    if (isWin && difficulty === 'hard' && validPluginsCount > 0) {
      save.stats.hardPluginWins += 1;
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
  const pluginCounts = Object.values(s.stats?.pluginsInstalled || {});

  const encounteredCount = agents.filter(a => a?.encountered === true).length;
  const usedCount = agents.filter(a => a?.used === true).length;
  const unlockedAchievements = achievements.filter(a => a?.unlocked === true).length;
  const synergiesTriggeredCount = synCounts.filter(n => (Number(n) || 0) > 0).length;
  const pluginsInstalledCount = pluginCounts.filter(n => (Number(n) || 0) > 0).length;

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
    pluginsInstalledCount,
    totalPlugins: PLUGIN_IDS.length,
    totalPluginsInstalled: toNonNegInt(s.stats?.totalPluginsInstalled),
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
