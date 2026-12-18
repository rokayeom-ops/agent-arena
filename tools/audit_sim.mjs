import { AGENTS } from '../src/data/agents.js';
import { SYNERGIES } from '../src/data/synergies.js';
import {
  createBattleState,
  createTeamBattleState,
  applyOpeningPassives,
  resolveActionOrder,
  executeSingleAction,
  resolveTurnEnd,
  switchFighter,
  getAliveBench
} from '../src/engine/battleEngine.js';
import { chooseAiAction, chooseAiSwitchTarget } from '../src/engine/aiController.js';

// 1. Full 1vs1 Round-Robin (20x19 x 4 = 1,520 matches)
const wins = Object.fromEntries(AGENTS.map(a => [a.id, 0]));
const games = Object.fromEntries(AGENTS.map(a => [a.id, 0]));
const statusApplied = {};
let totalTurns = 0, totalMatches = 0, suddenDeaths = 0;

for (const a of AGENTS) {
  for (const b of AGENTS) {
    if (a.id === b.id) continue;
    for (let rep = 0; rep < 4; rep++) {
      const s = createBattleState(a.id, b.id);
      applyOpeningPassives(s);
      let guard = 0, hitSd = false;
      while (!s.winner && guard < 40) {
        guard++;
        const pa = chooseAiAction(s, 'player', 'hard');
        const ea = chooseAiAction(s, 'enemy', 'hard');
        const order = resolveActionOrder(s, pa, ea);
        for (let i = 0; i < order.length; i++) {
          if (s.winner) break;
          const side = order[i];
          const evs = executeSingleAction(s, side, side === 'player' ? pa : ea, i === 0);
          for (const ev of evs) {
            if (ev.type === 'STATUS_APPLIED') statusApplied[ev.statusId] = (statusApplied[ev.statusId] || 0) + 1;
          }
        }
        if (!s.winner) {
          const endEvs = resolveTurnEnd(s);
          if (endEvs.some(e => e.message?.includes('서든데스'))) hitSd = true;
        }
      }
      totalMatches++;
      totalTurns += s.turn;
      if (hitSd) suddenDeaths++;
      games[a.id]++; games[b.id]++;
      if (s.winner === 'player') wins[a.id]++;
      else if (s.winner === 'enemy') wins[b.id]++;
    }
  }
}

const ranking = AGENTS.map(a => ({
  name: a.name,
  type: a.type,
  winPct: +(wins[a.id] / games[a.id] * 100).toFixed(1)
})).sort((x, y) => y.winPct - x.winPct);

const typeStats = {};
for (const r of ranking) {
  if (!typeStats[r.type]) typeStats[r.type] = [];
  typeStats[r.type].push(r.winPct);
}
const typeAvg = Object.fromEntries(Object.entries(typeStats).map(([k, arr]) => [k, +(arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(1)]));

console.log('=== 1vs1 FULL ROUND-ROBIN (1,520 MATCHES) ===');
console.log({ avgTurns: +(totalTurns / totalMatches).toFixed(2), suddenDeathPct: +(suddenDeaths / totalMatches * 100).toFixed(1), statusApplied });
console.log('Top 5 Agents:', ranking.slice(0, 5));
console.log('Bottom 5 Agents:', ranking.slice(-5));
console.log('Win-rate Spread:', +(ranking[0].winPct - ranking[ranking.length - 1].winPct).toFixed(1) + '%');
console.log('Type Average Win%:', typeAvg);

// 2. 3vs3 Random Team Matches (300 matches = 600 team appearances)
const tWins = Object.fromEntries(AGENTS.map(a => [a.id, 0]));
const tGames = Object.fromEntries(AGENTS.map(a => [a.id, 0]));
const synStats = Object.fromEntries(SYNERGIES.map(syn => [syn.id, { teams: 0, wins: 0 }]));
let synActiveTeams = 0, synActiveWins = 0;
let noSynTeams = 0, noSynWins = 0;
let openingSynergyEvents = 0;

for (let m = 0; m < 300; m++) {
  const sh = [...AGENTS].sort(() => Math.random() - 0.5);
  const pTeam = sh.slice(0, 3).map(a => a.id);
  const eTeam = sh.slice(3, 6).map(a => a.id);
  const s = createTeamBattleState(pTeam, eTeam);
  const openEvs = applyOpeningPassives(s);
  openingSynergyEvents += openEvs.filter(e => e.type === 'SYNERGY_TRIGGER').length;
  let guard = 0;
  while (!s.winner && guard < 80) {
    guard++;
    const pa = chooseAiAction(s, 'player', 'hard');
    const ea = chooseAiAction(s, 'enemy', 'hard');
    const order = resolveActionOrder(s, pa, ea);
    let fainted = false;
    for (let i = 0; i < order.length; i++) {
      if (s.winner) break;
      const side = order[i];
      if (s.fighters[side].hp <= 0) continue;
      const evs = executeSingleAction(s, side, side === 'player' ? pa : ea, i === 0);
      if (evs.some(e => e.type === 'FAINT')) fainted = true;
      for (const sd of ['player', 'enemy']) {
        if (!s.winner && s.fighters[sd].hp <= 0 && getAliveBench(s, sd).length > 0) {
          switchFighter(s, sd, chooseAiSwitchTarget(s, sd));
        }
      }
      if (fainted) break;
    }
    if (!s.winner) {
      resolveTurnEnd(s);
      for (const sd of ['player', 'enemy']) {
        if (!s.winner && s.fighters[sd].hp <= 0 && getAliveBench(s, sd).length > 0) {
          switchFighter(s, sd, chooseAiSwitchTarget(s, sd));
        }
      }
    }
  }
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
const tRank = AGENTS.map(a => ({ name: a.name, type: a.type, winPct: +(tWins[a.id] / tGames[a.id] * 100).toFixed(1) })).sort((x, y) => y.winPct - x.winPct);
console.log('\n=== 3vs3 TEAM BATTLE (300 RANDOM MATCHES) ===');
console.log('Top 5 in 3vs3:', tRank.slice(0, 5));
console.log('Bottom 5 in 3vs3:', tRank.slice(-5));

const synergyReport = SYNERGIES.map(syn => {
  const st = synStats[syn.id];
  return {
    id: syn.id,
    name: syn.name,
    teams: st.teams,
    triggerPct: +(st.teams / 600 * 100).toFixed(1),
    wins: st.wins,
    winPct: st.teams > 0 ? +(st.wins / st.teams * 100).toFixed(1) : 0
  };
});
console.log('\n=== 3vs3 SYNERGY AUDIT ===');
console.log('Opening SYNERGY_TRIGGER events fired:', openingSynergyEvents);
console.table(synergyReport);
console.log('Overall Synergy Comparison:', {
  synergyActive: {
    teams: synActiveTeams,
    wins: synActiveWins,
    winPct: synActiveTeams > 0 ? +(synActiveWins / synActiveTeams * 100).toFixed(1) : 0
  },
  noSynergy: {
    teams: noSynTeams,
    wins: noSynWins,
    winPct: noSynTeams > 0 ? +(noSynWins / noSynTeams * 100).toFixed(1) : 0
  }
});
