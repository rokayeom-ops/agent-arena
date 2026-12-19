import { getTypeMultiplier } from '../data/types.js';
import {
  PLUGIN_INSTALL_COST,
  GLITCH_TYPE_STATUS,
  getEffectiveSkill
} from '../data/plugins.js';
import {
  GUARD_ACTION,
  canUseAction,
  getEffectiveSkillCost,
  getStat,
  getAliveBench,
  calculateDamagePreview,
  cloneBattleState,
  resolveTurn,
  nextStateRandom,
  getMaxPluginsAllowed,
  ensurePluginDraft,
  canInstallPlugin,
  installSkillPlugin
} from './battleEngine.js';

const STATUS_VALUES = {
  OVERLOAD: 26,
  RATE_LIMIT: 22,
  HALLUCINATION: 20,
  BLOCKED: 18
};

function getEffectiveSkills(fighter) {
  const skills = fighter?.agent?.skills || [];
  const out = new Array(skills.length);
  for (let i = 0; i < skills.length; i++) {
    out[i] = getEffectiveSkill(fighter, i);
  }
  return out;
}

function getBestIncomingThreat(state, defender, attacker) {
  let maxDmg = 0;
  let maxPrioDmg = 0;
  const effSkills = getEffectiveSkills(attacker);
  for (let i = 0; i < effSkills.length; i++) {
    const sk = effSkills[i];
    if (sk.kind !== 'attack' && sk.kind !== 'copy') continue;
    if (!canUseAction(attacker, sk).ok) continue;
    const prev = calculateDamagePreview(state, attacker, defender, sk);
    if (prev.expected > maxDmg) maxDmg = prev.expected;
    if ((sk.priority || 0) >= 1 && prev.expected > maxPrioDmg) maxPrioDmg = prev.expected;
  }
  return { maxDmg, maxPrioDmg };
}

export function chooseAiSwitchTarget(state, side = 'enemy') {
  const opp = state.fighters[side === 'player' ? 'enemy' : 'player'];
  const bench = getAliveBench(state, side);
  if (bench.length === 0) return -1;

  let best = bench[0];
  let bestScore = -999;
  for (const b of bench) {
    const f = b.fighter;
    const offMult = getTypeMultiplier(f.agent.type, opp.agent.type, true);
    const defMult = getTypeMultiplier(opp.agent.type, f.agent.type, true);
    const hpRatio = f.hp / f.maxHp;
    const tkRatio = f.tk / f.maxTk;
    const entryBonus = (!f.enteredOnce && f.agent.passive.id === 'national_seontok') ? 10 : 0;
    const sc = (offMult * 42) - (defMult * 36) + (hpRatio * 26) + (tkRatio * 8) + entryBonus;
    if (sc > bestScore) {
      bestScore = sc;
      best = b;
    }
  }
  return best.idx;
}

