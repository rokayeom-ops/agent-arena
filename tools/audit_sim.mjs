import { AGENTS } from '../src/data/agents.js';
import { SYNERGIES, evaluateTeamSynergies } from '../src/data/synergies.js';
import { PLUGINS } from '../src/data/plugins.js';
import {
  createBattleState,
  createTeamBattleState,
  createMulberry32,
  applyOpeningPassives,
  installSkillPlugin,
  resolveTurn
} from '../src/engine/battleEngine.js';
import {
  chooseAiAction,
  chooseAiSwitchTarget,
  chooseAiPluginInstall
} from '../src/engine/aiController.js';

// Parse optional --seed=12345 CLI arg (default deterministic seed)
const seedArg = process.argv.find(arg => arg.startsWith('--seed='));
const BASE_SEED = seedArg ? ((Number(seedArg.split('=')[1]) >>> 0) || 20260305) : 20260305;
const masterRng = createMulberry32(BASE_SEED);

function nextSeed() {
  return ((masterRng() * 0xFFFFFFFF) >>> 0) || 1;
}

function fisherYatesShuffle(arr, rng) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function ci95Pct(wins, total) {
  if (total <= 0) return '±0.0%';
  const p = wins / total;
  const margin = 1.96 * Math.sqrt((p * (1 - p)) / total) * 100;
  return `±${margin.toFixed(1)}%`;
}

function getPureSynergyDecks(syn) {
  const members = syn.members;
  const decks = [];
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      for (let k = j + 1; k < members.length; k++) {
        const team = [members[i], members[j], members[k]];
        const active = evaluateTeamSynergies(team);
        if (active.length === 1 && active[0].id === syn.id) {
          decks.push(team);
        }
      }
    }
  }
  return decks;
}

const t0 = performance.now();
let aiDecisions = 0;
let aiTimeMs = 0;
let pluginAiDecisions = 0;
let pluginAiTimeMs = 0;

function timedChooseAction(state, side, difficulty) {
  const s = performance.now();
  const act = chooseAiAction(state, side, difficulty);
  aiTimeMs += (performance.now() - s);
  aiDecisions++;
  return act;
}

function maybeInstallAiPlugin(state, side, difficulty) {
  const s = performance.now();
  const pick = chooseAiPluginInstall(state, side, difficulty);
  if (pick) {
    pluginAiTimeMs += (performance.now() - s);
    pluginAiDecisions++;
    installSkillPlugin(state, side, pick.skillIdx, pick.pluginId);
    return pick;
  }
  return null;
}

// ============================================================================
// 1. Full 1vs1 Round-Robin (20x19 x 4 = 1,520 matches)
// ============================================================================
const wins = Object.fromEntries(AGENTS.map(a => [a.id, 0]));
const games = Object.fromEntries(AGENTS.map(a => [a.id, 0]));
const pluginStats = Object.fromEntries(PLUGINS.map(p => [p.id, { picks1v1: 0, wins1v1: 0, picksAll: 0, winsAll: 0 }]));
const statusApplied = {};
let totalTurns = 0, totalMatches = 0, suddenDeaths = 0, draws1v1 = 0;
let totalPluginsInstalled1v1 = 0;
let highVsLowMatches = 0, highVsLowHighWins = 0, highVsLowLowWins = 0;

