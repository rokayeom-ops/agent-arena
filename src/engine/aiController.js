import { getTypeMultiplier } from '../data/types.js';
import { GUARD_ACTION, canUseAction, getEffectiveSkillCost, getStat } from './battleEngine.js';

function estimateAttackDamage(actor, target, skill) {
  if (skill.kind !== 'attack' && skill.kind !== 'copy') return 0;
  let power = skill.kind === 'copy' ? (target.lastAttackSkill?.power || 65) : (skill.power || 40);
  const hits = skill.kind === 'copy' ? (target.lastAttackSkill?.hits || 1) : (skill.hits || 1);
  const sType = skill.kind === 'copy' ? (target.lastAttackSkill?.type || actor.agent.type) : skill.type;
  const mult = getTypeMultiplier(sType, target.agent.type);
  const stab = sType === actor.agent.type ? 1.15 : 1.0;
  const atk = skill.effects?.useDefAsAtk ? getStat(actor, 'def') : getStat(actor, 'atk');
  const def = getStat(target, 'def');
  return power * hits * (atk / def) * 0.42 * mult * stab * actor.nextBoost;
}

export function chooseAiAction(state, side = 'enemy', difficulty = 'normal') {
  const actor = state.fighters[side];
  const target = state.fighters[side === 'player' ? 'enemy' : 'player'];
  const rng = state.rng;

  const candidates = [...actor.agent.skills, GUARD_ACTION].filter(a => canUseAction(actor, a).ok);
  if (candidates.length === 0) return actor.agent.skills[0];

  // Easy: mostly basic/medium random
  if (difficulty === 'easy') {
    const attackSkills = candidates.filter(a => a.kind !== 'guard');
    return attackSkills[Math.floor(rng() * attackSkills.length)] || candidates[0];
  }

  const scored = candidates.map(action => {
    let score = 10;
    const cost = getEffectiveSkillCost(actor, action);
    const estDmg = estimateAttackDamage(actor, target, action);

    if (action.kind === 'attack' || action.kind === 'copy') {
      score = estDmg;

      // Kill confirmation bonus
      if (estDmg >= target.hp * 0.92) score += 120;

      // Status bonus
      if (action.effects?.status && !target.debuff) score += 16;
      if (action.effects?.dispelEnemy && (target.approval || target.modTimers.some(m => m.val > 0))) {
        score += difficulty === 'hard' ? 36 : 18;
      }
      if (action.effects?.drainEnemyTk && target.tk >= 35) score += 16;
      if (action.effects?.selfApproval && !actor.approval) score += 14;
      if (action.effects?.localRecoil && target.agent.type === 'LOCAL') score -= 18;
      if (action.effects?.shieldBreaker && target.approval) score += 25;

      // Economy: basic skill preferred slightly if TK low
      if (cost === 0 && actor.tk < 35) score += 18;
      if (cost >= 50 && target.approval && !action.effects?.ignoreShield && difficulty === 'hard') {
        score -= 28; // Don't waste ultimate into Approval shield on hard!
      }
    } else if (action.kind === 'support') {
      const fx = action.effects || {};
      score = 15;
      if (fx.selfHealPct) {
        const hpRatio = actor.hp / actor.maxHp;
        score += hpRatio < 0.45 ? 58 : hpRatio < 0.65 ? 24 : -15;
      }
      if (fx.cleanse && actor.debuff) score += 26;
      if (fx.selfApproval && !actor.approval) score += (target.tk >= 50 ? 45 : 22);
      if ((fx.selfStat || fx.nextBoost) && actor.hp / actor.maxHp > 0.45 && state.turn <= 4) {
        score += difficulty === 'hard' ? 36 : 24;
      }
      if (fx.dispelEnemy && (target.approval || target.modTimers.some(m => m.val > 0))) {
        score += 38;
      }
      if (fx.delayedHit && target.hp / target.maxHp > 0.35) score += 32;
    } else if (action.kind === 'guard') {
      score = 8;
      if (actor.tk < 30 && actor.hp / actor.maxHp > 0.30) score += 26;
      if (difficulty === 'hard' && target.tk >= 55 && !actor.approval && actor.hp / actor.maxHp < 0.65) {
        score += 42; // Anticipate opponent's ultimate!
      }
    }

    // Small noise so battles stay varied
    const noise = difficulty === 'hard' ? (rng() * 6) : (rng() * 14);
    return { action, score: score + noise };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0].action;
}
