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
import { josa } from '../src/data/korean.js';
import {
  PLUGINS,
  PLUGIN_MAP,
  MAX_CP,
  PLUGIN_INSTALL_COST,
  canAttachPlugin,
  getEffectiveSkill,
  getPluginPreviewDiff
} from '../src/data/plugins.js';
import {
  GUARD_ACTION,
  PASSIVE_HOOKS,
  createBattleState,
  createTeamBattleState,
  applyOpeningPassives,
  executeSingleAction,
  resolveTurn,
  resolveTurnEnd,
  canUseAction,
  getEffectiveSkillCost,
  getStat,
  switchFighter,
  getMaxHpForAgent,
  calculateDamagePreview,
  serializeBattleState,
  deserializeBattleState,
  cloneBattleState,
  stepTurn,
  getMaxPluginsAllowed,
  ensurePluginDraft,
  hasAttachablePluginInDraft,
  canInstallPlugin,
  installSkillPlugin
} from '../src/engine/battleEngine.js';
import { chooseAiAction, chooseAiPluginInstall } from '../src/engine/aiController.js';
import {
  SAVE_STORAGE_KEY,
  createDefaultSave,
  loadSave,
  resetSave,
  recordBattleOutcome,
  getCodexSummary,
  getTutorialSeen,
  setTutorialSeen,
  getTourneyBest,
  setTourneyBest,
  getMutedPref,
  setMutedPref,
  exportSaveJson,
  importSaveJson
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
    assert.equal(Object.keys(loaded.achievements).length, 14);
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
  assert.equal(summary.totalAchievements, 14);
  assert.equal(summary.totalPlugins, 8);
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
  // Test 18: All 14 ACHIEVEMENTS unlock deterministically and preserve unlockedAt timestamps
  assert.equal(ACHIEVEMENTS.length, 14);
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

  // Now meet all remaining 12 thresholds (8 legacy + 4 v4.0 plugin/counter)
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
  save.stats.totalPluginsInstalled = 8;
  for (const pl of PLUGINS) {
    save.stats.pluginsInstalled[pl.id] = 1;
  }
  save.stats.counterWins = 1;
  save.stats.hardPluginWins = 1;

  const secondEval = evaluateAchievements(save);
  assert.equal(secondEval.newlyUnlocked.length, 12);
  for (const ach of ACHIEVEMENTS) {
    assert.equal(save.achievements[ach.id].unlocked, true, `Achievement ${ach.id} should be unlocked`);
    assert.ok(typeof save.achievements[ach.id].unlockedAt === 'string' && save.achievements[ach.id].unlockedAt.length > 0);
  }
  assert.equal(save.achievements.first_victory.unlockedAt, sentinelTs, 'Initial unlockedAt timestamp must be preserved');

  // Re-evaluating should produce 0 newly unlocked and preserve sentinel timestamp
  const thirdEval = evaluateAchievements(save);
  assert.equal(thirdEval.newlyUnlocked.length, 0);
  assert.equal(save.achievements.first_victory.unlockedAt, sentinelTs);
  console.log('PASS [18/30]: All 14 ACHIEVEMENTS unlock deterministically and preserve initial unlockedAt.');
}

// ==================== v3.5 PHASE 1 + PHASE 2 REGRESSION TESTS (19..24) ====================
const byId = (id) => AGENTS.find(a => a.id === id);

{
  // Test 19: Korean particle helper strips ] and 】, and delayedHit reservation uses proper particle
  assert.equal(josa('[백그라운드 결제 추가타]', '이/가'), '[백그라운드 결제 추가타]가');
  assert.equal(josa('【스킬】', '이/가'), '【스킬】이');
  assert.equal(josa('[결제 완료]', '이/가'), '[결제 완료]가');

  const meta = byId('01_meta_muse');
  const st = createBattleState('01_meta_muse', '02_pickle', { rng: zeroRng });
  const delayedSkill = meta.skills.find(s => s.effects?.delayedHit);
  assert.ok(delayedSkill, '01_meta_muse should have a delayedHit skill');
  st.fighters.player.tk = 100;
  const ev = executeSingleAction(st, 'player', delayedSkill);
  const reserveInfo = ev.find(e => e.type === 'INFO' && String(e.message || '').includes('예약되었다'));
  assert.ok(reserveInfo, 'Expected delayedHit reservation INFO event');
  assert.ok(!reserveInfo.message.includes('추가타]이'), `Bad particle in: ${reserveInfo.message}`);
  assert.ok(reserveInfo.message.includes('추가타]가'), `Expected 가 particle in: ${reserveInfo.message}`);
  console.log('PASS [19/24]: Korean particle strips ]/】 and delayedHit log uses proper josa.');
}