function scoreActionFast(state, side, action, difficulty = 'normal', threatCache = null) {
  const actor = state.fighters[side];
  const oppSide = side === 'player' ? 'enemy' : 'player';
  const target = state.fighters[oppSide];

  if (action.kind === 'switch') {
    const incoming = state.teams[side][action.switchIdx];
    if (!incoming || incoming.hp <= 0) return -999;
    const curDefMult = getTypeMultiplier(target.agent.type, actor.agent.type, true);
    const newDefMult = getTypeMultiplier(target.agent.type, incoming.agent.type, true);
    const newOffMult = getTypeMultiplier(incoming.agent.type, target.agent.type, true);
    let sc = (curDefMult - newDefMult) * 55 + (newOffMult - 1.0) * 30;
    if (actor.agent.passive.id === 'gh_actions_async' && (actor.flags.ghTagGiftCount || 0) < 2 && actor.hp / actor.maxHp < 0.65) {
      sc += 28;
    }
    return sc;
  }

  const threat = threatCache || getBestIncomingThreat(state, actor, target);
  const actorInKoRange = threat.maxDmg >= actor.hp * 0.90;
  const actorSpd = getStat(actor, 'spd');
  const targetSpd = getStat(target, 'spd');
  const actorSlower = actorSpd < targetSpd || (actorSpd === targetSpd && (threat.maxPrioDmg >= actor.hp * 0.90));

  const cost = getEffectiveSkillCost(actor, action);
  const fx = action.effects || {};
  const pluginId = action.pluginId || null;

  if (action.kind === 'attack' || action.kind === 'copy') {
    const likelyFirst = (action.priority || 0) >= 1 || (!actorSlower && actorSpd > targetSpd);
    const prev = calculateDamagePreview(state, actor, target, action, {
      actedFirst: likelyFirst,
      isSecondMover: !likelyFirst
    });
    const estDmg = prev.expected;
    let score = estDmg;

    // KO & Priority KO awareness
    const canLikelyKO = estDmg >= target.hp * 0.92;
    if (canLikelyKO) {
      score += 125;
      if ((action.priority || 0) >= 1 && (actorSlower || actorInKoRange || threat.maxPrioDmg >= actor.hp * 0.85)) {
        score += 55;
      } else if (actorSlower && actorInKoRange) {
        score -= 30; // Might die before slower attack lands
      }
      // Prefer cheaper / sure-KO finisher when overkill
      score -= cost * 0.25;
    } else if (actorInKoRange && (action.priority || 0) >= 1) {
      score += 14; // Guaranteed chip before fainting
    }

    if (fx.status && !target.debuff) {
      const baseVal = STATUS_VALUES[fx.status.id] || 16;
      const resistMult = (target.agent.passive.id === 'private_cloud' ? 0.65 : 1.0) * (1 - (target.synergyBonuses?.statusResist || 0));
      const immune = fx.status.id === 'HALLUCINATION' && target.agent.passive.id === 'citation_shield';
      if (!immune) {
        score += baseVal * (fx.status.chance || 0.4) * resistMult * 1.35;
      }
    }
    if (pluginId === 'glitch_payload' && !target.debuff) {
      const glitchStatusId = GLITCH_TYPE_STATUS[action.type || actor.agent.type] || 'RATE_LIMIT';
      const baseVal = STATUS_VALUES[glitchStatusId] || 18;
      const resistMult = (target.agent.passive.id === 'private_cloud' ? 0.65 : 1.0) * (1 - (target.synergyBonuses?.statusResist || 0));
      const immune = glitchStatusId === 'HALLUCINATION' && target.agent.passive.id === 'citation_shield';
      if (!immune) {
        score += baseVal * 0.48 * resistMult * 1.15;
      }
    }
    if (pluginId === 'siphon_webhook') {
      const healVal = Math.min(actor.maxHp - actor.hp, estDmg * 0.20);
      score += healVal * 0.55 + Math.min(8, target.tk) * 0.72;
    }
    if (pluginId === 'guardrail_counter') {
      score += 9; // +20% DEF (2 turns) value
    }
    if (pluginId === 'mirror_sandbox' && (actor.pluginUses?.[action.skillIdx] || 0) < 2) {
      if (actor.debuff) score += 24;
      if (!actor.approval) score += 20;
    }
    if (fx.dispelEnemy && (target.approval || target.modTimers.some(m => m.val > 0) || target.critBuff.turns > 0)) {
      score += difficulty === 'hard' ? 36 : 22;
    }
    if (fx.drainEnemyTk && target.tk >= 30) score += Math.min(fx.drainEnemyTk, target.tk) * 0.8;
    if (fx.selfApproval && !actor.approval) score += 18;
    if (fx.selfHealPct && actor.hp < actor.maxHp) {
      score += Math.min(actor.maxHp - actor.hp, actor.maxHp * (fx.selfHealPct / 100)) * 0.6;
    }
    if (fx.cleanse && actor.debuff) score += 22;
    if (fx.selfStat) score += 10;
    if (fx.enemyStatChance) score += Math.abs(fx.enemyStatChance.val) * (fx.enemyStatChance.chance || 0.5) * 0.65;
    if (fx.delayedHit && (state.sidePendingHits?.[oppSide]?.length || 0) === 0) score += 16;
    if (fx.localRecoil && target.agent.type === 'LOCAL') score -= 14;
    if (fx.recoilPct) {
      const rec = actor.maxHp * (fx.recoilPct / 100);
      if (rec >= actor.hp && !canLikelyKO) score -= 50;
      else score -= rec * 0.35;
    }
    if (fx.shieldBreaker && target.approval) score += 26;
    if (cost === 0 && actor.tk < 35) score += 14 + (pluginId === 'prompt_cache' ? 10 : 0);
    if (cost >= 45 && target.approval && !fx.ignoreShield && !fx.shieldBreaker && !fx.dispelEnemy && (action.hits || 1) === 1) {
      score -= difficulty === 'hard' ? 28 : 16;
    }
    return score;
  }

  if (action.kind === 'support') {
    const alreadyPending = (state.sidePendingHits?.[oppSide]?.length || 0) > 0;
    let score = 10;
    if (actor.nextBoost > 1.0) score -= 32; // Don't waste charged nextBoost on another support
    if (actor.guardCounterReady) score -= 18; // Prefer cashing in +15% guard counter on attack
    if (actorInKoRange && !fx.selfApproval && !fx.selfHealPct && pluginId !== 'mirror_sandbox') score -= 40;
    const totalHealPct = (fx.selfHealPct || 0) + (actorSlower && pluginId === 'guardrail_counter' ? 12 : 0);
    if (totalHealPct > 0) {
      const hpRatio = actor.hp / actor.maxHp;
      score += hpRatio < 0.45 ? 58 : hpRatio < 0.68 ? 22 : -18;
    }
    if (pluginId === 'guardrail_counter') score += 10;
    if (pluginId === 'mirror_sandbox' && (actor.pluginUses?.[action.skillIdx] || 0) < 2) {
      if (actor.debuff) score += 26;
      if (!actor.approval) score += (target.tk >= 45 || actorInKoRange ? 36 : 20);
    }
    if (fx.cleanse && actor.debuff) score += 28;
    if (fx.selfApproval) {
      score += !actor.approval ? (target.tk >= 50 || actorInKoRange ? 44 : 22) : -24;
    }
    if (fx.selfRegen) {
      score += (actor.hp / actor.maxHp < 0.85 && actor.regen.turns === 0) ? 24 : -12;
    }
    if ((fx.selfStat || fx.nextBoost || fx.selfCritBuff) && actor.hp / actor.maxHp > 0.42 && state.turn <= 5) {
      const alreadyBuffed = actor.modTimers.some(m => m.val > 0) || actor.critBuff.turns > 0;
      score += alreadyBuffed ? -10 : (difficulty === 'hard' ? 32 : 22);
    }
    if (fx.dispelEnemy && (target.approval || target.modTimers.some(m => m.val > 0) || target.critBuff.turns > 0)) {
      score += 40;
    }
    if (fx.enemyStat && !fx.dispelEnemy) {
      score += 14;
    }
    if (fx.delayedHit) {
      score += (!alreadyPending && target.hp / target.maxHp > 0.35) ? 30 : -32;
    }
    return score;
  }

  if (action.kind === 'guard') {
    let score = 6;
    if (actor.tk < 25 && actor.hp / actor.maxHp > 0.28) score += 20;
    if (target.tk >= 50 && !actor.approval && actor.hp / actor.maxHp < 0.65) {
      score += difficulty === 'hard' ? 32 : 22;
    }
    if (actorInKoRange && threat.maxDmg * 0.60 < actor.hp && !actor.approval) {
      score += 34;
    }
    if (actor.nextBoost > 1.0) score -= 22;
    if (actor.guardCounterReady) score -= 18;
    return score;
  }

  return 0;
}

