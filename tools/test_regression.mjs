import assert from 'node:assert/strict';
import { AGENTS } from '../src/data/agents.js';
import {
  SYNERGIES,
  SYNERGY_MAP,
  evaluateTeamSynergies,
  aggregateSynergyBonuses,
  getAgentSynergies
} from '../src/data/synergies.js';
import {
  ACHIEVEMENTS,
  evaluateAchievements
} from '../src/data/achievements.js';
import {
  GUARD_ACTION,
  createBattleState,
  createTeamBattleState,
  applyOpeningPassives,
  executeSingleAction,
  resolveTurnEnd,
  canUseAction,
  getEffectiveSkillCost,
  getStat,
  switchFighter
} from '../src/engine/battleEngine.js';
import {
  SAVE_STORAGE_KEY,
  createDefaultSave,
  loadSave,
  resetSave,
  recordBattleOutcome,
  getCodexSummary
} from '../src/engine/storage.js';

const zeroRng = () => 0.0;
const findAgentBySkill = (pred) => AGENTS.find(a => a.skills.some(pred));
const findAgentByPassive = (pid) => AGENTS.find(a => a.passive.id === pid);

const blockerAgent = findAgentBySkill(s => s.effects?.status?.id === 'BLOCKED');
const rlAgent = findAgentBySkill(s => s.effects?.status?.id === 'RATE_LIMIT');
const appleAgent = findAgentByPassive('private_cloud');
const delayedAgent = findAgentBySkill(s => s.effects?.delayedHit);
const recoilAgent = findAgentBySkill(s => s.effects?.recoilPct);
const manusAgent = findAgentBySkill(s => s.id === 'fullstack_deck');

assert.ok(blockerAgent && rlAgent && appleAgent && delayedAgent && recoilAgent && manusAgent);

// === P0 Engine Regressions (1..7) ===
{
  const st = createBattleState(blockerAgent.id, rlAgent.id, { rng: zeroRng });
  st.fighters.player.tk = 100; st.fighters.enemy.tk = 100;
  const blockSkill = blockerAgent.skills.find(s => s.effects?.status?.id === 'BLOCKED');
  executeSingleAction(st, 'player', blockSkill, false);
  resolveTurnEnd(st);
  assert.equal(st.fighters.enemy.debuff?.id, 'BLOCKED');
  assert.equal(canUseAction(st.fighters.enemy, st.fighters.enemy.agent.skills.find(s => s.cost >= 30)).ok, false);
  resolveTurnEnd(st);
  assert.equal(st.fighters.enemy.debuff, null);
  console.log('PASS [1/13]: BLOCKED persists into Turn 2 and expires cleanly.');
}

{
  const st = createBattleState(blockerAgent.id, rlAgent.id, { rng: zeroRng });
  st.fighters.player.tk = 100; st.fighters.enemy.tk = 100;
  executeSingleAction(st, 'player', blockerAgent.skills.find(s => s.effects?.status?.id === 'BLOCKED'), true);
  const evs = executeSingleAction(st, 'enemy', st.fighters.enemy.agent.skills.find(s => s.cost >= 30), false);
  assert.equal(evs.find(e => e.type === 'CAST').skill.id, st.fighters.enemy.agent.skills[0].id);
  console.log('PASS [2/13]: Mid-turn BLOCKED intercepts 2nd mover 30+ TK skill.');
}

{
  const st = createBattleState(manusAgent.id, '02_pickle', { rng: zeroRng });
  st.fighters.player.tk = 100;
  const baseSpd = getStat(st.fighters.player, 'spd');
  executeSingleAction(st, 'player', manusAgent.skills.find(s => s.id === 'fullstack_deck'), true);
  resolveTurnEnd(st);
  assert.ok(getStat(st.fighters.player, 'spd') < baseSpd);
  resolveTurnEnd(st);
  assert.equal(getStat(st.fighters.player, 'spd'), baseSpd);
  console.log('PASS [3/13]: Manus 1-turn SPD penalty active on Turn 2 and clears on Turn 3.');
}

{
  const st = createBattleState(rlAgent.id, appleAgent.id, { rng: zeroRng });
  st.fighters.player.tk = 100;
  executeSingleAction(st, 'player', rlAgent.skills.find(s => s.effects?.status?.id === 'RATE_LIMIT'), true);
  resolveTurnEnd(st);
  assert.equal(st.fighters.enemy.debuff?.id, 'RATE_LIMIT');
  resolveTurnEnd(st);
  assert.equal(st.fighters.enemy.debuff, null);
  console.log('PASS [4/13]: Apple Intelligence private_cloud reduces 2-turn debuff to 1 active turn.');
}