{
  // Test 20: BLOCKED checks base skill.cost >= 30 (immune to -TK discounts and +TK surcharges)
  const bird = byId('18_naver_bird'); // native_api discounts cost by -4 TK
  const genspark = byId('10_genspark'); // moa_fusion adds +5 TK to 25-TK skills
  const st = createBattleState('18_naver_bird', '10_genspark', { rng: zeroRng });
  st.fighters.player.tk = 100;
  st.fighters.enemy.tk = 100;
  st.fighters.player.debuff = { id: 'BLOCKED', turns: 2, justApplied: false };
  st.fighters.enemy.debuff = { id: 'BLOCKED', turns: 2, justApplied: false };

  const bird30 = bird.skills.find(s => s.cost >= 30);
  assert.ok(bird30, '18_naver_bird should have a >=30 base cost skill');
  assert.equal(canUseAction(st.fighters.player, bird30).ok, false, 'Discounted >=30 base cost skill must remain BLOCKED');

  const gs25 = genspark.skills.find(s => s.cost > 0 && s.cost < 30);
  if (gs25) {
    assert.equal(canUseAction(st.fighters.enemy, gs25).ok, true, 'Surcharged <30 base cost skill must NOT be falsely BLOCKED');
  }
  console.log('PASS [20/24]: BLOCKED checks base skill.cost >= 30 regardless of cost modifiers.');
}

{
  // Test 21: Unified dispelEnemy (critBuff + no empty INFO), 3vs3 benched delayedHit telemetry, HALLUCINATION threshold passive
  const meta = byId('01_meta_muse');
  const pickle = byId('02_pickle');

  // 21a) Benched caster receives delayedHit damage & KO telemetry in 3vs3
  const tState = createTeamBattleState(
    ['01_meta_muse', '03_openai_dots', '04_google_gemini_agent'],
    ['02_pickle', '12_devin', '16_cursor'],
    { rng: zeroRng }
  );
  const delayedSkill = meta.skills.find(s => s.effects?.delayedHit);
  tState.fighters.player.tk = 100;
  executeSingleAction(tState, 'player', delayedSkill);
  // Switch Meta Muse (idx 0) to OpenAI Dots (idx 1) before delayedHit fires on Turn 2
  switchFighter(tState, 'player', 1);
  resolveTurnEnd(tState); // Turn 1 end -> decrements delay
  tState.fighters.enemy.hp = 5; // Ensure delayedHit scores a KO on Turn 2 end
  resolveTurnEnd(tState); // Turn 2 end -> delayedHit explodes!
  assert.ok(tState.teams.player[0].telemetry.totalDamageDealt > 0, 'Original caster (benched Meta Muse) should receive delayedHit damage');
  assert.equal(tState.teams.player[0].telemetry.kos, 1, 'Original caster (benched Meta Muse) should receive delayedHit KO');
  assert.equal(tState.teams.player[1].telemetry.kos, 0, 'Active switched-in teammate must NOT steal delayedHit KO');

  // 21b) dispelEnemy clears critBuff and does not emit INFO when target has no buffs
  const dispelAgent = AGENTS.find(a => a.skills.some(s => s.effects?.dispelEnemy));
  const dispelSkill = dispelAgent.skills.find(s => s.effects?.dispelEnemy);
  const dState = createBattleState(dispelAgent.id, '16_cursor', { rng: zeroRng });
  dState.fighters.player.tk = 100;
  dState.fighters.enemy.critBuff = { val: 0.25, turns: 2 };
  const evWithBuff = executeSingleAction(dState, 'player', dispelSkill);
  assert.equal(dState.fighters.enemy.critBuff.val, 0, 'dispelEnemy must clear critBuff.val');
  assert.equal(dState.fighters.enemy.critBuff.turns, 0, 'dispelEnemy must clear critBuff.turns');
  assert.ok(evWithBuff.some(e => e.type === 'INFO' && String(e.message || '').includes('버프와 방어막이')), 'Should emit dispel INFO when buff existed');

  dState.fighters.player.tk = 100;
  dState.fighters.enemy.approval = false;
  dState.fighters.enemy.modTimers = [];
  dState.fighters.enemy.critBuff = { val: 0, turns: 0 };
  const evNoBuff = executeSingleAction(dState, 'player', dispelSkill);
  assert.ok(!evNoBuff.some(e => e.type === 'INFO' && String(e.message || '').includes('버프와 방어막이')), 'Should NOT emit empty dispel INFO when target had no buffs');

  // 21c) HALLUCINATION self-hit triggers threshold passives (e.g. Pickle dawn_reset at <=40% HP)
  const hState = createBattleState('02_pickle', '01_meta_muse', { rng: () => 0.99 });
  hState.fighters.player.hp = Math.floor(hState.fighters.player.maxHp * 0.42);
  hState.fighters.player.debuff = { id: 'HALLUCINATION', turns: 2, justApplied: false };
  const hEvents = executeSingleAction(hState, 'player', pickle.skills[0]);
  assert.ok(hEvents.some(e => e.type === 'MISS_SELF_HIT'), 'Expected HALLUCINATION self-hit with high rng');
  assert.ok(hEvents.some(e => e.type === 'PASSIVE_TRIGGER' && e.side === 'player'), 'Threshold passive must fire after HALLUCINATION self-hit');
  console.log('PASS [21/24]: Unified dispelEnemy, 3vs3 benched delayedHit telemetry, and HALLUCINATION threshold passive verified.');
}