function evaluateFighterValue(f) {
  if (f.hp <= 0) return 0;
  let v = (f.hp / f.maxHp) * 200;
  v += Math.min(f.tk, f.maxTk) * 0.30;
  if (f.approval) v += 16;
  if (f.guardCounterReady) v += 4.5;
  if (f.nextBoost > 1.0) v += (f.nextBoost - 1.0) * 42;
  if (f.nextFree) v += 14;
  if (f.critBuff.turns > 0) v += f.critBuff.val * Math.min(2, f.critBuff.turns) * 18;
  if (f.regen.turns > 0) v += f.regen.pct * Math.min(2, f.regen.turns) * 0.90;
  if (f.devinAtkBonus > 0) v += f.devinAtkBonus * 0.35;

  // Aggregate stat modifiers with realistic saturation cap so AI doesn't loop-stack buffs
  let atkPct = 0, defPct = 0, spdPct = 0;
  for (let i = 0; i < f.modTimers.length; i++) {
    const m = f.modTimers[i];
    const durFactor = Math.min(1.6, 0.7 + m.turns * 0.45);
    if (m.stat === 'atk') atkPct += m.val * durFactor;
    else if (m.stat === 'def') defPct += m.val * durFactor;
    else if (m.stat === 'spd') spdPct += m.val * durFactor;
  }
  atkPct = Math.max(-60, Math.min(55, atkPct));
  defPct = Math.max(-60, Math.min(55, defPct));
  spdPct = Math.max(-60, Math.min(55, spdPct));
  v += atkPct * 0.22 + defPct * 0.18 + spdPct * 0.14;

  if (f.debuff) {
    if (f.debuff.id === 'OVERLOAD') v -= 18 * Math.min(2, f.debuff.turns);
    else if (f.debuff.id === 'RATE_LIMIT') v -= 14 * Math.min(2, f.debuff.turns);
    else if (f.debuff.id === 'HALLUCINATION') v -= 13 * Math.min(2, f.debuff.turns);
    else if (f.debuff.id === 'BLOCKED') v -= (f.tk >= 30 ? 15 : 4);
  }
  return v;
}