{
  const st = createTeamBattleState([delayedAgent.id, '02_pickle', '03_openai_dots'], [rlAgent.id, recoilAgent.id, appleAgent.id], { rng: zeroRng });
  st.fighters.player.tk = 100;
  executeSingleAction(st, 'player', delayedAgent.skills.find(s => s.effects?.delayedHit), true);
  assert.equal(resolveTurnEnd(st).filter(e => e.type === 'DELAYED_DAMAGE').length, 0);
  switchFighter(st, 'enemy', 1);
  switchFighter(st, 'player', 1);
  const hpBefore = st.fighters.enemy.hp;
  assert.equal(resolveTurnEnd(st).filter(e => e.type === 'DELAYED_DAMAGE').length, 1);
  assert.ok(st.fighters.enemy.hp < hpBefore);
  console.log('PASS [5/13]: delayedHit fires on Turn 2 and hits switched-in 3vs3 fighter.');
}

{
  const st = createTeamBattleState(['02_pickle', '03_openai_dots', recoilAgent.id], [rlAgent.id, delayedAgent.id, appleAgent.id], { rng: zeroRng });
  st.fighters.player.hp = 5;
  const allFaints = [...executeSingleAction(st, 'enemy', st.fighters.enemy.agent.skills[0], true), ...resolveTurnEnd(st)]
    .filter(e => e.type === 'FAINT' && e.side === 'player');
  assert.equal(allFaints.length, 1);
  console.log('PASS [6/13]: 3vs3 faint emits exactly 1 FAINT event.');
}

{
  const st = createTeamBattleState([recoilAgent.id, '02_pickle', '03_openai_dots'], [delayedAgent.id, rlAgent.id, appleAgent.id], { rng: zeroRng });
  st.fighters.player.tk = 100; st.fighters.player.hp = 1; st.fighters.enemy.hp = 1;
  const faints = executeSingleAction(st, 'player', recoilAgent.skills.find(s => s.effects?.recoilPct), true).filter(e => e.type === 'FAINT');
  assert.equal(faints.length, 2);
  console.log('PASS [7/13]: Dual-KO recoil in 3vs3 emits FAINT for both sides.');
}

// === P1 Skill/Passive & 2P Regressions (8..13) ===
{
  const st1 = createBattleState('11_perplexity', '01_meta_muse', { rng: zeroRng });
  const st2 = createBattleState('11_perplexity', '01_meta_muse', { rng: zeroRng });
  st1.fighters.player.tk = 100; st2.fighters.player.tk = 100;
  st2.fighters.enemy.modTimers.push({ stat: 'def', val: -30, turns: 2, justApplied: false });
  const ult = st1.fighters.player.agent.skills.find(s => s.effects?.ignoreDefBuff);
  const d1 = executeSingleAction(st1, 'player', ult, true).find(e => e.type === 'DAMAGE').totalDamage;
  const d2 = executeSingleAction(st2, 'player', ult, true).find(e => e.type === 'DAMAGE').totalDamage;
  assert.ok(d2 > d1);
  console.log('PASS [8/13]: ignoreDefBuff respects enemy DEF debuff.');
}

{
  const st = createBattleState('11_perplexity', '03_openai_dots', { rng: zeroRng });
  st.fighters.player.tk = 100;
  st.fighters.enemy.modTimers.push({ stat: 'atk', val: 20, turns: 2, justApplied: false });
  const evs = executeSingleAction(st, 'player', st.fighters.player.agent.skills.find(s => s.effects?.dispelEnemy), true);
  assert.ok(evs.some(e => e.type === 'INFO' && e.message.includes('제거')));
  assert.equal(st.fighters.enemy.modTimers.length, 0);
  console.log('PASS [9/13]: dispelEnemy strips stat buffs and emits INFO.');
}

{
  const st = createBattleState('07_grok_bot', '20_skt_aster_adot', { rng: zeroRng });
  st.fighters.player.tk = 0; st.fighters.enemy.tk = 40;
  executeSingleAction(st, 'player', { ...st.fighters.player.agent.skills[2], cost: 0 }, true);
  assert.equal(st.fighters.enemy.tk, 40);
  console.log('PASS [10/13]: call_summary_drain does not conjure TK from 0-TK attacker.');
}