for (const a of AGENTS) {
  for (const b of AGENTS) {
    if (a.id === b.id) continue;
    for (let rep = 0; rep < 4; rep++) {
      const s = createBattleState(a.id, b.id, { seed: nextSeed() });
      applyOpeningPassives(s);
      let guard = 0, hitSd = false;
      while (!s.winner && guard < 40) {
        guard++;
        maybeInstallAiPlugin(s, 'player', 'hard');
        maybeInstallAiPlugin(s, 'enemy', 'hard');
        const pa = timedChooseAction(s, 'player', 'hard');
        const ea = timedChooseAction(s, 'enemy', 'hard');
        const { events } = resolveTurn(s, pa, ea);
        for (const ev of events) {
          if (ev.type === 'STATUS_APPLIED') statusApplied[ev.statusId] = (statusApplied[ev.statusId] || 0) + 1;
          if (ev.message?.includes('서든데스')) hitSd = true;
        }
      }
      totalMatches++;
      totalTurns += s.turn;
      if (hitSd) suddenDeaths++;
      games[a.id]++; games[b.id]++;
      if (s.winner === 'player') wins[a.id]++;
      else if (s.winner === 'enemy') wins[b.id]++;
      else draws1v1++;

      // Track High-SPD (SPD >= 85) vs Low-SPD (SPD <= 75) direct matchups
      const aHigh = a.stats.spd >= 85;
      const aLow = a.stats.spd <= 75;
      const bHigh = b.stats.spd >= 85;
      const bLow = b.stats.spd <= 75;
      if ((aHigh && bLow) || (aLow && bHigh)) {
        highVsLowMatches++;
        if (s.winner === 'player') {
          if (aHigh) highVsLowHighWins++;
          else highVsLowLowWins++;
        } else if (s.winner === 'enemy') {
          if (bHigh) highVsLowHighWins++;
          else highVsLowLowWins++;
        }
      }

      // Track plugin adoption & win rate
      for (const side of ['player', 'enemy']) {
        const won = s.winner === side;
        const ids = s.installedPluginIds?.[side] || [];
        totalPluginsInstalled1v1 += ids.length;
        for (const pid of ids) {
          if (pluginStats[pid]) {
            pluginStats[pid].picks1v1++;
            pluginStats[pid].picksAll++;
            if (won) {
              pluginStats[pid].wins1v1++;
              pluginStats[pid].winsAll++;
            }
          }
        }
      }
    }
  }
}

const ranking = AGENTS.map(a => ({
  id: a.id,
  name: a.name,
  type: a.type,
  spd: a.stats.spd,
  wins: wins[a.id],
  games: games[a.id],
  winPct: +(wins[a.id] / games[a.id] * 100).toFixed(1),
  ci95: ci95Pct(wins[a.id], games[a.id])
})).sort((x, y) => y.winPct - x.winPct);

const highSpdAgents = ranking.filter(r => r.spd >= 85);
const midSpdAgents = ranking.filter(r => r.spd > 75 && r.spd < 85);
const lowSpdAgents = ranking.filter(r => r.spd <= 75);
const avgWinOf = (arr) => arr.length > 0 ? +(arr.reduce((sum, r) => sum + r.winPct, 0) / arr.length).toFixed(1) : 0;
const highSpdAvg = avgWinOf(highSpdAgents);
const midSpdAvg = avgWinOf(midSpdAgents);
const lowSpdAvg = avgWinOf(lowSpdAgents);