function pendingHitsValue(hits) {
  if (!hits || hits.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < hits.length; i++) {
    total += (hits[i].power || 20) * 0.24;
  }
  return total;
}

function evaluateBattleState(state, side) {
  const oppSide = side === 'player' ? 'enemy' : 'player';
  if (state.winner === side) return 1500;
  if (state.winner === oppSide) return -1500;

  const myActive = state.fighters[side];
  const oppActive = state.fighters[oppSide];

  let score = 0;
  if (state.isTeam3v3) {
    const myTeam = state.teams[side];
    const oppTeam = state.teams[oppSide];
    let myAlive = 0;
    let oppAlive = 0;
    for (let i = 0; i < myTeam.length; i++) {
      if (myTeam[i].hp > 0) {
        myAlive++;
        score += evaluateFighterValue(myTeam[i]) * (i === state.activeIdx[side] ? 1.05 : 0.85);
      }
    }
    for (let i = 0; i < oppTeam.length; i++) {
      if (oppTeam[i].hp > 0) {
        oppAlive++;
        score -= evaluateFighterValue(oppTeam[i]) * (i === state.activeIdx[oppSide] ? 1.05 : 0.85);
      }
    }
    score += (myAlive - oppAlive) * 110;
    const myOff = getTypeMultiplier(myActive.agent.type, oppActive.agent.type, true);
    const oppOff = getTypeMultiplier(oppActive.agent.type, myActive.agent.type, true);
    score += (myOff - oppOff) * 16;
  } else {
    score += evaluateFighterValue(myActive) - evaluateFighterValue(oppActive);
  }

  // Pending delayed hits weighted by actual skill power
  score += pendingHitsValue(state.sidePendingHits?.[oppSide]) - pendingHitsValue(state.sidePendingHits?.[side]);

  // v4.0 CP economy advantage (modest value only while plugins remain installable & below threshold)
  const maxPlugins = getMaxPluginsAllowed(state);
  const myCpVal = (state.pluginsInstalledCount?.[side] || 0) < maxPlugins ? Math.min(2, state.cp?.[side] || 0) : 0;
  const oppCpVal = (state.pluginsInstalledCount?.[oppSide] || 0) < maxPlugins ? Math.min(2, state.cp?.[oppSide] || 0) : 0;
  score += (myCpVal - oppCpVal) * 3.0;

  // Endgame tempo incentive to prevent stalling
  if (state.turn >= 8) {
    score += (1 - oppActive.hp / oppActive.maxHp) * 18;
  }

  return score;
}