{
  const st = createTeamBattleState(['15_github_copilot', '02_pickle', '03_openai_dots'], ['01_meta_muse', '07_grok_bot', '17_openclaw'], { rng: zeroRng });
  st.teams.player[1].tk = 10; switchFighter(st, 'player', 1); assert.equal(st.fighters.player.tk, 30);
  switchFighter(st, 'player', 0);
  st.teams.player[2].tk = 10; switchFighter(st, 'player', 2); assert.equal(st.fighters.player.tk, 30);
  switchFighter(st, 'player', 0);
  st.teams.player[1].tk = 10; st.teams.player[1].approval = false; switchFighter(st, 'player', 1);
  assert.equal(st.fighters.player.tk, 10);
  assert.equal(st.fighters.player.approval, false);
  console.log('PASS [11/13]: GitHub Copilot 3vs3 tag-out gift caps at 2 uses.');
}

{
  const st = createBattleState('07_grok_bot', '07_grok_bot', { rng: zeroRng });
  st.fighters.player.tk = 100;
  st.fighters.enemy.lastAttackSkill = { ...st.fighters.enemy.agent.skills[2], name: '[복제] 그룹 스레드 협공' };
  const cast = executeSingleAction(st, 'player', st.fighters.player.agent.skills.find(s => s.kind === 'copy'), true).find(e => e.type === 'CAST');
  assert.equal(cast.skill.name, '[복제] 그룹 스레드 협공');
  console.log('PASS [12/13]: show_it_how deduplicates [복제] prefix.');
}

{
  const st = createBattleState('02_pickle', '01_meta_muse', { rng: zeroRng, isAlternating2P: true });
  executeSingleAction(st, 'player', GUARD_ACTION, true);
  executeSingleAction(st, 'enemy', GUARD_ACTION, false);
  resolveTurnEnd(st, { preserveGuards: true, preserveGuardSide: 'enemy' });
  assert.equal(st.fighters.player.guarding, false);
  assert.equal(st.fighters.enemy.guarding, true);
  console.log('PASS [13/13]: 2P preserveGuardSide prevents 2-turn guard leak.');
}

// === v3.0 Synergy, Telemetry, Storage & Achievement Regressions (14..18) ===
{
  // Test 14: 20-agent synergy coverage, duplicate-ID rejection, and 1vs1 isolation
  assert.equal(AGENTS.length, 20);
  assert.equal(SYNERGIES.length, 5);
  for (const agent of AGENTS) {
    const syns = getAgentSynergies(agent.id);
    assert.ok(syns.length >= 1, `Agent ${agent.id} should belong to at least 1 synergy`);
  }
  for (const bridgeId of ['01_meta_muse', '07_grok_bot', '18_naver_bird', '20_skt_aster_adot']) {
    assert.equal(getAgentSynergies(bridgeId).length, 2, `Bridge agent ${bridgeId} should belong to 2 synergies`);
  }

  // Deduplication prevents duplicate IDs from triggering synergies
  assert.equal(evaluateTeamSynergies(['02_pickle', '02_pickle', '02_pickle']).length, 0);
  assert.equal(evaluateTeamSynergies(['02_pickle', '02_pickle', '12_devin']).length, 0);

  // Dual synergy via bridge agents
  const dualSyns = evaluateTeamSynergies(['01_meta_muse', '18_naver_bird', '20_skt_aster_adot']);
  assert.deepEqual(dualSyns.map(s => s.id), ['k_ai_national', 'sovereign_shield']);

  // Status resist multiplicative stacking check
  const aggDual = aggregateSynergyBonuses([
    { effects: { statusResist: 0.25 } },
    { effects: { statusResist: 0.25 } }
  ]);
  assert.equal(aggDual.statusResist, 0.4375);

  // 1vs1 createBattleState never activates synergies
  const st1v1 = createBattleState('02_pickle', '18_naver_bird', { rng: zeroRng });
  assert.equal(st1v1.isTeam3v3, false);
  assert.equal(st1v1.synergies.player.length, 0);
  assert.equal(st1v1.synergies.enemy.length, 0);
  const open1v1 = applyOpeningPassives(st1v1);
  assert.equal(open1v1.some(e => e.type === 'SYNERGY_TRIGGER'), false);
  assert.equal(st1v1.fighters.player.synergyBonuses.atkPct, 0);
  assert.equal(st1v1.fighters.player.synergyBonuses.openingTk, 0);
  console.log('PASS [14/18]: All 20 agents covered by SYNERGIES, duplicate IDs rejected, and 1vs1 synergies stay inactive.');
}

