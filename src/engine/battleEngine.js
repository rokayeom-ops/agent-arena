import { getTypeMultiplier, TYPES, STATUSES } from '../data/types.js';
import { AGENT_MAP } from '../data/agents.js';

export const GUARD_ACTION = {
  id: '__guard__',
  name: '방어 & 집중 충전',
  type: null,
  kind: 'guard',
  cost: 0,
  priority: 2,
  vfx: 'SHIELD_DOME',
  intensity: 'medium',
  desc: '이번 턴 받는 피해 -40%, 즉시 +25 TK 충전 (연속 사용 불가)'
};

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function createFighter(agentId, side) {
  const tpl = AGENT_MAP[agentId];
  if (!tpl) throw new Error(`Unknown agent: ${agentId}`);
  return {
    side,
    id: tpl.id,
    agent: tpl,
    hp: Math.round(tpl.stats.hp * 1.8),
    maxHp: Math.round(tpl.stats.hp * 1.8),
    tk: Math.round(tpl.stats.tk * 0.55),
    maxTk: tpl.stats.tk,
    baseAtk: tpl.stats.atk,
    baseDef: tpl.stats.def,
    baseSpd: tpl.stats.spd,
    mods: { atk: 0, def: 0, spd: 0 },
    modTimers: [], // { stat, val, turns }
    debuff: null, // { id, turns }
    approval: false,
    guarding: false,
    usedGuardLastTurn: false,
    nextBoost: 1.0,
    nextFree: false,
    critBuff: { val: 0, turns: 0 },
    regen: { pct: 0, turns: 0 },
    pendingHits: [], // { delay, power, type, name, sourceSide }
    lastAttackSkill: null,
    lastHitType: null,
    attackCount: 0,
    devinAtkBonus: 0,
    flags: {
      museVmUsed: false,
      pickleResetUsed: false,
      ghAsyncUsed: false
    },
    telemetry: {
      totalDamageDealt: 0,
      maxSingleHit: 0,
      crits: 0,
      tkSpent: 0,
      skillsUsed: 0
    }
  };
}

export function createBattleState(playerAgentId, enemyAgentId, rng = Math.random) {
  const state = {
    turn: 1,
    winner: null,
    rng,
    fighters: {
      player: createFighter(playerAgentId, 'player'),
      enemy: createFighter(enemyAgentId, 'enemy')
    }
  };
  return state;
}

export function getEffectiveSkillCost(fighter, skill) {
  if (!skill || skill.kind === 'guard') return 0;
  if (fighter.nextFree && skill.kind === 'attack') return 0;
  let cost = skill.cost || 0;
  if (cost > 0) {
    if (fighter.agent.passive.id === 'native_api') cost = Math.max(0, cost - 5);
    if (fighter.agent.passive.id === 'moa_fusion') cost += 5;
  }
  return cost;
}

export function canUseAction(fighter, action) {
  if (!action) return { ok: false, reason: '선택 불가' };
  if (action.kind === 'guard') {
    if (fighter.usedGuardLastTurn) return { ok: false, reason: '연속 방어 불가' };
    return { ok: true };
  }
  const cost = getEffectiveSkillCost(fighter, action);
  if (fighter.debuff?.id === 'BLOCKED' && cost >= 30) {
    return { ok: false, reason: '🔒 접근 차단 (30 TK↑ 봉인)' };
  }
  if (fighter.tk < cost) {
    return { ok: false, reason: `토큰 부족 (${cost} TK 필요)` };
  }
  return { ok: true };
}

export function getStat(fighter, stat) {
  const base = stat === 'atk' ? fighter.baseAtk : stat === 'def' ? fighter.baseDef : fighter.baseSpd;
  let pct = 0;
  for (const m of fighter.modTimers) {
    if (m.stat === stat) pct += m.val;
  }
  if (stat === 'atk') {
    pct += fighter.devinAtkBonus;
  }
  if (stat === 'spd' && fighter.debuff?.id === 'RATE_LIMIT') {
    pct -= 35;
  }
  pct = clamp(pct, -50, 60);
  return Math.max(10, Math.round(base * (1 + pct / 100)));
}