function computeFractionalProbBonus(state, actor, target, action) {
  if (action.kind !== 'attack' && action.kind !== 'copy') return 0;
  const fx = action.effects || {};
  let bonus = 0;

  // Expected crit value beyond deterministic non-crit rollout
  const prev = calculateDamagePreview(state, actor, target, action);
  if (prev.critChance > 0 && prev.critChance < 0.5) {
    bonus += (prev.expected - prev.avg) * 0.45;
  }

  // Sub-50% status procs wouldn't trigger under neutral 0.50 rollout; add smooth EV
  if (fx.status && !target.debuff && fx.status.chance < 0.5) {
    const immune = fx.status.id === 'HALLUCINATION' && target.agent.passive.id === 'citation_shield';
    if (!immune) {
      const resistMult = (target.agent.passive.id === 'private_cloud' ? 0.65 : 1.0) * (1 - (target.synergyBonuses?.statusResist || 0));
      const p = fx.status.chance * resistMult;
      const val = STATUS_VALUES[fx.status.id] || 16;
      bonus += p * val * 0.85;
    }
  }
  if (action.pluginId === 'glitch_payload' && !target.debuff) {
    const glitchStatusId = GLITCH_TYPE_STATUS[action.type || actor.agent.type] || 'RATE_LIMIT';
    const immune = glitchStatusId === 'HALLUCINATION' && target.agent.passive.id === 'citation_shield';
    if (!immune) {
      const resistMult = (target.agent.passive.id === 'private_cloud' ? 0.65 : 1.0) * (1 - (target.synergyBonuses?.statusResist || 0));
      const val = STATUS_VALUES[glitchStatusId] || 18;
      bonus += 0.48 * resistMult * val * 0.72;
    }
  }
  if (fx.enemyStatChance && fx.enemyStatChance.chance < 0.5) {
    bonus += fx.enemyStatChance.chance * Math.abs(fx.enemyStatChance.val) * 0.55;
  }

  return bonus;
}

function buildCandidates(state, side, includeTacticalSwitch = false) {
  const actor = state.fighters[side];
  const oppSide = side === 'player' ? 'enemy' : 'player';
  const target = state.fighters[oppSide];
  const list = [...getEffectiveSkills(actor), GUARD_ACTION].filter(a => canUseAction(actor, a).ok);

  if (includeTacticalSwitch && state.isTeam3v3 && actor.hp / actor.maxHp > 0.14) {
    const bench = getAliveBench(state, side);
    if (bench.length > 0) {
      const bestIdx = chooseAiSwitchTarget(state, side);
      if (bestIdx >= 0) {
        const cand = state.teams[side][bestIdx];
        const curIncoming = getTypeMultiplier(target.agent.type, actor.agent.type, true);
        const candIncoming = getTypeMultiplier(target.agent.type, cand.agent.type, true);
        const ghTagUseful = actor.agent.passive.id === 'gh_actions_async' && (actor.flags.ghTagGiftCount || 0) < 2 && actor.hp / actor.maxHp < 0.65;
        const blockedHighTk = actor.debuff?.id === 'BLOCKED' && actor.tk >= 50;
        if ((curIncoming > 1.15 && candIncoming <= 1.0) || ghTagUseful || blockedHighTk) {
          list.push({
            id: '__switch__',
            name: '에이전트 교체',
            kind: 'switch',
            switchIdx: bestIdx,
            priority: 3,
            cost: 0
          });
        }
      }
    }
  }
  return list;
}