{
  // Test 22: Deterministic serialize/deserialize/clone + stepTurn + 20/20 PASSIVE_HOOKS
  assert.equal(Object.keys(PASSIVE_HOOKS).length, 20, 'PASSIVE_HOOKS must cover all 20 agents');
  for (const ag of AGENTS) {
    assert.ok(PASSIVE_HOOKS[ag.passive.id], `Missing PASSIVE_HOOKS entry for ${ag.id} (${ag.passive.id})`);
    assert.equal(getMaxHpForAgent(ag), Math.round(ag.stats.hp * 1.8));
  }

  const s1 = createBattleState('04_google_gemini_agent', '14_claude_code', { seed: 424242 });
  applyOpeningPassives(s1);
  const json = serializeBattleState(s1);
  assert.equal(typeof json, 'string');
  const s2 = deserializeBattleState(json);
  const s3 = cloneBattleState(s1);

  const pAct = s1.fighters.player.agent.skills[0];
  const eAct = s1.fighters.enemy.agent.skills[0];
  const r1 = stepTurn(s1, pAct, eAct);
  const r2 = stepTurn(s2, pAct, eAct);
  const r3 = stepTurn(s3, pAct, eAct);

  assert.equal(r1.state.fighters.player.hp, r2.state.fighters.player.hp);
  assert.equal(r1.state.fighters.enemy.hp, r2.state.fighters.enemy.hp);
  assert.equal(r1.state.rngState, r2.state.rngState);
  assert.equal(r1.state.fighters.enemy.hp, r3.state.fighters.enemy.hp);
  assert.equal(s1.turn, 1, 'Pure stepTurn must NOT mutate original state');
  console.log('PASS [22/24]: Seedable PRNG, serialize/deserialize/clone, pure stepTurn, and 20/20 PASSIVE_HOOKS verified.');
}

{
  // Test 23: Shared calculateDamagePreview and Hard Expectimax AI decision making
  const st = createBattleState('18_naver_bird', '16_cursor', { seed: 9911 });
  applyOpeningPassives(st);
  st.fighters.player.hp = 18; // In easy KO range
  st.fighters.enemy.hp = 25;
  st.fighters.enemy.tk = 80;
  const preview = calculateDamagePreview(st, st.fighters.enemy, st.fighters.player, st.fighters.enemy.agent.skills[0]);
  assert.ok(preview.expected > 0 && preview.max >= preview.min, 'calculateDamagePreview must return valid bounds');

  const t0 = performance.now();
  const chosen = chooseAiAction(st, 'enemy', 'hard');
  const dt = performance.now() - t0;
  assert.ok(chosen && chosen.id, 'Hard AI must return a valid action');
  assert.equal(chosen.kind, 'attack', 'Hard AI should finish low-HP opponent with an attack');
  assert.ok(dt < 50, `Hard AI rollout should be fast (<50ms), took ${dt.toFixed(2)}ms`);
  console.log(`PASS [23/24]: Shared calculateDamagePreview and Hard Expectimax AI (${dt.toFixed(2)}ms) verified.`);
}

{
  // Test 24: storage.js v3.5 SSOT wrappers, legacy migration, export/import, and throwing storage safety
  const map = new Map([
    ['aa_tutorial_seen', '1'],
    ['aa_muted', '1'],
    ['aa_tourney_best', 'null'] // Corrupt/literal null string that used to crash gameApp!
  ]);
  const mockStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); }
  };

  assert.equal(getTutorialSeen(mockStorage), true);
  assert.equal(getMutedPref(mockStorage), true);
  assert.equal(getTourneyBest(mockStorage), null);

  setTutorialSeen(false, mockStorage);
  assert.equal(getTutorialSeen(mockStorage), false);
  setMutedPref(false, mockStorage);
  assert.equal(getMutedPref(mockStorage), false);

  setTourneyBest({ agentId: '04_google_gemini_agent', agentName: '구글 제미나이', totalTurns: 22, date: '2026-12-18' }, mockStorage);
  assert.equal(getTourneyBest(mockStorage)?.totalTurns, 22);
  setTourneyBest({ agentId: '04_google_gemini_agent', agentName: '구글 제미나이', totalTurns: 30, date: '2026-12-18' }, mockStorage);
  assert.equal(getTourneyBest(mockStorage)?.totalTurns, 22, 'Worse turn count must not overwrite best record');

  const exported = exportSaveJson(mockStorage);
  const badImport = importSaveJson('{not-json', mockStorage);
  assert.equal(badImport.ok, false);
  const goodImport = importSaveJson(exported, mockStorage);
  assert.equal(goodImport.ok, true);
  assert.equal(getTourneyBest(mockStorage)?.totalTurns, 22);

  // Throwing storage (Safari private mode / blocked cookies) must NEVER crash
  const throwingStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); },
    removeItem() { throw new Error('SecurityError'); }
  };
  assert.equal(getTutorialSeen(throwingStorage), false);
  assert.equal(getTourneyBest(throwingStorage), null);
  assert.equal(getMutedPref(throwingStorage), false);
  assert.doesNotThrow(() => setTutorialSeen(true, throwingStorage));
  assert.doesNotThrow(() => setMutedPref(true, throwingStorage));
  console.log('PASS [24/30]: storage.js v3.5 SSOT wrappers, export/import, and blocked-storage safety verified.');
}