{
  // Test 15: 3vs3 synergy engine integration (openingTk cap, openingApprovalLead, idempotent trigger, stats/cost/crit/power/resist)
  // 1) k_ai_national openingTk (capped at maxTk) + hyperscale_cloud openingApprovalLead + idempotency
  const stOpen = createTeamBattleState(
    ['02_pickle', '18_naver_bird', '12_devin'],
    ['03_openai_dots', '06_claude_duet_cowork', '12_devin'],
    { rng: zeroRng }
  );
  const pLeadBeforeTk = stOpen.teams.player[0].tk;
  stOpen.teams.player[1].tk = stOpen.teams.player[1].maxTk - 4; // test maxTk cap
  const pBench2BeforeTk = stOpen.teams.player[2].tk;

  const openEvs1 = applyOpeningPassives(stOpen);
  const synEvs1 = openEvs1.filter(e => e.type === 'SYNERGY_TRIGGER');
  assert.equal(synEvs1.length, 2);
  assert.equal(synEvs1[0].side, 'player');
  assert.equal(synEvs1[0].synergy.id, 'k_ai_national');
  assert.equal(synEvs1[1].side, 'enemy');
  assert.equal(synEvs1[1].synergy.id, 'hyperscale_cloud');

  const kAiOpeningTk = SYNERGY_MAP.k_ai_national.effects.openingTk;
  assert.equal(stOpen.teams.player[0].tk, pLeadBeforeTk + kAiOpeningTk);
  assert.equal(stOpen.teams.player[1].tk, stOpen.teams.player[1].maxTk);
  assert.equal(stOpen.teams.player[2].tk, pBench2BeforeTk + kAiOpeningTk);
  assert.equal(stOpen.teams.enemy[0].approval, true);
  assert.equal(stOpen.teams.enemy[1].approval, false);
  assert.equal(stOpen.teams.enemy[2].approval, false);

  // Idempotent on second call
  const tkAfterFirst = stOpen.teams.player[0].tk;
  const openEvs2 = applyOpeningPassives(stOpen);
  assert.equal(openEvs2.filter(e => e.type === 'SYNERGY_TRIGGER').length, 0);
  assert.equal(stOpen.teams.player[0].tk, tkAfterFirst);

  // getStat reflects atkPct / spdPct / defPct
  const basePickle = createBattleState('02_pickle', '03_openai_dots', { rng: zeroRng });
  assert.ok(getStat(stOpen.teams.player[0], 'atk') > getStat(basePickle.fighters.player, 'atk'));
  assert.ok(getStat(stOpen.teams.player[0], 'spd') > getStat(basePickle.fighters.player, 'spd'));
  assert.ok(getStat(stOpen.teams.enemy[0], 'def') > getStat(basePickle.fighters.enemy, 'def'));

  // 2) deep_research_council: tkCostReduce (-3 on paid skills, 0 stays 0) & skillPowerPct (+8%)
  const stResSyn = createTeamBattleState(
    ['09_manus', '10_genspark', '02_pickle'],
    ['02_pickle', '12_devin', '17_openclaw'],
    { rng: zeroRng }
  );
  const stResNoSyn = createTeamBattleState(
    ['09_manus', '12_devin', '02_pickle'],
    ['02_pickle', '12_devin', '17_openclaw'],
    { rng: zeroRng }
  );
  const manusFree = stResSyn.fighters.player.agent.skills[0]; // cost 0
  const manusPaid = stResSyn.fighters.player.agent.skills[2]; // cost 35
  const resTkReduce = SYNERGY_MAP.deep_research_council.effects.tkCostReduce;
  assert.equal(getEffectiveSkillCost(stResSyn.fighters.player, manusFree), 0);
  assert.equal(getEffectiveSkillCost(stResSyn.fighters.player, manusPaid), Math.max(0, manusPaid.cost - resTkReduce));
  assert.equal(getEffectiveSkillCost(stResNoSyn.fighters.player, manusPaid), manusPaid.cost);

  const dmgWithSyn = executeSingleAction(stResSyn, 'player', manusFree, true).find(e => e.type === 'DAMAGE').totalDamage;
  const dmgWithoutSyn = executeSingleAction(stResNoSyn, 'player', manusFree, true).find(e => e.type === 'DAMAGE').totalDamage;
  assert.ok(dmgWithSyn > dmgWithoutSyn, `deep_research_council should boost skill damage (${dmgWithSyn} > ${dmgWithoutSyn})`);

  // 3) frontier_coders: critBonus (+0.08 -> 0.16 vs 0.08 base)
  const critRng = () => 0.10;
  const stCritSyn = createTeamBattleState(['12_devin', '13_openai_codex', '02_pickle'], ['02_pickle', '09_manus', '17_openclaw'], { rng: critRng });
  const stCritNoSyn = createTeamBattleState(['12_devin', '09_manus', '02_pickle'], ['02_pickle', '09_manus', '17_openclaw'], { rng: critRng });
  const critEvSyn = executeSingleAction(stCritSyn, 'player', stCritSyn.fighters.player.agent.skills[0], true).find(e => e.type === 'DAMAGE');
  const critEvNoSyn = executeSingleAction(stCritNoSyn, 'player', stCritNoSyn.fighters.player.agent.skills[0], true).find(e => e.type === 'DAMAGE');
  assert.equal(critEvSyn.crit, true);
  assert.equal(critEvNoSyn.crit, false);

  // 4) sovereign_shield: statusResist (0.20 reduces 0.75 chance to 0.60)
  const resistRng = () => 0.65;
  const stNoShield = createTeamBattleState(['18_naver_bird', '04_google_gemini_agent', '12_devin'], ['17_openclaw', '02_pickle', '12_devin'], { rng: resistRng });
  const stShield = createTeamBattleState(['18_naver_bird', '04_google_gemini_agent', '12_devin'], ['17_openclaw', '20_skt_aster_adot', '12_devin'], { rng: resistRng });
  stNoShield.fighters.player.tk = 100;
  stShield.fighters.player.tk = 100;
  const blockSkill = stNoShield.fighters.player.agent.skills.find(s => s.effects?.status?.id === 'BLOCKED');
  executeSingleAction(stNoShield, 'player', blockSkill, true);
  executeSingleAction(stShield, 'player', blockSkill, true);
  assert.equal(stNoShield.fighters.enemy.debuff?.id, 'BLOCKED');
  assert.equal(stShield.fighters.enemy.debuff, null);
  console.log('PASS [15/18]: 3vs3 synergies integrate openingTk/approval/idempotency, stats, cost, power, crit, and statusResist.');
}