function chooseHardExpectimaxAction(state, side) {
  const oppSide = side === 'player' ? 'enemy' : 'player';
  const actor = state.fighters[side];
  const target = state.fighters[oppSide];

  let myCandidates = buildCandidates(state, side, true);
  if (myCandidates.length === 0) return actor.agent.skills[0];
  if (myCandidates.length === 1) return myCandidates[0];

  const myThreat = getBestIncomingThreat(state, actor, target);
  if (myCandidates.length > 5) {
    myCandidates = myCandidates
      .map(a => ({ a, s: scoreActionFast(state, side, a, 'hard', myThreat) }))
      .sort((x, y) => y.s - x.s)
      .slice(0, 5)
      .map(x => x.a);
  }

  // Opponent top 3 likely responses
  const oppThreat = getBestIncomingThreat(state, target, actor);
  const oppAll = buildCandidates(state, oppSide, true);
  const oppScored = oppAll
    .map(a => ({ action: a, score: scoreActionFast(state, oppSide, a, 'hard', oppThreat) }))
    .sort((x, y) => y.score - x.score)
    .slice(0, 3);

  const rawWeights = oppScored.length === 3 ? [0.55, 0.30, 0.15]
    : oppScored.length === 2 ? [0.65, 0.35]
    : [1.0];

  // Conservative symmetric rollout RNG: variance ~1.00, assumes opponent wins exact speed ties
  const rolloutVal = side === 'player' ? 0.505 : 0.495;
  const rolloutRng = () => rolloutVal;
  const turnOpts = state.isTeam3v3 ? { autoSwitch: chooseAiSwitchTarget } : {};

  let bestAction = myCandidates[0];
  let bestCombined = -Infinity;

  for (let i = 0; i < myCandidates.length; i++) {
    const myAct = myCandidates[i];
    let expectedVal = 0;
    let worstVal = Infinity;

    for (let j = 0; j < oppScored.length; j++) {
      const oppAct = oppScored[j].action;
      const sim = cloneBattleState(state, { rng: rolloutRng });
      if (side === 'player') {
        resolveTurn(sim, myAct, oppAct, turnOpts);
      } else {
        resolveTurn(sim, oppAct, myAct, turnOpts);
      }
      const val = evaluateBattleState(sim, side);
      expectedVal += val * rawWeights[j];
      if (val < worstVal) worstVal = val;
    }

    // 70% Expectimax + 30% Minimax blend + smooth probabilistic EV + slight switch/turtle friction
    const probBonus = computeFractionalProbBonus(state, actor, target, myAct);
    const switchFriction = myAct.kind === 'switch' ? -7 : 0;
    const guardFriction = (myAct.kind === 'guard' && actor.hp / actor.maxHp > 0.65 && actor.tk >= 30) ? -5 : 0;
    const tinyNoise = nextStateRandom(state) * 1.5;
    const combined = (0.70 * expectedVal) + (0.30 * worstVal) + probBonus + switchFriction + guardFriction + tinyNoise;

    if (combined > bestCombined) {
      bestCombined = combined;
      bestAction = myAct;
    }
  }

  return bestAction;
}

