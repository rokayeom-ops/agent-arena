import { AGENTS } from '../src/data/agents.js';
import {
  createBattleState,
  createMulberry32,
  applyOpeningPassives,
  resolveTurn
} from '../src/engine/battleEngine.js';
import { chooseAiAction } from '../src/engine/aiController.js';

const seedArg = process.argv.find(arg => arg.startsWith('--seed='));
const BASE_SEED = seedArg ? ((Number(seedArg.split('=')[1]) >>> 0) || 20260305) : 20260305;
const masterRng = createMulberry32(BASE_SEED);

function simulateMatch(idA, idB, seed) {
  const state = createBattleState(idA, idB, { seed });
  applyOpeningPassives(state);
  let guard = 0;
  while (!state.winner && guard < 40) {
    guard++;
    const pAct = chooseAiAction(state, 'player', 'normal');
    const eAct = chooseAiAction(state, 'enemy', 'normal');
    resolveTurn(state, pAct, eAct);
  }
  return { winner: state.winner || 'draw', turns: state.turn };
}

const ROUNDS = 4; // 4 * 20 * 19 = 1,520 matches
const wins = Object.fromEntries(AGENTS.map(a => [a.id, 0]));
const draws = Object.fromEntries(AGENTS.map(a => [a.id, 0]));
const games = Object.fromEntries(AGENTS.map(a => [a.id, 0]));
let totalTurns = 0;
let totalGames = 0;
let totalDraws = 0;

for (let r = 0; r < ROUNDS; r++) {
  for (const a of AGENTS) {
    for (const b of AGENTS) {
      if (a.id === b.id) continue;
      const seed = ((masterRng() * 0xFFFFFFFF) >>> 0) || 1;
      const res = simulateMatch(a.id, b.id, seed);
      games[a.id]++;
      games[b.id]++;
      if (res.winner === 'player') wins[a.id]++;
      else if (res.winner === 'enemy') wins[b.id]++;
      else {
        draws[a.id]++;
        draws[b.id]++;
        totalDraws++;
      }
      totalTurns += res.turns;
      totalGames++;
    }
  }
}

const rows = AGENTS.map(a => ({
  id: a.id,
  name: a.name,
  type: a.type,
  draws: draws[a.id],
  winRate: Number(((wins[a.id] / games[a.id]) * 100).toFixed(1))
})).sort((x, y) => y.winRate - x.winRate);

console.log(`Simulated ${totalGames} battles (seed=${BASE_SEED}) | Avg turns: ${(totalTurns / totalGames).toFixed(2)} | Draws: ${totalDraws}`);
console.log('--- WIN RATE RANKING ---');
for (const r of rows) {
  console.log(`${String(r.winRate).padStart(5)}% (D:${String(r.draws).padStart(2)}) | ${r.type.padEnd(6)} | ${r.name} (${r.id})`);
}