{
  // Test 16: Direct KO and DELAYED_DAMAGE KO telemetry.kos attribution
  const stDirect = createBattleState('02_pickle', '03_openai_dots', { rng: zeroRng });
  stDirect.fighters.enemy.hp = 1;
  const directEvs = executeSingleAction(stDirect, 'player', stDirect.fighters.player.agent.skills[0], true);
  assert.ok(directEvs.some(e => e.type === 'KO' && e.winner === 'player'));
  assert.equal(stDirect.fighters.player.telemetry.kos, 1);

  const stDelayed = createBattleState(delayedAgent.id, '02_pickle', { rng: zeroRng });
  stDelayed.fighters.player.tk = 100;
  const delayedSkill = delayedAgent.skills.find(s => s.effects?.delayedHit);
  executeSingleAction(stDelayed, 'player', delayedSkill, true);
  // Advance turns until delayed hit is 1 turn away from firing
  const delayTurns = delayedSkill.effects.delayedHit.delay;
  for (let t = 0; t < delayTurns; t++) {
    resolveTurnEnd(stDelayed);
  }
  stDelayed.fighters.enemy.hp = 5;
  const detonateEvs = resolveTurnEnd(stDelayed);
  assert.ok(detonateEvs.some(e => e.type === 'DELAYED_DAMAGE' && e.side === 'enemy'));
  assert.ok(detonateEvs.some(e => e.type === 'KO' && e.winner === 'player'));
  assert.equal(stDelayed.fighters.player.telemetry.kos, 1);
  console.log('PASS [16/18]: Direct and DELAYED_DAMAGE KOs credit telemetry.kos accurately.');
}