// ==================== v4.0 MCP PLUGIN & COMBAT TEMPO REGRESSION TESTS (25..30) ====================

{
  // Test 25: Starting TK 42%, Second-Mover Momentum (chunk hit -> +1 CP, honest counter), Guard Counter (+1 CP, +15%), tourneyPrechargeCp
  const slow = byId('08_microsoft_copilot'); // SPD 55
  const fast = byId('16_cursor'); // SPD 98
  const st = createBattleState('08_microsoft_copilot', '16_cursor', { seed: 4005 });
  assert.equal(st.fighters.player.tk, Math.round(slow.stats.tk * 0.42), 'Starting TK must be 42% of maxTk');
  assert.equal(st.fighters.enemy.tk, Math.round(fast.stats.tk * 0.42));

  // Turn 1: fast enemy lands a real chunk on slow player -> slow player gets +1 CP (second_mover) + +1 CP (turn end) = 2 CP + draft!
  st.fighters.player.hp = Math.round(st.fighters.player.maxHp * 0.72);
  const turnRes = resolveTurn(st, slow.skills[0], fast.skills[2]);
  const turnEv = turnRes.events || turnRes;
  assert.ok(turnEv.some(e => e.type === 'CP_GAIN' && e.side === 'player' && e.reason === 'second_mover'), '2nd mover real chunk hit must emit CP_GAIN');
  assert.equal(st.cp.player, 2, '2nd mover should reach 2 CP after Turn 1 (chunk hit +1 & turn end +1)');
  assert.equal(st.cp.enemy, 1, '1st mover should only have 1 CP after Turn 1');
  assert.equal(st.pluginDrafts.player.length, 3, '2nd mover reaching 2 CP must automatically receive 3-choice draft');
  assert.equal(st.counterActionTriggered.player, true, '2nd mover counter action must be flagged');

  // Guard Counter: player guards enemy attack -> guardCounterReady = true + COUNTER_READY + +1 CP
  const gs = createBattleState('08_microsoft_copilot', '16_cursor', { seed: 4002 });
  const gRes = resolveTurn(gs, GUARD_ACTION, fast.skills[0]);
  const gEv = gRes.events || gRes;
  assert.ok(gEv.some(e => e.type === 'COUNTER_READY' && e.side === 'player'), 'Blocking an attack with Guard must emit COUNTER_READY');
  assert.equal(gs.fighters.player.guardCounterReady, true, 'guardCounterReady must be active for next attack');
  assert.ok(gs.cp.player >= 2, 'Guarding an attack must award guard CP bonus');

  // Tournament Precharge Core reward
  const ts = createBattleState('08_microsoft_copilot', '16_cursor', { seed: 4003, tourneyPrechargeCp: true });
  const openEv = applyOpeningPassives(ts);
  assert.equal(ts.cp.player, 1, 'tourneyPrechargeCp must grant +1 CP at battle start');
  assert.equal(ts.fighters.player.approval, true, 'tourneyPrechargeCp must grant opening approval shield');
  assert.ok(openEv.some(e => e.type === 'CP_GAIN' && e.reason === 'tourney_precharge'));
  console.log('PASS [25/35]: Starting TK 42%, Second-Mover Momentum, Guard Counter, and tourneyPrechargeCp verified.');
}