const typeStats = {};
for (const r of ranking) {
  if (!typeStats[r.type]) typeStats[r.type] = [];
  typeStats[r.type].push(r.winPct);
}
const typeAvg = Object.fromEntries(
  Object.entries(typeStats).map(([k, arr]) => [k, +(arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(1)])
);

console.log(`=== AGENT ARENA AUDIT SIM v4 (v4.1 Balance + Plugins + Tempo, seed=${BASE_SEED}) ===`);
console.log('\n=== 1. 1vs1 FULL ROUND-ROBIN (1,520 MATCHES) ===');
console.log({
  avgTurns: +(totalTurns / totalMatches).toFixed(2),
  avgPluginsPerMatch: +(totalPluginsInstalled1v1 / totalMatches).toFixed(2),
  suddenDeathPct: +(suddenDeaths / totalMatches * 100).toFixed(1),
  draws: draws1v1,
  statusApplied
});
console.table(ranking.map(({ name, type, spd, wins: w, games: g, winPct, ci95 }) => ({ name, type, spd, wins: w, games: g, winPct, ci95 })));
console.log('Win-rate Spread:', +(ranking[0].winPct - ranking[ranking.length - 1].winPct).toFixed(1) + '%p');
console.log('Type Average Win%:', typeAvg);

console.log('\n=== 1b. HIGH-SPD (>=85) vs LOW-SPD (<=75) AUDIT ===');
console.log({
  highSpdCount: highSpdAgents.length,
  highSpdOverallWinPct: highSpdAvg,
  midSpdCount: midSpdAgents.length,
  midSpdOverallWinPct: midSpdAvg,
  lowSpdCount: lowSpdAgents.length,
  lowSpdOverallWinPct: lowSpdAvg,
  overallHighMinusLowGapPctPts: +(highSpdAvg - lowSpdAvg).toFixed(1),
  directHighVsLowMatches: highVsLowMatches,
  directHighWinPct: highVsLowMatches > 0 ? +(highVsLowHighWins / highVsLowMatches * 100).toFixed(1) : 0,
  directLowWinPct: highVsLowMatches > 0 ? +(highVsLowLowWins / highVsLowMatches * 100).toFixed(1) : 0,
  directGapPctPts: highVsLowMatches > 0 ? +((highVsLowHighWins - highVsLowLowWins) / highVsLowMatches * 100).toFixed(1) : 0
});

// ============================================================================
// 2. 3vs3 Random Team Matches (600 matches = 1,200 team appearances)
// ============================================================================
const tWins = Object.fromEntries(AGENTS.map(a => [a.id, 0]));
const tGames = Object.fromEntries(AGENTS.map(a => [a.id, 0]));
const synStats = Object.fromEntries(SYNERGIES.map(syn => [syn.id, { teams: 0, wins: 0 }]));
let synActiveTeams = 0, synActiveWins = 0;
let noSynTeams = 0, noSynWins = 0;
let openingSynergyEvents = 0;
let draws3v3 = 0;

function run3v3Match(pTeam, eTeam) {
  const s = createTeamBattleState(pTeam, eTeam, { seed: nextSeed() });
  const openEvs = applyOpeningPassives(s);
  const synFired = openEvs.filter(e => e.type === 'SYNERGY_TRIGGER').length;
  let guard = 0;
  while (!s.winner && guard < 80) {
    guard++;
    maybeInstallAiPlugin(s, 'player', 'hard');
    maybeInstallAiPlugin(s, 'enemy', 'hard');
    const pa = timedChooseAction(s, 'player', 'hard');
    const ea = timedChooseAction(s, 'enemy', 'hard');
    resolveTurn(s, pa, ea, { autoSwitch: chooseAiSwitchTarget });
  }
  for (const side of ['player', 'enemy']) {
    const won = s.winner === side;
    const ids = s.installedPluginIds?.[side] || [];
    for (const pid of ids) {
      if (pluginStats[pid]) {
        pluginStats[pid].picksAll++;
        if (won) pluginStats[pid].winsAll++;
      }
    }
  }
  return { state: s, synFired };
}

const RANDOM_3V3_MATCHES = 600;
for (let m = 0; m < RANDOM_3V3_MATCHES; m++) {
  const sh = fisherYatesShuffle(AGENTS, masterRng);
  const pTeam = sh.slice(0, 3).map(a => a.id);
  const eTeam = sh.slice(3, 6).map(a => a.id);
  const { state: s, synFired } = run3v3Match(pTeam, eTeam);
  openingSynergyEvents += synFired;
  if (!s.winner) draws3v3++;

  for (const id of pTeam) { tGames[id]++; if (s.winner === 'player') tWins[id]++; }
  for (const id of eTeam) { tGames[id]++; if (s.winner === 'enemy') tWins[id]++; }

  for (const side of ['player', 'enemy']) {
    const activeSyns = s.synergies?.[side] || [];
    const won = s.winner === side;
    if (activeSyns.length >= 1) {
      synActiveTeams++;
      if (won) synActiveWins++;
    } else {
      noSynTeams++;
      if (won) noSynWins++;
    }
    for (const syn of activeSyns) {
      synStats[syn.id].teams++;
      if (won) synStats[syn.id].wins++;
    }
  }
}

const tRank = AGENTS.map(a => ({
  name: a.name,
  type: a.type,
  games: tGames[a.id],
  winPct: tGames[a.id] > 0 ? +(tWins[a.id] / tGames[a.id] * 100).toFixed(1) : 0,
  ci95: ci95Pct(tWins[a.id], tGames[a.id])
})).sort((x, y) => y.winPct - x.winPct);

console.log(`\n=== 2. 3vs3 TEAM BATTLE (${RANDOM_3V3_MATCHES} RANDOM MATCHES, draws=${draws3v3}) ===`);
console.log('Top 5 in 3vs3:', tRank.slice(0, 5));
console.log('Bottom 5 in 3vs3:', tRank.slice(-5));

const synergyReport = SYNERGIES.map(syn => {
  const st = synStats[syn.id];
  return {
    id: syn.id,
    name: syn.name,
    teams: st.teams,
    triggerPct: +(st.teams / (RANDOM_3V3_MATCHES * 2) * 100).toFixed(1),
    wins: st.wins,
    winPct: st.teams > 0 ? +(st.wins / st.teams * 100).toFixed(1) : 0,
    ci95: ci95Pct(st.wins, st.teams)
  };
});
console.log('\n=== 2b. 3vs3 RANDOM SYNERGY AUDIT ===');
console.log('Opening SYNERGY_TRIGGER events fired:', openingSynergyEvents);
console.table(synergyReport);
console.log('Overall Synergy Comparison:', {
  synergyActive: {
    teams: synActiveTeams,
    wins: synActiveWins,
    winPct: synActiveTeams > 0 ? +(synActiveWins / synActiveTeams * 100).toFixed(1) : 0,
    ci95: ci95Pct(synActiveWins, synActiveTeams)
  },
  noSynergy: {
    teams: noSynTeams,
    wins: noSynWins,
    winPct: noSynTeams > 0 ? +(noSynWins / noSynTeams * 100).toFixed(1) : 0,
    ci95: ci95Pct(noSynWins, noSynTeams)
  },
  gapPctPts: synActiveTeams > 0 && noSynTeams > 0
    ? +((synActiveWins / synActiveTeams - noSynWins / noSynTeams) * 100).toFixed(1)
    : 0
});

// ============================================================================
// 3. 3vs3 Meta Synergy Deck Head-to-Head Round-Robin (5x4 x 10 = 200 matches)
// ============================================================================
const pureDecks = Object.fromEntries(SYNERGIES.map(syn => [syn.id, getPureSynergyDecks(syn)]));
const metaWins = Object.fromEntries(SYNERGIES.map(syn => [syn.id, 0]));
const metaGames = Object.fromEntries(SYNERGIES.map(syn => [syn.id, 0]));
const metaMatrix = Object.fromEntries(
  SYNERGIES.map(s1 => [s1.id, Object.fromEntries(SYNERGIES.map(s2 => [s2.id, { w: 0, g: 0 }]))])
);
const META_REPS = 10;

for (const sA of SYNERGIES) {
  for (const sB of SYNERGIES) {
    if (sA.id === sB.id) continue;
    const decksA = pureDecks[sA.id];
    const decksB = pureDecks[sB.id];
    for (let rep = 0; rep < META_REPS; rep++) {
      const teamA = fisherYatesShuffle(decksA[Math.floor(masterRng() * decksA.length)], masterRng);
      const teamB = fisherYatesShuffle(decksB[Math.floor(masterRng() * decksB.length)], masterRng);
      const { state: s } = run3v3Match(teamA, teamB);
      metaGames[sA.id]++;
      metaGames[sB.id]++;
      metaMatrix[sA.id][sB.id].g++;
      metaMatrix[sB.id][sA.id].g++;
      if (s.winner === 'player') {
        metaWins[sA.id]++;
        metaMatrix[sA.id][sB.id].w++;
      } else if (s.winner === 'enemy') {
        metaWins[sB.id]++;
        metaMatrix[sB.id][sA.id].w++;
      }
    }
  }
}

const metaReport = SYNERGIES.map(syn => ({
  id: syn.id,
  name: syn.name,
  games: metaGames[syn.id],
  wins: metaWins[syn.id],
  winPct: metaGames[syn.id] > 0 ? +(metaWins[syn.id] / metaGames[syn.id] * 100).toFixed(1) : 0,
  ci95: ci95Pct(metaWins[syn.id], metaGames[syn.id])
})).sort((a, b) => b.winPct - a.winPct);

console.log(`\n=== 3. 3vs3 META SYNERGY HEAD-TO-HEAD (${SYNERGIES.length * (SYNERGIES.length - 1) * META_REPS} MATCHES) ===`);
console.table(metaReport);

// ============================================================================
// 4. 8-Plugin Adoption & Win-Rate Audit (1vs1 + All Simulated Matches)
// ============================================================================
const totalPicksAll = Object.values(pluginStats).reduce((s, x) => s + x.picksAll, 0);
const pluginReport = PLUGINS.map(p => {
  const st = pluginStats[p.id];
  return {
    id: p.id,
    name: p.name,
    picks1v1: st.picks1v1,
    win1v1Pct: st.picks1v1 > 0 ? +(st.wins1v1 / st.picks1v1 * 100).toFixed(1) : 0,
    picksAll: st.picksAll,
    sharePct: totalPicksAll > 0 ? +(st.picksAll / totalPicksAll * 100).toFixed(1) : 0,
    winAllPct: st.picksAll > 0 ? +(st.winsAll / st.picksAll * 100).toFixed(1) : 0,
    ci95All: ci95Pct(st.winsAll, st.picksAll)
  };
}).sort((a, b) => b.winAllPct - a.winAllPct);

console.log('\n=== 4. 8-PLUGIN ADOPTION & WIN-RATE AUDIT ===');
console.table(pluginReport);

const elapsedSec = ((performance.now() - t0) / 1000).toFixed(2);
const avgAiMs = (aiTimeMs / Math.max(1, aiDecisions)).toFixed(3);
const avgPluginAiMs = (pluginAiTimeMs / Math.max(1, pluginAiDecisions)).toFixed(3);

// ============================================================================
// 5. v4.1 Balance Gate Summary
// ============================================================================
const spread1v1 = +(ranking[0].winPct - ranking[ranking.length - 1].winPct).toFixed(1);
const directSpdGap = highVsLowMatches > 0 ? +((highVsLowHighWins - highVsLowLowWins) / highVsLowMatches * 100).toFixed(1) : 0;
const pluginMinAll = Math.min(...pluginReport.map(p => p.winAllPct));
const pluginMaxAll = Math.max(...pluginReport.map(p => p.winAllPct));
const pluginMin1v1 = Math.min(...pluginReport.map(p => p.win1v1Pct));
const pluginMax1v1 = Math.max(...pluginReport.map(p => p.win1v1Pct));
const metaSpread = +(metaReport[0].winPct - metaReport[metaReport.length - 1].winPct).toFixed(1);

const gate1v1 = spread1v1 <= 16.0;
const gateSpd = Math.abs(directSpdGap) <= 6.0;
const gatePlugins = pluginMinAll >= 45.0 && pluginMaxAll <= 57.0 && pluginMin1v1 >= 45.0 && pluginMax1v1 <= 57.0;
const gateMeta = metaSpread <= 12.0;

console.log('\n[BALANCE GATE SUMMARY]');
console.log(`  1vs1 Spread (<= 16.0%p):           ${spread1v1}%p (${ranking[0].name} ${ranking[0].winPct}% ~ ${ranking[ranking.length - 1].name} ${ranking[ranking.length - 1].winPct}%) [${gate1v1 ? 'PASS' : 'FAIL'}]`);
console.log(`  Direct High-vs-Low SPD (|gap|<=6): ${directSpdGap > 0 ? '+' : ''}${directSpdGap}%p [${gateSpd ? 'PASS' : 'FAIL'}]`);
console.log(`  8 Plugins Range (45.0%~57.0%):     1v1=${pluginMin1v1}%~${pluginMax1v1}% | All=${pluginMinAll}%~${pluginMaxAll}% [${gatePlugins ? 'PASS' : 'FAIL'}]`);
console.log(`  3vs3 Meta Synergy Spread (<=12%p): ${metaSpread}%p (${metaReport[0].name} ${metaReport[0].winPct}% ~ ${metaReport[metaReport.length - 1].name} ${metaReport[metaReport.length - 1].winPct}%) [${gateMeta ? 'PASS' : 'FAIL'}]`);
console.log(`  OVERALL GATE:                      ${(gate1v1 && gateSpd && gatePlugins && gateMeta) ? 'ALL PASS' : 'NEEDS TUNING'}`);

console.log(`\n[Perf] Total elapsed: ${elapsedSec}s | Action AI: ${aiDecisions} (${avgAiMs}ms avg) | Plugin AI: ${pluginAiDecisions} (${avgPluginAiMs}ms avg)`);