export function applyOpeningPassives(state) {
  const events = [];
  for (const side of ['player', 'enemy']) {
    const f = state.fighters[side];
    const opp = state.fighters[side === 'player' ? 'enemy' : 'player'];
    if (f.agent.passive.id === 'national_seontok') {
      const dmg = Math.max(4, Math.round(opp.hp * 0.08));
      opp.hp = Math.max(1, opp.hp - dmg);
      f.telemetry.totalDamageDealt += dmg;
      events.push({
        type: 'PASSIVE_TRIGGER',
        side,
        target: opp.side,
        name: f.agent.passive.name,
        message: `${f.agent.name}의 [${f.agent.passive.name}] 발동! ${opp.agent.name}에게 선제 알림 피해 -${dmg}!`,
        damage: dmg,
        vfx: 'SHOCKWAVE',
        vfxType: f.agent.type
      });
    }
  }
  return events;
}

function addMod(fighter, stat, val, turns) {
  fighter.modTimers.push({ stat, val, turns });
}

function tryApplyDebuff(state, target, debuffId, chance, events) {
  if (!debuffId) return;
  if (debuffId === 'HALLUCINATION' && target.agent.passive.id === 'citation_shield') {
    events.push({ type: 'INFO', side: target.side, message: `${target.agent.name}의 [출처 검증]으로 환각을 무효화했다!` });
    return;
  }
  let effChance = chance;
  if (target.agent.passive.id === 'private_cloud') effChance *= 0.65;
  if (state.rng() > effChance) return;

  if (target.agent.passive.id === 'muse_vm' && !target.flags.museVmUsed) {
    target.flags.museVmUsed = true;
    events.push({
      type: 'PASSIVE_TRIGGER',
      side: target.side,
      name: target.agent.passive.name,
      message: `${target.agent.name}의 [Muse Secure VM]이 ${STATUSES[debuffId].name}을 차단했다!`
    });
    return;
  }

  let dur = STATUSES[debuffId].duration;
  if (target.agent.passive.id === 'private_cloud') dur = Math.max(1, dur - 1);
  target.debuff = { id: debuffId, turns: dur };
  events.push({
    type: 'STATUS_APPLIED',
    side: target.side,
    statusId: debuffId,
    turns: dur,
    message: `${target.agent.name}이(가) ${STATUSES[debuffId].icon} ${STATUSES[debuffId].name} 상태가 되었다!`
  });
}

function checkThresholdPassives(fighter, events) {
  if (fighter.hp <= 0) return;
  if (fighter.agent.passive.id === 'dawn_reset' && !fighter.flags.pickleResetUsed && fighter.hp / fighter.maxHp <= 0.40) {
    fighter.flags.pickleResetUsed = true;
    const gained = fighter.maxTk - fighter.tk;
    fighter.tk = fighter.maxTk;
    events.push({
      type: 'PASSIVE_TRIGGER',
      side: fighter.side,
      name: fighter.agent.passive.name,
      tkDelta: gained,
      message: `⏰ ${fighter.agent.name}의 [새벽 4시 초기화] 발동! 토큰 100% 완전 충전!`
    });
  }
  if (fighter.agent.passive.id === 'gh_actions_async' && !fighter.flags.ghAsyncUsed && fighter.hp / fighter.maxHp <= 0.50) {
    fighter.flags.ghAsyncUsed = true;
    const gained = Math.min(25, fighter.maxTk - fighter.tk);
    fighter.tk = Math.min(fighter.maxTk, fighter.tk + 25);
    fighter.approval = true;
    events.push({
      type: 'PASSIVE_TRIGGER',
      side: fighter.side,
      name: fighter.agent.passive.name,
      tkDelta: gained,
      message: `⚙️ ${fighter.agent.name}의 [GitHub Actions 비동기] 발동! +25 TK & 🛡️ 승인 대기 획득!`
    });
  }
}