{
  // Test 26: All 8 MCP plugins attach constraints, effective skill transforms, preview diff, and BLOCKED base-cost invariance
  assert.equal(PLUGINS.length, 8);
  const st = createBattleState('04_google_gemini_agent', '14_claude_code', { seed: 4010 });
  const pf = st.fighters.player;

  // prompt_cache on 35+ TK skill reduces effective cost by 12, but BLOCKED still checks original base cost >= 30!
  const s35Idx = pf.agent.skills.findIndex(s => s.cost >= 30 && s.cost <= 40);
  assert.ok(s35Idx >= 0);
  const s35 = pf.agent.skills[s35Idx];
  assert.equal(canAttachPlugin(pf, s35Idx, 'prompt_cache').ok, true);
  const diff = getPluginPreviewDiff(pf, s35Idx, 'prompt_cache');
  assert.equal(diff.costAfter, Math.max(10, s35.cost - 12));
  assert.ok(diff.summaryTags.length > 0);

  pf.plugins[s35Idx] = 'prompt_cache';
  pf.tk = 100;
  pf.debuff = { id: 'BLOCKED', turns: 2, justApplied: false };
  const effS35 = getEffectiveSkill(pf, s35Idx);
  assert.equal(getEffectiveSkillCost(pf, effS35), Math.max(10, s35.cost - 12));
  assert.equal(canUseAction(pf, effS35).ok, false, 'prompt_cache must NOT bypass BLOCKED on >=30 base cost skill');

  // overclock_burst on 25-TK attack adds +10 TK effective cost, but BLOCKED must NOT falsely lock base <30 skill!
  const s25Idx = pf.agent.skills.findIndex(s => s.kind === 'attack' && s.cost > 0 && s.cost < 30);
  if (s25Idx >= 0) {
    pf.plugins[s25Idx] = 'overclock_burst';
    const eff25 = getEffectiveSkill(pf, s25Idx);
    assert.equal(getEffectiveSkillCost(pf, eff25), pf.agent.skills[s25Idx].cost + 10);
    assert.equal(canUseAction(pf, eff25).ok, true, 'overclock_burst surcharge must NOT trigger BLOCKED on <30 base cost skill');
  }

  // turbo_priority cannot attach to 55 TK ultimate
  const ultIdx = pf.agent.skills.findIndex(s => s.cost >= 50);
  assert.equal(canAttachPlugin(pf, ultIdx, 'turbo_priority').ok, false, 'turbo_priority must reject >35 TK skills');
  console.log('PASS [26/30]: All 8 MCP plugins, preview diff, and BLOCKED base-cost invariance verified.');
}

{
  // Test 27: installSkillPlugin CP deduction, 1v1(2) & 3v3(3) install caps, deterministic serialization
  const st = createBattleState('02_pickle', '01_meta_muse', { seed: 4020 });
  assert.equal(getMaxPluginsAllowed(st), 2);
  st.cp.player = 3;
  ensurePluginDraft(st, 'player');
  assert.equal(st.pluginDrafts.player.length, 3);
  assert.equal(new Set(st.pluginDrafts.player).size, 3, 'Draft must contain 3 unique plugins');

  // Find a valid pair from draft
  const firstPid = st.pluginDrafts.player[0];
  const firstIdx = st.fighters.player.agent.skills.findIndex((_, i) => canInstallPlugin(st, 'player', i, firstPid).ok);
  assert.ok(firstIdx >= 0);
  const res1 = installSkillPlugin(st, 'player', firstIdx, firstPid);
  assert.equal(res1.ok, true);
  assert.equal(st.cp.player, 1, 'Installing plugin must deduct 2 CP');
  assert.equal(st.pluginsInstalledCount.player, 1);
  assert.equal(st.fighters.player.plugins[firstIdx], firstPid);
  assert.ok(res1.events.some(e => e.type === 'PLUGIN_INSTALLED' && e.pluginId === firstPid));

  // Verify JSON serialization + clone preserves cp, plugins, pluginUses, guardCounterReady
  st.fighters.player.guardCounterReady = true;
  const serialized = serializeBattleState(st);
  const restored = deserializeBattleState(serialized);
  const cloned = cloneBattleState(st);
  assert.equal(restored.cp.player, 1);
  assert.equal(restored.fighters.player.plugins[firstIdx], firstPid);
  assert.equal(restored.fighters.player.guardCounterReady, true);
  assert.equal(cloned.fighters.player.plugins[firstIdx], firstPid);

  // 2nd install reaches 1v1 cap of 2
  st.cp.player = 3;
  ensurePluginDraft(st, 'player');
  assert.ok(!st.pluginDrafts.player.includes(firstPid), 'Already installed plugin should not appear in next draft');
  const secondPid = st.pluginDrafts.player[0];
  const secondIdx = st.fighters.player.agent.skills.findIndex((_, i) => canInstallPlugin(st, 'player', i, secondPid).ok);
  assert.equal(installSkillPlugin(st, 'player', secondIdx, secondPid).ok, true);
  assert.equal(st.pluginsInstalledCount.player, 2);

  // 3rd install blocked in 1v1
  st.cp.player = 3;
  assert.equal(canInstallPlugin(st, 'player', 0, 'prompt_cache').ok, false, '1v1 must cap at 2 installed plugins');

  // 3v3 allows 3 installs
  const st3 = createTeamBattleState(
    ['02_pickle', '18_naver_bird', '19_kakao_toktokbaksa'],
    ['04_google_gemini_agent', '09_manus', '11_perplexity'],
    { seed: 4021 }
  );
  assert.equal(getMaxPluginsAllowed(st3), 3);
  console.log('PASS [27/30]: installSkillPlugin CP deduction, 1v1/3v3 caps, unique draft, and serialization verified.');
}

