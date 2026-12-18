import { AGENTS } from '../src/data/agents.js';
import { SYNERGIES, evaluateTeamSynergies } from '../src/data/synergies.js';
import {
  createBattleState,
  createTeamBattleState,
  createMulberry32,
  applyOpeningPassives,
  resolveTurn
} from '../src/engine/battleEngine.js';
import { chooseAiAction, chooseAiSwitchTarget } from '../src/engine/aiController.js';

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

function timedChooseAction(state, side, difficulty) {
  const s = performance.now();
  const act = chooseAiAction(state, side, difficulty);
  aiTimeMs += (performance.now() - s);
  aiDecisions++;
  return act;
}

// ============================================================================
// 1. Full 1vs1 Round-Robin (20x19 x 4 = 1,520 matches)
// ============================================================================
const wins = Object.fromEntries(AGENTS.map(a => [a.id, 0]));
const games = Object.fromEntries(AGENTS.map(a => [a.id, 0]));
const statusApplied = {};
let totalTurns = 0, totalMatches = 0, suddenDeaths = 0, draws1v1 = 0;

for (const a of AGENTS) {
  for (const b of AGENTS) {
    if (a.id === b.id) continue;
    for (let rep = 0; rep < 4; rep++) {
      const s = createBattleState(a.id, b.id, { seed: nextSeed() });
      applyOpeningPassives(s);
      let guard = 0, hitSd = false;
      while (!s.winner && guard < 40) {
        guard++;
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
    }
  }
}

const ranking = AGENTS.map(a => ({
  id: a.id,
  name: a.name,
  type: a.type,
  wins: wins[a.id],
  games: games[a.id],
  winPct: +(wins[a.id] / games[a.id] * 100).toFixed(1),
  ci95: ci95Pct(wins[a.id], games[a.id])
})).sort((x, y) => y.winPct - x.winPct);

const typeStats = {};
for (const r of ranking) {
  if (!typeStats[r.type]) typeStats[r.type] = [];
  typeStats[r.type].push(r.winPct);
}
const typeAvg = Object.fromEntries(
  Object.entries(typeStats).map(([k, arr]) => [k, +(arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(1)])
);

console.log(`=== AGENT ARENA AUDIT SIM v2 (seed=${BASE_SEED}) ===`);
console.log('\n=== 1. 1vs1 FULL ROUND-ROBIN (1,520 MATCHES) ===');
console.log({
  avgTurns: +(totalTurns / totalMatches).toFixed(2),
  suddenDeathPct: +(suddenDeaths / totalMatches * 100).toFixed(1),
  draws: draws1v1,
  statusApplied
});
console.table(ranking.map(({ name, type, wins: w, games: g, winPct, ci95 }) => ({ name, type, wins: w, games: g, winPct, ci95 })));
console.log('Win-rate Spread:', +(ranking[0].winPct - ranking[ranking.length - 1].winPct).toFixed(1) + '%p');
console.log('Type Average Win%:', typeAvg);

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
    const pa = timedChooseAction(s, 'player', 'hard');
    const ea = timedChooseAction(s, 'enemy', 'hard');
    resolveTurn(s, pa, ea, { autoSwitch: chooseAiSwitchTarget });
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

const elapsedSec = ((performance.now() - t0) / 1000).toFixed(2);
const avgAiMs = (aiTimeMs / Math.max(1, aiDecisions)).toFixed(3);
console.log(`\n[Perf] Total elapsed: ${elapsedSec}s | AI decisions: ${aiDecisions} | Avg Hard AI decision: ${avgAiMs}ms`);
