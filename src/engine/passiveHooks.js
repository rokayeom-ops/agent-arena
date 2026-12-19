import { STATUSES } from '../data/types.js';
import { josa } from '../data/korean.js';
import { MAX_CP } from '../data/plugins.js';

/**
 * Declarative Passive Hook Registry for all 20 AGENT ARENA agents.
 *
 * Supported hook lifecycle points:
 * - onBattleStart({ state, fighter, opponent, side, events })
 * - onSwitchIn({ state, incoming, opponent, side, events })
 * - onSwitchOut({ state, outgoing, incoming, side, events }) -> optional string note
 * - onTurnOrderPriority({ state, fighter, action }) -> { bonus: number, label: string } | null
 * - onSkillCost({ fighter, skill, cost }) -> number
 * - onAccuracyCheck({ state, actor, target, skill, role }) -> { sureHit?: boolean, hitChanceDelta?: number }
 * - onDamageCalc({ state, actor, target, skill, hits, actedFirst, targetHasBuff, basePower, atkStat, defStat, critChance }) -> partial overrides
 * - onCritCheck({ state, actor, target, skill, isCrit }) -> boolean
 * - onIncomingDamage({ state, target, attackType, dmg, isDelayed }) -> number
 * - onPostAttack({ state, actor, target, side, oppSide, atkStat, defStat, typeMult, events, checkThresholdPassives })
 * - onPostHitTaken({ state, actor, target, side, oppSide, events })
 * - onReceiveStatus({ state, target, debuffId, chance, duration, phase, events })
 *     phase: 'immune' | 'chance' | 'block' | 'duration'
 * - onThreshold({ state, fighter, events })
 * - onTurnEnd({ state, fighter, side, events })
 * - onBenchTurnEnd({ state, fighter, side })
 */

function triggerNationalSeontok({ fighter, opponent, side, events }) {
  if (fighter.enteredOnce) return;
  fighter.enteredOnce = true;
  if (!opponent || opponent.hp <= 0) return;
  const dmg = Math.max(4, Math.round(opponent.hp * 0.08));
  opponent.hp = Math.max(1, opponent.hp - dmg);
  fighter.telemetry.totalDamageDealt += dmg;
  fighter.telemetry.maxSingleHit = Math.max(fighter.telemetry.maxSingleHit, dmg);
  events.push({
    type: 'PASSIVE_TRIGGER',
    side,
    target: opponent.side,
    name: fighter.agent.passive.name,
    message: `${fighter.agent.name}의 [${fighter.agent.passive.name}] 발동! ${opponent.agent.name}에게 선제 알림 피해 -${dmg}!`,
    damage: dmg,
    vfx: 'SHOCKWAVE',
    vfxType: fighter.agent.type
  });
}