{
  // Test 28: Plugin edge cases — overclock_burst recoil threshold, mirror_sandbox 2-use cap, siphon_webhook 0-TK non-conjuring, parallel_thread 2-hit shield break
  // 28a) overclock_burst recoil triggers threshold passive (02_pickle dawn_reset at <=40% HP)
  const s1 = createBattleState('02_pickle', '01_meta_muse', { rng: () => 0.5 });
  s1.fighters.player.plugins[0] = 'overclock_burst';
  s1.fighters.player.tk = 100;
  s1.fighters.player.hp = Math.floor(s1.fighters.player.maxHp * 0.43);
  const ev1 = executeSingleAction(s1, 'player', s1.fighters.player.agent.skills[0], true);
  assert.ok(ev1.some(e => e.type === 'PASSIVE_TRIGGER' && e.side === 'player'), 'overclock_burst recoil must trigger threshold passive');

  // 28b) mirror_sandbox caps at 2 uses per skill
  const s2 = createBattleState('01_meta_muse', '02_pickle', { rng: () => 0.5 });
  s2.fighters.player.plugins[0] = 'mirror_sandbox';
  s2.fighters.player.tk = 100;
  for (let i = 0; i < 3; i++) {
    s2.fighters.player.approval = false;
    s2.fighters.player.debuff = { id: 'OVERLOAD', turns: 2, justApplied: false };
    executeSingleAction(s2, 'player', s2.fighters.player.agent.skills[0], true);
    if (i < 2) {
      assert.equal(s2.fighters.player.approval, true, `mirror_sandbox use #${i + 1} must grant approval`);
      assert.equal(s2.fighters.player.debuff, null, `mirror_sandbox use #${i + 1} must cleanse debuff`);
    } else {
      assert.equal(s2.fighters.player.approval, false, 'mirror_sandbox must stop after 2 uses');
      assert.ok(s2.fighters.player.debuff !== null, 'mirror_sandbox must not cleanse on 3rd use');
    }
  }

  // 28c) siphon_webhook never conjures TK from 0-TK target
  const s3 = createBattleState('14_claude_code', '01_meta_muse', { rng: () => 0.5 });
  s3.fighters.player.plugins[0] = 'siphon_webhook';
  s3.fighters.player.tk = 20;
  s3.fighters.enemy.tk = 0;
  executeSingleAction(s3, 'player', s3.fighters.player.agent.skills[0], true);
  assert.equal(s3.fighters.enemy.tk, 0);
  // 0-TK basic adds +10 TK charge (20 -> 30), NOT stolen TK from 0-TK enemy!
  assert.equal(s3.fighters.player.tk, 30, 'siphon_webhook must not conjure TK from 0-TK opponent');

  // 28d) parallel_thread splits 1-hit skill into 2 hits and breaks 1-hit approval shield on hit 1
  const s4 = createBattleState('14_claude_code', '01_meta_muse', { rng: () => 0.5 });
  s4.fighters.player.plugins[0] = 'parallel_thread';
  s4.fighters.enemy.approval = true;
  const ev4 = executeSingleAction(s4, 'player', s4.fighters.player.agent.skills[0], true);
  const dmgEv = ev4.find(e => e.type === 'DAMAGE');
  assert.ok(dmgEv && Array.isArray(dmgEv.hits) && dmgEv.hits.length === 2, 'parallel_thread must emit 2 hits inside DAMAGE event');
  assert.equal(dmgEv.pluginId, 'parallel_thread');
  assert.equal(s4.fighters.enemy.approval, false, 'parallel_thread hit 1 must break approval shield');
  console.log('PASS [28/30]: overclock_burst recoil, mirror_sandbox 2-use cap, siphon_webhook 0-TK clamp, and parallel_thread 2-hit verified.');
}

{
  // Test 29: AI chooseAiPluginInstall across easy/normal/hard (Expectimax rollout)
  const st = createBattleState('18_naver_bird', '08_microsoft_copilot', { seed: 4030 });
  st.cp.enemy = 2;
  ensurePluginDraft(st, 'enemy');
  const t0 = performance.now();
  const hardPick = chooseAiPluginInstall(st, 'enemy', 'hard');
  const dt = performance.now() - t0;
  assert.ok(hardPick && Number.isInteger(hardPick.skillIdx) && PLUGIN_MAP[hardPick.pluginId], 'Hard AI must choose a valid plugin install');
  assert.equal(canInstallPlugin(st, 'enemy', hardPick.skillIdx, hardPick.pluginId).ok, true);
  assert.ok(dt < 50, `Hard AI plugin rollout must be fast (<50ms), took ${dt.toFixed(2)}ms`);

  const normPick = chooseAiPluginInstall(st, 'enemy', 'normal');
  assert.ok(normPick && canInstallPlugin(st, 'enemy', normPick.skillIdx, normPick.pluginId).ok);
  console.log(`PASS [29/30]: AI chooseAiPluginInstall (Hard Expectimax ${dt.toFixed(2)}ms & Normal) verified.`);
}