export function chooseAiAction(state, side = 'enemy', difficulty = 'normal') {
  const actor = state.fighters[side];
  const oppSide = side === 'player' ? 'enemy' : 'player';
  const target = state.fighters[oppSide];

  if (!actor || state.winner) return actor?.agent?.skills?.[0] || GUARD_ACTION;

  // Hard difficulty: 2-ply Expectimax / 1-Turn Engine Rollout
  if (difficulty === 'hard') {
    return chooseHardExpectimaxAction(state, side);
  }

  // Normal difficulty: tactical 3vs3 switch check
  if (state.isTeam3v3 && difficulty !== 'easy') {
    const incomingMult = getTypeMultiplier(target.agent.type, actor.agent.type, true);
    const bench = getAliveBench(state, side);
    if (incomingMult > 1.2 && bench.length > 0 && actor.hp / actor.maxHp > 0.15) {
      const bestIdx = chooseAiSwitchTarget(state, side);
      if (bestIdx >= 0) {
        const candidate = state.teams[side][bestIdx];
        const candIncoming = getTypeMultiplier(target.agent.type, candidate.agent.type, true);
        if (candIncoming <= 1.0 && nextStateRandom(state) < 0.42) {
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

  const candidates = [...getEffectiveSkills(actor), GUARD_ACTION].filter(a => canUseAction(actor, a).ok);
  if (candidates.length === 0) return getEffectiveSkill(actor, 0) || actor.agent.skills[0];

  if (difficulty === 'easy') {
    const attackSkills = candidates.filter(a => a.kind !== 'guard');
    return attackSkills[Math.floor(nextStateRandom(state) * attackSkills.length)] || candidates[0];
  }

  // Normal difficulty: shared calculateDamagePreview + priority KO awareness + moderate noise
  const threat = getBestIncomingThreat(state, actor, target);
  const scored = candidates.map(action => {
    const baseScore = scoreActionFast(state, side, action, 'normal', threat);
    const noise = nextStateRandom(state) * 12;
    return { action, score: baseScore + noise };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0].action;
}

// ==================== v4.0 AI MCP PLUGIN SELECTION ====================
function scorePluginPairHeuristic(state, side, skillIdx, pluginId) {
  const actor = state.fighters[side];
  const oppSide = side === 'player' ? 'enemy' : 'player';
  const target = state.fighters[oppSide];
  const baseSkill = actor.agent.skills[skillIdx];
  if (!baseSkill) return -999;

  const actorSpd = getStat(actor, 'spd');
  const targetSpd = getStat(target, 'spd');
  const actorSlower = actorSpd < targetSpd;
  const hpRatio = actor.hp / actor.maxHp;
  const oppHpRatio = target.hp / target.maxHp;
  const baseCost = baseSkill.cost || 0;
  const basePower = baseSkill.power || 0;
  const typeMult = baseSkill.type ? getTypeMultiplier(baseSkill.type, target.agent.type, state.isTeam3v3) : 1.0;

  let score = 15;
  switch (pluginId) {
    case 'turbo_priority': {
      score += 18 + basePower * 0.34;
      if (actorSlower) score += 26;
      if ((baseSkill.priority || 0) >= 1) score += 12;
      if (oppHpRatio < 0.55 || hpRatio < 0.55) score += 12;
      if (baseCost >= 20 && baseCost <= 30) score += 14;
      score *= Math.max(0.85, typeMult);
      break;
    }
    case 'parallel_thread': {
      score += basePower * 0.34;
      if (target.approval || target.agent.skills.some(s => s.effects?.selfApproval)) score += 16;
      if (actor.agent.passive.id === 'wide_research') score += 18;
      if (baseCost >= 25 && baseCost <= 35) score += 8;
      score *= Math.max(0.85, typeMult);
      break;
    }
    case 'prompt_cache': {
      if (baseCost >= 50) score += 44 + (actor.tk < 55 ? 12 : 4);
      else if (baseCost >= 30) score += 36;
      else if (baseCost >= 20) score += 26;
      else if (baseCost === 0) score += 38 + (actor.tk < 45 ? 14 : 4);
      break;
    }
    case 'guardrail_counter': {
      if (baseSkill.kind === 'attack' || baseSkill.kind === 'copy') {
        score += actorSlower ? (basePower * 0.34 + 30) : (basePower * 0.22 + 12);
      } else {
        score += (actorSlower ? 26 : 12) + (hpRatio < 0.65 ? 10 : 0);
      }
      break;
    }
    case 'glitch_payload': {
      score += basePower * 0.30;
      if (!baseSkill.effects?.status) score += 22;
      if (target.debuff || actor.agent.skills.some(s => s.effects?.bonusIfDebuffed)) score += 16;
      if (baseCost <= 35) score += 12;
      score *= Math.max(0.85, typeMult);
      break;
    }
    case 'siphon_webhook': {
      score += basePower * 0.28 + (1 - hpRatio) * 26;
      if (target.tk >= 25) score += 10;
      if (baseCost >= 25) score += 4;
      score *= Math.max(0.85, typeMult);
      break;
    }
    case 'overclock_burst': {
      score += basePower * 0.36;
      if (hpRatio > 0.55) score += 14;
      else if (hpRatio < 0.30) score -= 24;
      if (baseCost >= 25 && baseCost <= 35 && actor.tk >= baseCost + 10) score += 14;
      else if (baseCost >= 50) score -= 10;
      if (target.modTimers.some(m => m.stat === 'def' && m.val > 0)) score += 14;
      score *= Math.max(0.85, typeMult);
      break;
    }
    case 'mirror_sandbox': {
      if (baseCost === 0) score += 30;
      else score += 20;
      if (actor.debuff) score += 22;
      if (!actor.approval) score += 14;
      if (target.agent.skills.some(s => s.effects?.status)) score += 8;
      break;
    }
    default:
      break;
  }

  return score;
}

export function chooseAiPluginInstall(state, side = 'enemy', difficulty = 'normal') {
  if (!state || state.winner || !state.fighters?.[side]) return null;
  if ((state.cp?.[side] || 0) < PLUGIN_INSTALL_COST) return null;
  if ((state.pluginsInstalledCount?.[side] || 0) >= getMaxPluginsAllowed(state)) return null;

  const draft = ensurePluginDraft(state, side);
  if (!draft || draft.length === 0) return null;

  const fighter = state.fighters[side];
  const validPairs = [];
  for (let d = 0; d < draft.length; d++) {
    const pluginId = draft[d];
    for (let s = 0; s < fighter.agent.skills.length; s++) {
      if (canInstallPlugin(state, side, s, pluginId).ok) {
        validPairs.push({ skillIdx: s, pluginId });
      }
    }
  }
  if (validPairs.length === 0) return null;

  if (difficulty === 'easy') {
    if (nextStateRandom(state) < 0.50) return null;
    return validPairs[Math.floor(nextStateRandom(state) * validPairs.length)];
  }

  if (difficulty !== 'hard') {
    let best = validPairs[0];
    let bestScore = -Infinity;
    for (let i = 0; i < validPairs.length; i++) {
      const pair = validPairs[i];
      const sc = scorePluginPairHeuristic(state, side, pair.skillIdx, pair.pluginId) + nextStateRandom(state) * 4;
      if (sc > bestScore) {
        bestScore = sc;
        best = pair;
      }
    }
    return best;
  }

  // Hard difficulty: Fast Expectimax rollout across top valid (plugin, skill) candidates
  const oppSide = side === 'player' ? 'enemy' : 'player';
  const oppThreat = getBestIncomingThreat(state, state.fighters[oppSide], fighter);
  const oppCandidates = buildCandidates(state, oppSide, false);
  let oppBestAct = oppCandidates[0] || state.fighters[oppSide].agent.skills[0];
  let oppBestScore = -Infinity;
  for (let i = 0; i < oppCandidates.length; i++) {
    const sc = scoreActionFast(state, oppSide, oppCandidates[i], 'hard', oppThreat);
    if (sc > oppBestScore) {
      oppBestScore = sc;
      oppBestAct = oppCandidates[i];
    }
  }

  // Prune to at most 9 highest-heuristic pairs to guarantee < 0.5ms latency
  let evalPairs = validPairs.map(pair => ({
    ...pair,
    heur: scorePluginPairHeuristic(state, side, pair.skillIdx, pair.pluginId)
  }));
  if (evalPairs.length > 9) {
    evalPairs.sort((a, b) => b.heur - a.heur);
    evalPairs = evalPairs.slice(0, 9);
  }

  const rolloutVal = side === 'player' ? 0.505 : 0.495;
  const rolloutRng = () => rolloutVal;
  const turnOpts = state.isTeam3v3 ? { autoSwitch: chooseAiSwitchTarget } : {};

  let bestPair = evalPairs[0];
  let bestCombined = -Infinity;

  for (let i = 0; i < evalPairs.length; i++) {
    const cand = evalPairs[i];
    const sim = cloneBattleState(state, { rng: rolloutRng });
    const res = installSkillPlugin(sim, side, cand.skillIdx, cand.pluginId);
    if (!res.ok) continue;

    // Pick best immediate action under the installed plugin
    const mySimThreat = getBestIncomingThreat(sim, sim.fighters[side], sim.fighters[oppSide]);
    const mySimCands = buildCandidates(sim, side, false);
    let myBestAct = mySimCands[0] || getEffectiveSkill(sim.fighters[side], 0);
    let myBestActScore = -Infinity;
    for (let j = 0; j < mySimCands.length; j++) {
      const sc = scoreActionFast(sim, side, mySimCands[j], 'hard', mySimThreat);
      if (sc > myBestActScore) {
        myBestActScore = sc;
        myBestAct = mySimCands[j];
      }
    }

    // Evaluate smooth probabilistic EV on the post-install fighter before resolving the rollout turn
    const probBonus = computeFractionalProbBonus(sim, sim.fighters[side], sim.fighters[oppSide], myBestAct);

    if (side === 'player') {
      resolveTurn(sim, myBestAct, oppBestAct, turnOpts);
    } else {
      resolveTurn(sim, oppBestAct, myBestAct, turnOpts);
    }

    // Blend 1-turn Expectimax outcome + smooth prob EV + long-term plugin synergy heuristic
    const rolloutScore = evaluateBattleState(sim, side);
    const combined = rolloutScore + probBonus + (cand.heur * 0.55) + nextStateRandom(state) * 1.0;
    if (combined > bestCombined) {
      bestCombined = combined;
      bestPair = cand;
    }
  }

  return { skillIdx: bestPair.skillIdx, pluginId: bestPair.pluginId };
}
