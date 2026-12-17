import { getTypeMultiplier } from '../data/types.js';
import { GUARD_ACTION, canUseAction, getEffectiveSkillCost, getStat, getAliveBench } from './battleEngine.js';

function estimateAttackDamage(state, actor, target, skill) {
  if (skill.kind !== 'attack' && skill.kind !== 'copy') return 0;
  let power = skill.kind === 'copy' ? (target.lastAttackSkill?.power || 65) : (skill.power || 40);
  const hits = skill.kind === 'copy' ? (target.lastAttackSkill?.hits || 1) : (skill.hits || 1);
  const sType = skill.kind === 'copy' ? (target.lastAttackSkill?.type || actor.agent.type) : skill.type;
  const mult = getTypeMultiplier(sType, target.agent.type, state.isTeam3v3);
  const stab = sType === actor.agent.type ? 1.15 : 1.0;
  const atk = skill.effects?.useDefAsAtk ? getStat(actor, 'def') : getStat(actor, 'atk');
  const def = getStat(target, 'def');
  return power * hits * (atk / def) * 0.36 * mult * stab * actor.nextBoost;
}

export function chooseAiSwitchTarget(state, side = 'enemy') {
  const opp = state.fighters[side === 'player' ? 'enemy' : 'player'];
  const bench = getAliveBench(state, side);
  if (bench.length === 0) return -1;

  let best = bench[0];
  let bestScore = -999;
  for (const b of bench) {
    const offMult = getTypeMultiplier(b.fighter.agent.type, opp.agent.type, true);
    const defMult = getTypeMultiplier(opp.agent.type, b.fighter.agent.type, true);
    const hpRatio = b.fighter.hp / b.fighter.maxHp;
    const sc = (offMult * 40) - (defMult * 35) + (hpRatio * 25);
    if (sc > bestScore) {
      bestScore = sc;
      best = b;
    }
  }
  return best.idx;
}

export function chooseAiAction(state, side = 'enemy', difficulty = 'normal') {
  const actor = state.fighters[side];
  const target = state.fighters[side === 'player' ? 'enemy' : 'player'];
  const rng = state.rng;

  // Tactical 3vs3 switching when heavily disadvantaged
  if (state.isTeam3v3 && difficulty !== 'easy') {
    const incomingMult = getTypeMultiplier(target.agent.type, actor.agent.type, true);
    const bench = getAliveBench(state, side);
    if (incomingMult > 1.2 && bench.length > 0 && actor.hp / actor.maxHp > 0.15) {
      const bestIdx = chooseAiSwitchTarget(state, side);
      if (bestIdx >= 0) {
        const candidate = state.teams[side][bestIdx];
        const candIncoming = getTypeMultiplier(target.agent.type, candidate.agent.type, true);
        const switchProb = difficulty === 'hard' ? 0.65 : 0.42;
        if (candIncoming <= 1.0 && rng() < switchProb) {
          return {
            id: '__switch__',
            name: '에이전트 교체',
            kind: 'switch',
            switchIdx: bestIdx,
            priority: 3,
            cost: 0
          };
        }
      }
    }
  }

  const candidates = [...actor.agent.skills, GUARD_ACTION].filter(a => canUseAction(actor, a).ok);
  if (candidates.length === 0) return actor.agent.skills[0];

  if (difficulty === 'easy') {
    const attackSkills = candidates.filter(a => a.kind !== 'guard');
    return attackSkills[Math.floor(rng() * attackSkills.length)] || candidates[0];
  }

  const scored = candidates.map(action => {
    let score = 10;
    const cost = getEffectiveSkillCost(actor, action);
    const estDmg = estimateAttackDamage(state, actor, target, action);

    if (action.kind === 'attack' || action.kind === 'copy') {
      score = estDmg;
      if (estDmg >= target.hp * 0.92) score += 120;
      if (action.effects?.status && !target.debuff) score += 16;
      if (action.effects?.dispelEnemy && (target.approval || target.modTimers.some(m => m.val > 0))) {
        score += difficulty === 'hard' ? 36 : 18;
      }
      if (action.effects?.drainEnemyTk && target.tk >= 35) score += 16;
      if (action.effects?.selfApproval && !actor.approval) score += 14;
      if (action.effects?.localRecoil && target.agent.type === 'LOCAL') score -= 18;
      if (action.effects?.shieldBreaker && target.approval) score += 25;
      if (cost === 0 && actor.tk < 35) score += 18;
      if (cost >= 50 && target.approval && !action.effects?.ignoreShield && difficulty === 'hard') {
        score -= 28;
      }
    } else if (action.kind === 'support') {
      const fx = action.effects || {};
      const oppSide = side === 'player' ? 'enemy' : 'player';
      const alreadyPending = (state.sidePendingHits?.[oppSide]?.length || 0) > 0;
      score = 12;
      if (actor.nextBoost > 1.0) score -= 28; // Don't waste charged nextBoost on another support!
      if (fx.selfHealPct) {
        const hpRatio = actor.hp / actor.maxHp;
        score += hpRatio < 0.45 ? 58 : hpRatio < 0.65 ? 20 : -22;
      }
      if (fx.cleanse && actor.debuff) score += 26;
      if (fx.selfApproval) {
        score += !actor.approval ? (target.tk >= 50 ? 42 : 20) : -24;
      }
      if ((fx.selfStat || fx.nextBoost) && actor.hp / actor.maxHp > 0.45 && state.turn <= 4) {
        const alreadyBuffed = actor.modTimers.some(m => m.val > 0);
        score += alreadyBuffed ? -10 : (difficulty === 'hard' ? 32 : 20);
      }
      if (fx.dispelEnemy && (target.approval || target.modTimers.some(m => m.val > 0))) score += 38;
      if (fx.delayedHit) {
        score += (!alreadyPending && target.hp / target.maxHp > 0.35) ? 28 : -32;
      }
    } else if (action.kind === 'guard') {
      score = 8;
      if (actor.tk < 30 && actor.hp / actor.maxHp > 0.30) score += 26;
      if (difficulty === 'hard' && target.tk >= 55 && !actor.approval && actor.hp / actor.maxHp < 0.65) {
        score += 42;
      }
    }

    const noise = difficulty === 'hard' ? (rng() * 6) : (rng() * 14);
    return { action, score: score + noise };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0].action;
}