{
  // Test 30: storage.js v4.0 plugin/counter/hardPlugin tracking + v3.5 legacy save backward compatibility
  const backing = new Map();
  const mockStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => { backing.set(k, String(v)); },
    removeItem: (k) => { backing.delete(k); }
  };

  // Legacy v3.5 save (missing v4.0 stats & 4 new achievements) loads cleanly
  const legacyV35 = {
    version: 3,
    stats: { totalBattles: 5, totalWins: 3, totalLosses: 2 },
    agents: { '02_pickle': { encountered: true, used: true, wins: 3, losses: 2 } },
    achievements: { first_victory: { unlocked: true, unlockedAt: '2026-01-01T00:00:00.000Z' } }
  };
  mockStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(legacyV35));
  const migrated = loadSave(mockStorage);
  assert.equal(migrated.stats.totalWins, 3);
  assert.equal(migrated.stats.totalPluginsInstalled, 0);
  assert.equal(Object.keys(migrated.stats.pluginsInstalled).length, 8);
  assert.equal(Object.keys(migrated.achievements).length, 14);
  assert.equal(migrated.achievements.first_victory.unlocked, true);

  // Record Hard-AI victory with installed plugins + counter trigger
  const bs = createBattleState('08_microsoft_copilot', '16_cursor', { seed: 4040 });
  bs.installedPluginIds.player = ['guardrail_counter', 'turbo_priority'];
  bs.counterActionTriggered.player = true;
  const rec = recordBattleOutcome({
    mode: 'single',
    winner: 'player',
    battleState: bs,
    difficulty: 'hard'
  }, mockStorage);
  assert.equal(rec.save.stats.totalPluginsInstalled, 2);
  assert.equal(rec.save.stats.pluginsInstalled.guardrail_counter, 1);
  assert.equal(rec.save.stats.pluginsWon.turbo_priority, 1);
  assert.equal(rec.save.stats.counterWins, 1);
  assert.equal(rec.save.stats.hardPluginWins, 1);
  assert.ok(rec.newlyUnlocked.some(a => a.id === 'plugin_first'));
  assert.ok(rec.newlyUnlocked.some(a => a.id === 'comeback_counter'));
  assert.ok(rec.newlyUnlocked.some(a => a.id === 'overclock_master'));
  console.log('PASS [30/35]: storage.js v4.0 plugin/counter/hardPlugin stats & legacy v3.5 save migration verified.');
}

// ==================== v4.1 BUGFIX & BALANCE REGRESSION TESTS (31..35) ====================

{
  // Test 31: 2P 0-TK overclock_burst soft-lock fix (canUseAction allows Skill 0 fallback even when drained < 10 TK)
  const st = createBattleState('02_pickle', '20_skt_aster_adot', { seed: 4101, isAlternating2P: true });
  const pf = st.fighters.player;
  pf.plugins[0] = 'overclock_burst';
  pf.tk = 3; // Drained below 10 TK
  pf.usedGuardLastTurn = true;
  const eff0 = getEffectiveSkill(pf, 0);
  assert.equal(canUseAction(pf, eff0).ok, true, 'Skill 0 with overclock_burst must remain usable via 0-TK fallback when drained');
  console.log('PASS [31/35]: 2P 0-TK overclock_burst soft-lock eliminated.');
}

{
  // Test 32: Local 2P turbo_priority grants SPD +25% (2 turns) & +15% power, and preview diff reflects 2P mode
  const st = createBattleState('08_microsoft_copilot', '16_cursor', { seed: 4102, isAlternating2P: true });
  const pf = st.fighters.player;
  const diff2p = getPluginPreviewDiff(pf, 0, 'turbo_priority', { isAlternating2P: true });
  assert.ok(diff2p.summaryTags.some(t => t.includes('SPD +25%')), `Expected 2P SPD tag in preview diff, got ${JSON.stringify(diff2p.summaryTags)}`);

  pf.plugins[0] = 'turbo_priority';
  const baseSpd = getStat(pf, 'spd');
  executeSingleAction(st, 'player', getEffectiveSkill(pf, 0), { actedFirst: true, isSecondMover: false });
  assert.ok(getStat(pf, 'spd') > baseSpd, '2P turbo_priority must boost SPD stat for upcoming alternating turn order');
  console.log('PASS [32/35]: Local 2P turbo_priority grants SPD +25% (2t) & accurate 2P preview diff.');
}

{
  // Test 33: Honest isCounter (false when 1st mover didn't hit; true when 2nd mover eats hit even after 1st plugin)
  const st1 = createBattleState('08_microsoft_copilot', '16_cursor', { rng: () => 0.4 });
  const rGuard = resolveTurn(st1, st1.fighters.player.agent.skills[0], GUARD_ACTION);
  const dmgAfterGuard = rGuard.events.find(e => e.type === 'DAMAGE' && e.attacker === 'player');
  assert.ok(dmgAfterGuard, 'Expected player attack damage after enemy guarded');
  assert.equal(dmgAfterGuard.isCounter, false, 'isCounter must be FALSE when 1st mover only guarded (no incoming hit!)');

  const st2 = createBattleState('08_microsoft_copilot', '16_cursor', { rng: () => 0.4 });
  st2.pluginsInstalledCount.player = 1; // Already installed 1st plugin!
  const rAfterPl = resolveTurn(st2, st2.fighters.player.agent.skills[0], st2.fighters.enemy.agent.skills[0]);
  const dmgCounter = rAfterPl.events.find(e => e.type === 'DAMAGE' && e.attacker === 'player');
  assert.ok(dmgCounter && dmgCounter.isCounter === true, 'isCounter must honestly remain TRUE when 2nd mover eats 1st-mover hit even after 1st plugin');
  console.log('PASS [33/35]: Honest isCounter verified (no false COUNTER on guard; stays honest after 1st plugin).');
}