export const PASSIVE_HOOKS = {
  // 01. Meta Muse
  muse_vm: {
    onReceiveStatus({ target, debuffId, phase, events }) {
      if (phase === 'block' && !target.flags.museVmUsed) {
        target.flags.museVmUsed = true;
        events.push({
          type: 'PASSIVE_TRIGGER',
          side: target.side,
          name: target.agent.passive.name,
          message: `${target.agent.name}의 [Muse Secure VM]이 ${josa(STATUSES[debuffId].name, '을/를')} 차단했다!`
        });
        return { blocked: true };
      }
      return null;
    }
  },

  // 02. Pickle
  dawn_reset: {
    onThreshold({ fighter, events }) {
      if (fighter.hp <= 0 || fighter.flags.pickleResetUsed) return;
      if (fighter.hp / fighter.maxHp <= 0.40) {
        fighter.flags.pickleResetUsed = true;
        const gained = fighter.maxTk - fighter.tk;
        fighter.tk = fighter.maxTk;
        const heal = Math.round(fighter.maxHp * 0.08);
        const actualHeal = Math.min(heal, fighter.maxHp - fighter.hp);
        fighter.hp += actualHeal;
        events.push({
          type: 'PASSIVE_TRIGGER',
          side: fighter.side,
          name: fighter.agent.passive.name,
          tkDelta: gained,
          message: `⏰ ${fighter.agent.name}의 [새벽 4시 초기화] 발동! 토큰 100% 충전${actualHeal > 0 ? ` + HP +${actualHeal} 복구` : ''}!`
        });
      }
    }
  },

  // 03. OpenAI Dots
  always_on: {
    onTurnEnd({ fighter, side, events }) {
      if (fighter.hp <= 0) return;
      const heal = Math.max(3, Math.round(fighter.maxHp * 0.03));
      const actualHp = Math.min(heal, fighter.maxHp - fighter.hp);
      fighter.hp += actualHp;
      fighter.tk = Math.min(fighter.maxTk, fighter.tk + 5);
      if (actualHp > 0) {
        events.push({
          type: 'HEAL',
          side,
          amount: actualHp,
          message: `☁️ ${fighter.agent.name} [Always-On] +${actualHp} HP, +5 TK!`
        });
      }
    },
    onBenchTurnEnd({ fighter }) {
      if (fighter.hp <= 0) return;
      fighter.hp = Math.min(fighter.maxHp, fighter.hp + Math.round(fighter.maxHp * 0.05));
      fighter.tk = Math.min(fighter.maxTk, fighter.tk + 5);
    }
  },

  // 04. Google Gemini
  world_model: {
    onIncomingDamage({ target, attackType, dmg }) {
      if (target.lastHitType && target.lastHitType === attackType) {
        return dmg * 0.75;
      }
      return dmg;
    }
  },

  // 05. Apple Intelligence
  private_cloud: {
    onReceiveStatus({ phase, chance, duration }) {
      if (phase === 'chance') return { chance: chance * 0.65 };
      if (phase === 'duration') return { duration: Math.max(1, duration - 1) };
      return null;
    }
  },

  // 06. Claude Duet & Cowork
  morning_brief: {
    onBattleStart({ state, fighter, side, events }) {
      if (fighter.enteredOnce) return;
      if (!state.cp) state.cp = { player: 0, enemy: 0 };
      const prevCp = state.cp[side] || 0;
      const nextCp = Math.min(MAX_CP, prevCp + 1);
      const gained = nextCp - prevCp;
      state.cp[side] = nextCp;
      if (gained > 0) {
        events.push({
          type: 'CP_GAIN',
          side,
          amount: gained,
          cp: nextCp,
          reason: 'morning_brief',
          message: `☀️ ${fighter.agent.name}의 [모닝 브리핑] 발동! 개전 +1 CP (${nextCp}/${MAX_CP}) 확보!`
        });
      }
    },
    onTurnOrderPriority({ state }) {
      if (state.turn === 1) {
        return { bonus: 10, label: '☀️ 모닝 브리핑 선공' };
      }
      return null;
    },
    onDamageCalc({ state, atkStat }) {
      if (state.turn % 2 === 1) {
        return { atkStat: Math.round(atkStat * 1.10) };
      }
      return null;
    }
  },

  // 07. xAI Grok Bot
  multibot_relay: {
    onPostAttack({ actor, target, side, oppSide, atkStat, defStat, typeMult, events, checkThresholdPassives }) {
      if (target.hp > 0 && actor.attackCount % 2 === 0) {
        const bonusDmg = Math.max(4, Math.round(21 * (atkStat / defStat) * 0.36 * typeMult));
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
    }
  },

  // 08. Microsoft Copilot
  enterprise_gov: {
    onCritCheck() {
      return false;
    }
  },

  // 09. Manus
  wide_research: {
    onDamageCalc({ actor, hits, basePower }) {
      if (hits > 1 || actor.nextBoost > 1.0) {
        return { basePower: basePower * 1.15 };
      }
      return null;
    }
  },

  // 10. Genspark
  moa_fusion: {
    onSkillCost({ cost }) {
      return cost > 0 ? cost + 5 : cost;
    },
    onDamageCalc({ basePower }) {
      return { basePower: basePower * 1.12 };
    }
  },

  // 11. Perplexity
  citation_shield: {
    onReceiveStatus({ target, debuffId, phase, events }) {
      if (phase === 'immune' && debuffId === 'HALLUCINATION') {
        events.push({
          type: 'INFO',
          side: target.side,
          message: `${target.agent.name}의 [출처 검증]으로 환각을 무효화했다!`
        });
        return { immune: true };
      }
      return null;
    },
    onDamageCalc({ targetHasBuff, basePower }) {
      if (!targetHasBuff) {
        return { basePower: basePower * 1.09 };
      }
      return null;
    }
  },

  // 12. Devin 2.0
  auto_pipeline: {
    onTurnEnd({ fighter }) {
      if (fighter.hp > 0 && fighter.devinAtkBonus < 25) {
        fighter.devinAtkBonus = Math.min(25, fighter.devinAtkBonus + 5);
      }
    }
  },

  // 13. OpenAI Codex
  parallel_container: {
    onDamageCalc({ actedFirst, critChance }) {
      if (actedFirst) {
        return { critChance: critChance + 0.20 };
      }
      return null;
    }
  },

  // 14. Claude Code
  arch_insight: {
    onDamageCalc({ defStat }) {
      return { defStat: Math.max(10, Math.round(defStat * 0.89)) };
    }
  },

  // 15. GitHub Copilot
  gh_actions_async: {
    onThreshold({ fighter, events }) {
      if (fighter.hp <= 0 || fighter.flags.ghAsyncUsed) return;
      if (fighter.hp / fighter.maxHp <= 0.50) {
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
    },
    onSwitchOut({ outgoing, incoming }) {
      if (outgoing.hp > 0 && (outgoing.flags.ghTagGiftCount || 0) < 2) {
        outgoing.flags.ghTagGiftCount = (outgoing.flags.ghTagGiftCount || 0) + 1;
        incoming.tk = Math.min(incoming.maxTk, incoming.tk + 20);
        incoming.approval = true;
        return ` (⚙️ GitHub Actions로 +20 TK & 🛡️ 승인 대기 전달! ${outgoing.flags.ghTagGiftCount}/2)`;
      }
      return '';
    }
  },

  // 16. Cursor
  cursor_worktree: {
    onAccuracyCheck({ state, role }) {
      if (role === 'defender' && state.turn <= 2) {
        return { hitChanceDelta: -0.20 };
      }
      return null;
    }
  },

  // 17. OpenClaw
  self_hosted: {
    onIncomingDamage({ attackType, dmg }) {
      if (attackType === 'CLOUD' || attackType === 'LIFE') {
        return dmg * 0.85;
      }
      return dmg;
    }
  },

  // 18. Naver Bird
  native_api: {
    onSkillCost({ cost }) {
      return cost > 0 ? Math.max(0, cost - 4) : cost;
    }
  },

  // 19. Kakao Toktokbaksa
  national_seontok: {
    onBattleStart({ fighter, opponent, side, events }) {
      triggerNationalSeontok({ fighter, opponent, side, events });
    },
    onSwitchIn({ incoming, opponent, side, events }) {
      triggerNationalSeontok({ fighter: incoming, opponent, side, events });
    }
  },

  // 20. SKT A. & Aster
  call_summary_drain: {
    onPostHitTaken({ actor, target, oppSide, events }) {
      const stolen = Math.min(6, actor.tk);
      if (stolen > 0) {
        actor.tk -= stolen;
        target.tk = Math.min(target.maxTk, target.tk + stolen);
        events.push({
          type: 'PASSIVE_TRIGGER',
          side: oppSide,
          name: target.agent.passive.name,
          tkDelta: stolen,
          message: `📞 ${target.agent.name}의 [통화 녹음]으로 +${stolen} TK 흡수!`
        });
      }
    }
  }
};

export function getPassiveHook(fighter) {
  const pid = fighter?.agent?.passive?.id;
  return pid ? (PASSIVE_HOOKS[pid] || null) : null;
}