export function resolveAlternatingOrder(state) {
  const p = state.fighters.player;
  const e = state.fighters.enemy;
  const pFirstBonus = state.turn === 1 && p.agent.passive.id === 'morning_brief' ? 1 : 0;
  const eFirstBonus = state.turn === 1 && e.agent.passive.id === 'morning_brief' ? 1 : 0;
  if (pFirstBonus !== eFirstBonus) return pFirstBonus > eFirstBonus ? ['player', 'enemy'] : ['enemy', 'player'];
  const pSpd = getStat(p, 'spd');
  const eSpd = getStat(e, 'spd');
  if (pSpd !== eSpd) return pSpd > eSpd ? ['player', 'enemy'] : ['enemy', 'player'];
  return state.rng() < 0.5 ? ['player', 'enemy'] : ['enemy', 'player'];
}

export function resolveActionOrder(state, playerAction, enemyAction) {
  const p = state.fighters.player;
  const e = state.fighters.enemy;

  const pPrio = (playerAction.priority || 0) + (state.turn === 1 && p.agent.passive.id === 'morning_brief' ? 10 : 0);
  const ePrio = (enemyAction.priority || 0) + (state.turn === 1 && e.agent.passive.id === 'morning_brief' ? 10 : 0);

  if (pPrio !== ePrio) return pPrio > ePrio ? ['player', 'enemy'] : ['enemy', 'player'];

  const pSpd = getStat(p, 'spd');
  const eSpd = getStat(e, 'spd');
  if (pSpd !== eSpd) return pSpd > eSpd ? ['player', 'enemy'] : ['enemy', 'player'];
  return state.rng() < 0.5 ? ['player', 'enemy'] : ['enemy', 'player'];
}