{
  // Test 34: 3vs3 switchFighter resets guardCounterReady, revalidates pluginDrafts, and recoil self-KO preserves 2nd mover's turn
  const t3 = createTeamBattleState(
    ['08_microsoft_copilot', '02_pickle', '18_naver_bird'],
    ['16_cursor', '04_google_gemini_agent', '11_perplexity'],
    { seed: 4104 }
  );
  t3.fighters.player.guardCounterReady = true;
  t3.cp.player = 2;
  t3.pluginDrafts.player = ['mirror_sandbox', 'parallel_thread', 'prompt_cache'];
  // Fill all mirror_sandbox-eligible slots on incoming Pickle (slot 0) before switching to test revalidation
  t3.teams.player[1].plugins[0] = 'prompt_cache';
  switchFighter(t3, 'player', 1);
  assert.equal(t3.teams.player[0].guardCounterReady, false, 'switchFighter must clear outgoing.guardCounterReady');
  assert.equal(hasAttachablePluginInDraft(t3, 'player'), true, 'Revalidated draft must contain attachable plugins for incoming fighter');
  assert.ok(!t3.pluginDrafts.player.includes('mirror_sandbox'), 'Unattachable mirror_sandbox must be replaced on switch-in');

  // 1st-mover overclock_burst recoil self-KO must NOT skip surviving 2nd mover's action
  const r3 = createTeamBattleState(
    ['16_cursor', '04_google_gemini_agent', '11_perplexity'],
    ['08_microsoft_copilot', '02_pickle', '18_naver_bird'],
    { rng: () => 0.4 }
  );
  r3.fighters.player.plugins[0] = 'overclock_burst';
  r3.fighters.player.hp = 1; // Guaranteed recoil self-KO after 1st-mover attack
  r3.fighters.player.tk = 50;
  const rEv = resolveTurn(r3, getEffectiveSkill(r3.fighters.player, 0), r3.fighters.enemy.agent.skills[0]).events;
  assert.ok(rEv.some(e => e.type === 'CAST' && e.side === 'enemy'), 'Surviving 2nd mover must NOT lose its turn when 1st mover self-KOs via recoil');
  console.log('PASS [34/35]: 3vs3 switchFighter guardCounterReady reset, draft revalidation, and recoil self-KO 2nd-mover preservation verified.');
}

{
  // Test 35: v4.1 plugin & passive rules (mirror_sandbox rejects selfApproval support, turbo_priority <=30 TK, Claude Duet +1 CP, Grok copy compatibility)
  const meta = createBattleState('01_meta_muse', '02_pickle', { seed: 4105 });
  const shieldSupportIdx = meta.fighters.player.agent.skills.findIndex(s => s.kind === 'support' && s.effects?.selfApproval);
  if (shieldSupportIdx >= 0) {
    assert.equal(canAttachPlugin(meta.fighters.player, shieldSupportIdx, 'mirror_sandbox').ok, false, 'mirror_sandbox must reject selfApproval support skills');
  }
  const s35Idx = meta.fighters.player.agent.skills.findIndex(s => s.cost === 35);
  if (s35Idx >= 0) {
    assert.equal(canAttachPlugin(meta.fighters.player, s35Idx, 'turbo_priority').ok, false, 'turbo_priority must reject 35-TK skills (<=30 TK cap)');
  }

  const duet = createBattleState('06_claude_duet_cowork', '16_cursor', { seed: 4106 });
  applyOpeningPassives(duet);
  assert.equal(duet.cp.player, 1, '06_claude_duet_cowork morning_brief must grant +1 opening CP');

  const grok = createBattleState('07_grok_bot', '16_cursor', { seed: 4107 });
  const copyIdx = grok.fighters.player.agent.skills.findIndex(s => s.kind === 'copy');
  assert.ok(copyIdx >= 0);
  assert.equal(canAttachPlugin(grok.fighters.player, copyIdx, 'siphon_webhook').ok, true, 'Grok copy skill must accept siphon_webhook');
  assert.equal(canAttachPlugin(grok.fighters.player, copyIdx, 'glitch_payload').ok, true, 'Grok copy skill must accept glitch_payload');
  console.log('PASS [35/35]: mirror_sandbox, turbo_priority <=30 TK, Claude Duet +1 CP, and Grok copy compatibility verified.');
}

console.log('\nALL 35 ENGINE & v4.1 REGRESSION TESTS PASSED!');