{
  // Test 17: storage.js persistence round-trip, corrupted JSON fallback, dup-ID dedup, 2P isolation, resetSave
  const backing = new Map();
  const mockStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => { backing.set(k, String(v)); },
    removeItem: (k) => { backing.delete(k); }
  };

  // Corrupted JSON & malformed structures fall back cleanly
  for (const bad of ['{not valid json', '[]', 'null', '"hello"']) {
    mockStorage.setItem(SAVE_STORAGE_KEY, bad);
    const loaded = loadSave(mockStorage);
    assert.equal(loaded.version, 3);
    assert.equal(Object.keys(loaded.agents).length, 20);
    assert.equal(Object.keys(loaded.achievements).length, 10);
    assert.equal(loaded.stats.totalBattles, 0);
  }

  mockStorage.removeItem(SAVE_STORAGE_KEY);
  mockStorage.setItem('aa_bgm_vol', '0.45');
  mockStorage.setItem('aa_sfx_vol', '0.80');
  mockStorage.setItem('aa_tutorial_seen', '1');
  mockStorage.setItem('aa_tourney_best', '14');

  // 1) 1vs1 win
  const b1 = createBattleState('02_pickle', '01_meta_muse', { rng: zeroRng });
  b1.fighters.player.telemetry.totalDamageDealt = 180;
  b1.fighters.player.telemetry.maxSingleHit = 90;
  b1.fighters.player.telemetry.crits = 2;
  b1.fighters.player.telemetry.kos = 1;
  const r1 = recordBattleOutcome({ mode: 'single', winner: 'player', battleState: b1 }, mockStorage);
  assert.equal(r1.save.stats.totalBattles, 1);
  assert.equal(r1.save.stats.totalWins, 1);
  assert.equal(r1.save.stats.modes.single.wins, 1);
  assert.equal(r1.save.agents['02_pickle'].wins, 1);
  assert.equal(r1.save.agents['02_pickle'].wins1v1, 1);
  assert.equal(r1.save.agents['02_pickle'].encountered, true);
  assert.equal(r1.save.agents['01_meta_muse'].encountered, true);
  assert.equal(r1.save.agents['01_meta_muse'].used, false);
  assert.ok(r1.newlyUnlocked.some(a => a.id === 'first_victory'));

  // 2) 3vs3 win with duplicate player team IDs -> W/L deduplicated, telemetry summed, synergy & zeroDeath unlocked
  const b3 = createTeamBattleState(
    ['02_pickle', '02_pickle', '18_naver_bird'],
    ['03_openai_dots', '06_claude_duet_cowork', '07_grok_bot'],
    { rng: zeroRng }
  );
  // Inject synergy entry explicitly to verify synergy_starter and zero-death 3v3 tracking
  b3.synergies.player = [SYNERGIES[0]];
  b3.teams.player[0].telemetry.totalDamageDealt = 100;
  b3.teams.player[1].telemetry.totalDamageDealt = 50;
  b3.teams.player[0].telemetry.kos = 1;
  b3.teams.player[1].telemetry.kos = 2;
  const r2 = recordBattleOutcome({ mode: 'team3v3', winner: 'player', battleState: b3 }, mockStorage);
  assert.equal(r2.save.agents['02_pickle'].wins, 2); // 1 from 1v1 + 1 deduplicated from 3v3
  assert.equal(r2.save.agents['02_pickle'].wins3v3, 1);
  assert.equal(r2.save.agents['02_pickle'].damageDealt, 180 + 100 + 50);
  assert.equal(r2.save.agents['02_pickle'].koCount, 1 + 1 + 2);
  assert.equal(r2.save.stats.modes.team3v3.wins, 1);
  assert.equal(r2.save.stats.modes.team3v3.zeroDeathWins, 1);
  assert.equal(r2.save.stats.synergiesTriggered[SYNERGIES[0].id], 1);
  assert.ok(r2.newlyUnlocked.some(a => a.id === 'synergy_starter'));
  assert.ok(r2.newlyUnlocked.some(a => a.id === 'perfect_3v3'));

  // 3) 2P multi mode isolated from AI W/L/streak
  const b2p = createBattleState('12_devin', '13_openai_codex', { rng: zeroRng, isAlternating2P: true });
  const r3 = recordBattleOutcome({ mode: 'multi', winner: 'enemy', battleState: b2p }, mockStorage);
  assert.equal(r3.save.stats.modes.multi.matches, 1);
  assert.equal(r3.save.stats.modes.multi.p2Wins, 1);
  assert.equal(r3.save.stats.totalBattles, 2); // unchanged
  assert.equal(r3.save.stats.currentWinStreak, 2); // unchanged
  assert.equal(r3.save.agents['12_devin'].used, true);
  assert.equal(r3.save.agents['12_devin'].wins, 0);
  assert.equal(r3.save.agents['12_devin'].losses, 0);

  // 4) Tournament champion round
  const bt = createBattleState('18_naver_bird', '19_kakao_toktokbaksa', { rng: zeroRng });
  const r4 = recordBattleOutcome({
    mode: 'tournament',
    winner: 'player',
    battleState: bt,
    isTourneyChampion: true,
    tourneyTotalTurns: 21,
    tourneyRound: 4
  }, mockStorage);
  assert.equal(r4.save.stats.modes.tournament.clears, 1);
  assert.equal(r4.save.stats.modes.tournament.bestTurns, 21);
  assert.equal(r4.save.agents['18_naver_bird'].tourneyClears, 1);
  assert.ok(r4.newlyUnlocked.some(a => a.id === 'tourney_champ'));

  const summary = getCodexSummary(loadSave(mockStorage));
  assert.equal(summary.totalAgents, 20);
  assert.equal(summary.totalAchievements, 10);
  assert.ok(summary.unlockedAchievements >= 4);

  // 5) resetSave clears aa_save_v3 & aa_tourney_best while preserving volume/tutorial keys
  resetSave(mockStorage);
  const afterReset = loadSave(mockStorage);
  assert.equal(afterReset.stats.totalBattles, 0);
  assert.equal(mockStorage.getItem('aa_tourney_best'), null);
  assert.equal(mockStorage.getItem('aa_bgm_vol'), '0.45');
  assert.equal(mockStorage.getItem('aa_sfx_vol'), '0.80');
  assert.equal(mockStorage.getItem('aa_tutorial_seen'), '1');
  console.log('PASS [17/18]: storage.js handles corrupted JSON, W/L dedup, 2P isolation, achievements, and resetSave.');
}