export function executeSingleAction(state, side, rawAction, actedFirst = false) {
  const events = [];
  const actor = state.fighters[side];
  const oppSide = side === 'player' ? 'enemy' : 'player';
  const target = state.fighters[oppSide];

  if (actor.hp <= 0 || state.winner) return events;

  // Rate limit stall check
  if (actor.debuff?.id === 'RATE_LIMIT' && state.rng() < 0.25) {
    actor.guarding = false;
    actor.usedGuardLastTurn = false;
    events.push({
      type: 'STALLED',
      side,
      message: `⚡ ${actor.agent.name}은(는) 레이트 리밋으로 응답이 지연되었다!`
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
      message: `🛡️ ${actor.agent.name}이(가) 방어 태세를 갖추며 +25 TK를 집중 충전했다!`
    });
    return events;
  }

  actor.guarding = false;
  actor.usedGuardLastTurn = false;

  // Determine actual skill (handle copy skill like Grok's Show-it-how)
  let action = rawAction;
  const cost = getEffectiveSkillCost(actor, rawAction);
  if (actor.tk < cost) {
    // Fallback to basic skill if somehow invoked without TK
    action = actor.agent.skills[0];
  } else {
    actor.tk -= cost;
    actor.telemetry.tkSpent += cost;
    if (actor.nextFree && rawAction.kind === 'attack') {
      actor.nextFree = false;
    }
  }
  actor.telemetry.skillsUsed += 1;

  let copiedNote = '';
  if (action.kind === 'copy') {
    if (target.lastAttackSkill) {
      action = {
        ...target.lastAttackSkill,
        id: 'copied_' + target.lastAttackSkill.id,
        name: `[복제] ${target.lastAttackSkill.name}`,
        cost: 0
      };
      copiedNote = ` (상대의 ${target.lastAttackSkill.name} 복제!)`;
    } else {
      action = { ...action, kind: 'attack', power: 65 };
    }
  }

  events.push({
    type: 'CAST',
    side,
    target: oppSide,
    skill: action,
    cost,
    message: `${actor.agent.name}의 【${action.name}】!${copiedNote}`
  });

  const fx = action.effects || {};

  // Support skill
  if (action.kind === 'support') {
    if (fx.selfStat) addMod(actor, Object.keys(fx.selfStat).find(k => k !== 'turns'), fx.selfStat[Object.keys(fx.selfStat).find(k => k !== 'turns')], fx.selfStat.turns);
    if (fx.selfStat2) addMod(actor, Object.keys(fx.selfStat2).find(k => k !== 'turns'), fx.selfStat2[Object.keys(fx.selfStat2).find(k => k !== 'turns')], fx.selfStat2.turns);
    if (fx.enemyStat) {
      const k = Object.keys(fx.enemyStat).find(x => x !== 'turns');
      addMod(target, k, fx.enemyStat[k], fx.enemyStat.turns);
    }
    if (fx.selfApproval) actor.approval = true;
    if (fx.selfRegen) actor.regen = { ...fx.selfRegen };
    if (fx.selfHealPct) {
      const heal = Math.round(actor.maxHp * (fx.selfHealPct / 100));
      const actual = Math.min(heal, actor.maxHp - actor.hp);
      actor.hp += actual;
      events.push({ type: 'HEAL', side, amount: actual, message: `${actor.agent.name}의 HP가 +${actual} 회복되었다!` });
    }
    if (fx.cleanse && actor.debuff) {
      events.push({ type: 'INFO', side, message: `${actor.agent.name}의 ${STATUSES[actor.debuff.id].name} 상태가 해제되었다!` });
      actor.debuff = null;
    }
    if (fx.selfTk) {
      const g = Math.min(fx.selfTk, actor.maxTk - actor.tk);
      actor.tk += g;
      events.push({ type: 'TK_GAIN', side, amount: g, message: `${actor.agent.name} 토큰 +${g} TK!` });
    }
    if (fx.nextBoost) actor.nextBoost = Math.max(actor.nextBoost, fx.nextBoost);
    if (fx.nextFree) actor.nextFree = true;
    if (fx.selfCritBuff) actor.critBuff = { ...fx.selfCritBuff };
    if (fx.dispelEnemy) {
      target.modTimers = target.modTimers.filter(m => m.val < 0);
      target.approval = false;
      events.push({ type: 'INFO', side: oppSide, message: `${target.agent.name}의 모든 버프와 방어막이 해제되었다!` });
    }
    if (fx.delayedHit) {
      target.pendingHits.push({ ...fx.delayedHit, sourceSide: side });
      events.push({ type: 'INFO', side, message: `${fx.delayedHit.delay}턴 후 [${fx.delayedHit.name}]이(가) 예약되었다!` });
    }
    events.push({
      type: 'SUPPORT_RESOLVE',
      side,
      target: oppSide,
      vfx: action.vfx || 'BUFF_AURA',
      vfxType: action.type || actor.agent.type
    });
    return events;
  }

  // Attack skill
  actor.lastAttackSkill = action;
  actor.attackCount += 1;

  // Accuracy / Evasion check
  const sureHit = actor.agent.passive.id === 'native_api';
  let hitChance = 1.0;
  if (!sureHit) {
    if (actor.debuff?.id === 'HALLUCINATION') hitChance -= 0.25;
    if (target.agent.passive.id === 'cursor_worktree' && state.turn <= 2) hitChance -= 0.22;
  }
  if (!sureHit && state.rng() > hitChance) {
    if (actor.debuff?.id === 'HALLUCINATION') {
      const selfDmg = 10;
      actor.hp = Math.max(0, actor.hp - selfDmg);
      events.push({
        type: 'MISS_SELF_HIT',
        side,
        damage: selfDmg,
        message: `🌀 ${actor.agent.name}이(가) 환각으로 빗나가며 스스로 -${selfDmg} 피해를 입었다!`
      });
      if (actor.hp <= 0) {
        state.winner = oppSide;
        events.push({ type: 'KO', side, winner: oppSide, message: `💥 ${actor.agent.name} 서비스 다운!` });
      }
    } else {
      events.push({
        type: 'MISS',
        side: oppSide,
        message: `💨 ${target.agent.name}이(가) 공격을 회피했다!`
      });
    }
    actor.nextBoost = 1.0;
    return events;
  }

  // Dispel before damage if factcheck
  if (fx.dispelEnemy) {
    target.modTimers = target.modTimers.filter(m => m.val < 0);
    if (target.approval) {
      target.approval = false;
      events.push({ type: 'INFO', side: oppSide, message: `${target.agent.name}의 버프와 방어막이 팩트체크로 제거되었다!` });
    }
  }

  // Compute damage per hit
  const hits = action.hits || 1;
  let totalDealt = 0;
  let anyCrit = false;
  let typeMult = getTypeMultiplier(action.type, target.agent.type);
  const stab = action.type === actor.agent.type ? 1.15 : 1.0;

  let basePower = action.power || 40;
  if (fx.turnScalePower) {
    basePower += Math.min(fx.turnScaleMax || 30, (state.turn - 1) * fx.turnScalePower);
  }
  if (fx.bonusIfDebuffed && target.debuff) basePower *= fx.bonusIfDebuffed;
  if (fx.bonusIfHighHp && target.hp / target.maxHp >= 0.5) basePower *= fx.bonusIfHighHp;
  if (fx.bonusIfSelfBuffed && actor.modTimers.some(m => m.val > 0)) basePower *= fx.bonusIfSelfBuffed;
  if (fx.executeThreshold && target.hp / target.maxHp <= fx.executeThreshold) basePower *= fx.executeBonus;
  if (fx.fasterBonus && getStat(actor, 'spd') > getStat(target, 'spd')) basePower *= fx.fasterBonus;
  if (fx.shieldBreaker && target.approval) {
    basePower *= fx.shieldBreaker;
    target.approval = false;
  }

  // Passive power boosts
  if (actor.agent.passive.id === 'moa_fusion') basePower *= 1.12;
  if (actor.agent.passive.id === 'wide_research' && (hits > 1 || actor.nextBoost > 1.0)) basePower *= 1.15;
  if (actor.agent.passive.id === 'citation_shield' && !target.modTimers.some(m => m.val > 0)) basePower *= 1.08;

  // Next-attack boost (Manus VM, Claude Code MCP)
  basePower *= actor.nextBoost;
  actor.nextBoost = 1.0;

  let atkStat = fx.useDefAsAtk ? getStat(actor, 'def') : getStat(actor, 'atk');
  if (state.turn % 2 === 1 && actor.agent.passive.id === 'morning_brief') {
    atkStat = Math.round(atkStat * 1.14);
  }

  let defStat = fx.ignoreDefBuff ? target.baseDef : getStat(target, 'def');
  if (actor.agent.passive.id === 'arch_insight') {
    defStat = Math.max(10, Math.round(defStat * 0.85));
  }

  let critChance = 0.08 + (fx.bonusCrit || 0) + (actor.critBuff.turns > 0 ? actor.critBuff.val : 0);
  if (actor.agent.passive.id === 'parallel_container' && actedFirst) critChance += 0.20;

  const hitResults = [];
  for (let i = 0; i < hits; i++) {
    let isCrit = state.rng() < critChance;
    if (isCrit && target.agent.passive.id === 'enterprise_gov') {
      isCrit = false;
    }
    const critMult = isCrit ? 1.4 : 1.0;
    if (isCrit) {
      anyCrit = true;
      actor.telemetry.crits += 1;
    }

    const variance = 0.93 + state.rng() * 0.14;
    let dmg = basePower * (atkStat / defStat) * 0.36 * typeMult * stab * critMult * variance;

    // World Model resistance
    if (target.agent.passive.id === 'world_model' && target.lastHitType === action.type) {
      dmg *= 0.75;
    }
    // OpenClaw self-hosted resistance
    if (target.agent.passive.id === 'self_hosted' && (action.type === 'CLOUD' || action.type === 'LIFE')) {
      dmg *= 0.85;
    }
    // Guard & Approval shield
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

  const effText = typeMult > 1 ? '효과가 굉장했다!' : typeMult < 1 ? '효과가 별로인 듯하다...' : '';
  events.push({
    type: 'DAMAGE',
    side: oppSide,
    attacker: side,
    skill: action,
    vfx: action.vfx || 'PROJECTILE',
    vfxType: action.type || actor.agent.type,
    intensity: action.intensity || 'medium',
    hits: hitResults,
    totalDamage: totalDealt,
    typeMult,
    crit: anyCrit,
    message: `${target.agent.name}에게 ${totalDealt} 피해!${anyCrit ? ' 급소에 맞았다!' : ''}${effText ? ' ' + effText : ''}`
  });

  // Post-hit self effects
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
  if (fx.cleanse && actor.debuff) {
    actor.debuff = null;
    events.push({ type: 'INFO', side, message: `${actor.agent.name}의 상태이상이 디버깅으로 해제되었다!` });
  }
  if (fx.selfStat) {
    const k = Object.keys(fx.selfStat).find(x => x !== 'turns');
    addMod(actor, k, fx.selfStat[k], fx.selfStat.turns);
  }
  if (fx.delayedHit) {
    target.pendingHits.push({ ...fx.delayedHit, sourceSide: side });
  }

  // Post-hit target effects (if still alive)
  if (target.hp > 0) {
    if (fx.status) tryApplyDebuff(state, target, fx.status.id, fx.status.chance, events);
    if (fx.enemyStatChance && state.rng() < fx.enemyStatChance.chance) {
      addMod(target, fx.enemyStatChance.stat, fx.enemyStatChance.val, fx.enemyStatChance.turns);
      events.push({ type: 'INFO', side: oppSide, message: `${target.agent.name}의 ${fx.enemyStatChance.stat.toUpperCase()}이(가) 하락했다!` });
    }
    if (fx.drainEnemyTk) {
      const drained = Math.min(fx.drainEnemyTk, target.tk);
      target.tk -= drained;
      events.push({ type: 'TK_DRAIN', side: oppSide, amount: drained, message: `${target.agent.name}의 토큰 -${drained} TK 소멸!` });
    }
    // SKT A. passive: siphon 5 TK when attacked
    if (target.agent.passive.id === 'call_summary_drain') {
      const stolen = Math.min(5, actor.tk);
      actor.tk -= stolen;
      target.tk = Math.min(target.maxTk, target.tk + 5);
      events.push({ type: 'PASSIVE_TRIGGER', side: oppSide, name: target.agent.passive.name, tkDelta: 5, message: `📞 ${target.agent.name}의 [통화 녹음]으로 +5 TK 흡수!` });
    }
    checkThresholdPassives(target, events);
  }

  // Grok Bot Multibot Relay passive (every 2 attacks)
  if (target.hp > 0 && actor.agent.passive.id === 'multibot_relay' && actor.attackCount % 2 === 0) {
    const bonusDmg = Math.max(4, Math.round(25 * (atkStat / defStat) * 0.42 * typeMult));
    target.hp = Math.max(0, target.hp - bonusDmg);
    actor.telemetry.totalDamageDealt += bonusDmg;
    events.push({
      type: 'PASSIVE_DAMAGE',
      side: oppSide,
      attacker: side,
      damage: bonusDmg,
      vfx: 'PROJECTILE',
      vfxType: actor.agent.type,
      message: `🤖 ${actor.agent.name}의 [멀티봇 릴레이] 서브 봇 추격타 -${bonusDmg}!`
    });
    checkThresholdPassives(target, events);
  }

  // Recoil
  let recoilDmg = 0;
  if (fx.recoilPct) recoilDmg += Math.round(actor.maxHp * (fx.recoilPct / 100));
  if (fx.localRecoil && target.agent.type === 'LOCAL') recoilDmg += fx.localRecoil;
  if (recoilDmg > 0) {
    actor.hp = Math.max(0, actor.hp - recoilDmg);
    events.push({
      type: 'RECOIL',
      side,
      damage: recoilDmg,
      message: `${actor.agent.name}이(가) 반동으로 -${recoilDmg} 피해를 입었다!`
    });
    checkThresholdPassives(actor, events);
  }

  // KO check
  if (target.hp <= 0) {
    state.winner = side;
    events.push({ type: 'KO', side: oppSide, winner: side, message: `💥 ${target.agent.name} 서비스 다운! ${actor.agent.name} 승리!` });
  } else if (actor.hp <= 0) {
    state.winner = oppSide;
    events.push({ type: 'KO', side, winner: oppSide, message: `💥 ${actor.agent.name} 반동으로 서비스 다운!` });
  }

  return events;
}

export function resolveTurnEnd(state, { preserveGuards = false } = {}) {
  const events = [];
  if (state.winner) return events;

  for (const side of ['player', 'enemy']) {
    const f = state.fighters[side];
    if (!preserveGuards) f.guarding = false;

    // Pending delayed attacks
    const stillPending = [];
    for (const ph of f.pendingHits) {
      ph.delay -= 1;
      if (ph.delay <= 0) {
        const src = state.fighters[ph.sourceSide];
        const mult = getTypeMultiplier(ph.type, f.agent.type);
        const dmg = Math.max(5, Math.round(ph.power * (getStat(src, 'atk') / getStat(f, 'def')) * 0.42 * mult));
        f.hp = Math.max(0, f.hp - dmg);
        src.telemetry.totalDamageDealt += dmg;
        events.push({
          type: 'DELAYED_DAMAGE',
          side,
          attacker: ph.sourceSide,
          damage: dmg,
          vfx: 'PROJECTILE',
          vfxType: ph.type,
          message: `⏱️ 예약된 [${ph.name}] 발동! ${f.agent.name}에게 -${dmg} 피해!`
        });
        checkThresholdPassives(f, events);
      } else {
        stillPending.push(ph);
      }
    }
    f.pendingHits = stillPending;

    // Overload DOT
    if (f.hp > 0 && f.debuff?.id === 'OVERLOAD') {
      const dot = Math.max(5, Math.round(f.maxHp * 0.10));
      f.hp = Math.max(0, f.hp - dot);
      events.push({
        type: 'DOT_DAMAGE',
        side,
        damage: dot,
        message: `🔥 ${f.agent.name}이(가) 과부하로 -${dot} 지속 피해를 입었다!`
      });
      checkThresholdPassives(f, events);
    }

    // Regen buff
    if (f.hp > 0 && f.regen.turns > 0) {
      const heal = Math.round(f.maxHp * (f.regen.pct / 100));
      const actual = Math.min(heal, f.maxHp - f.hp);
      f.hp += actual;
      f.regen.turns -= 1;
      if (actual > 0) events.push({ type: 'HEAL', side, amount: actual, message: `💚 ${f.agent.name} 지속 회복 +${actual} HP!` });
    }

    // OpenAI Dots Always-On passive
    if (f.hp > 0 && f.agent.passive.id === 'always_on') {
      const heal = Math.max(3, Math.round(f.maxHp * 0.04));
      const actualHp = Math.min(heal, f.maxHp - f.hp);
      f.hp += actualHp;
      f.tk = Math.min(f.maxTk, f.tk + 5);
      if (actualHp > 0) events.push({ type: 'HEAL', side, amount: actualHp, message: `☁️ ${f.agent.name} [Always-On] +${actualHp} HP, +5 TK!` });
    }

    // Devin ATK stack
    if (f.hp > 0 && f.agent.passive.id === 'auto_pipeline' && f.devinAtkBonus < 30) {
      f.devinAtkBonus = Math.min(30, f.devinAtkBonus + 6);
    }

    // Sudden Death Overclock (Turn >= 16)
    if (f.hp > 0 && state.turn >= 16) {
      const sd = Math.max(6, Math.round(f.maxHp * 0.08));
      f.hp = Math.max(0, f.hp - sd);
      events.push({
        type: 'DOT_DAMAGE',
        side,
        damage: sd,
        message: `⚠️ 서든데스 서버 과열! ${f.agent.name} -${sd} 피해!`
      });
    }

    // Tick timers
    if (f.debuff) {
      f.debuff.turns -= 1;
      if (f.debuff.turns <= 0) f.debuff = null;
    }
    f.modTimers = f.modTimers
      .map(m => ({ ...m, turns: m.turns - 1 }))
      .filter(m => m.turns > 0);
    if (f.critBuff.turns > 0) f.critBuff.turns -= 1;

    // Base TK regen (+15 TK)
    if (f.hp > 0) {
      f.tk = Math.min(f.maxTk, f.tk + 15);
    }
  }

  // Check KO after turn end
  const pDead = state.fighters.player.hp <= 0;
  const eDead = state.fighters.enemy.hp <= 0;
  if (pDead || eDead) {
    state.winner = eDead ? 'player' : 'enemy';
    const loserSide = state.winner === 'player' ? 'enemy' : 'player';
    events.push({
      type: 'KO',
      side: loserSide,
      winner: state.winner,
      message: `💥 ${state.fighters[loserSide].agent.name} 서비스 다운!`
    });
  } else {
    state.turn += 1;
  }

  return events;
}