{
  // Test 18: All 10 ACHIEVEMENTS unlock deterministically and preserve unlockedAt timestamps
  assert.equal(ACHIEVEMENTS.length, 10);
  const save = createDefaultSave();

  // Below threshold check -> 0 unlocked
  save.stats.totalWins = 0;
  save.stats.totalCrits = 14;
  assert.equal(evaluateAchievements(save).newlyUnlocked.length, 0);

  // Unlock first 2 first to test timestamp preservation
  save.stats.totalWins = 1;
  save.stats.modes.team3v3.zeroDeathWins = 1;
  const firstEval = evaluateAchievements(save);
  assert.deepEqual(firstEval.newlyUnlocked.map(a => a.id), ['first_victory', 'perfect_3v3']);

  const sentinelTs = '2020-01-01T00:00:00.000Z';
  save.achievements.first_victory.unlockedAt = sentinelTs;

  // Now meet all remaining thresholds
  save.stats.totalWins = 10;
  save.stats.maxWinStreak = 3;
  for (const syn of SYNERGIES) {
    save.stats.synergiesTriggered[syn.id] = 1;
  }
  save.stats.modes.tournament.clears = 1;
  for (const agent of AGENTS) {
    save.agents[agent.id].encountered = true;
  }
  save.stats.totalCrits = 15;

  const secondEval = evaluateAchievements(save);
  assert.equal(secondEval.newlyUnlocked.length, 8);
  for (const ach of ACHIEVEMENTS) {
    assert.equal(save.achievements[ach.id].unlocked, true, `Achievement ${ach.id} should be unlocked`);
    assert.ok(typeof save.achievements[ach.id].unlockedAt === 'string' && save.achievements[ach.id].unlockedAt.length > 0);
  }
  assert.equal(save.achievements.first_victory.unlockedAt, sentinelTs, 'Initial unlockedAt timestamp must be preserved');

  // Re-evaluating should produce 0 newly unlocked and preserve sentinel timestamp
  const thirdEval = evaluateAchievements(save);
  assert.equal(thirdEval.newlyUnlocked.length, 0);
  assert.equal(save.achievements.first_victory.unlockedAt, sentinelTs);
  console.log('PASS [18/18]: All 10 ACHIEVEMENTS unlock deterministically and preserve initial unlockedAt.');
}

console.log('\nALL 18 ENGINE & v3.0 REGRESSION TESTS PASSED!');
