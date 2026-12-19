export const MAX_CP = 3;
export const PLUGIN_INSTALL_COST = 2;
export const MAX_PLUGINS_1V1 = 2;
export const MAX_PLUGINS_3V3 = 3;

export const GLITCH_TYPE_STATUS = {
  LIFE: 'HALLUCINATION',
  ORACLE: 'RATE_LIMIT',
  CODE: 'OVERLOAD',
  CLOUD: 'RATE_LIMIT',
  LOCAL: 'BLOCKED'
};

export const PLUGINS = [
  {
    id: 'turbo_priority',
    name: '인터럽트 훅',
    badge: '⚡선제',
    icon: '⚡',
    color: '#facc15',
    glow: '#fef08a',
    hex: 0xfacc15,
    theme: '스트리밍 프리엠션 & 저지연 엣지 추론',
    desc: '우선도 +1 부여 (기존 선제기는 위력 +6% · 2P는 SPD +25% 2턴 & +15%)',
    ruleText: '공격/복제 스킬 (기본 30 TK 이하)',
    canAttach: (skill) => Boolean(skill && (skill.kind === 'attack' || skill.kind === 'copy') && (skill.cost || 0) <= 30),
    failReason: (skill) => {
      if (!skill || (skill.kind !== 'attack' && skill.kind !== 'copy')) return '공격/복제 스킬만 장착 가능';
      return '기본 30 TK 이하 스킬만 장착 가능';
    },
    effects: { priorityAdd: 1, powerPct: 0, alreadyPriorityPowerPct: 6 }
  },
  {
    id: 'parallel_thread',
    name: '멀티스레드 분할',
    badge: '🔁2연타',
    icon: '🔁',
    color: '#38bdf8',
    glow: '#bae6fd',
    hex: 0x38bdf8,
    theme: '병렬 서브에이전트 팬아웃 실행',
    desc: '2연타(타당 56% = 총 112%) 변환 · 2타째 치명 +15%p · 실드 1타 파괴',
    ruleText: '단일 타격 공격 스킬 (1타)',
    canAttach: (skill) => Boolean(skill && skill.kind === 'attack' && (skill.hits || 1) === 1),
    failReason: (skill) => {
      if (!skill || skill.kind !== 'attack') return '공격 스킬만 장착 가능';
      return '이미 다단히트 스킬';
    },
    effects: { hits: 2, perHitPowerMult: 0.56, secondHitCritBonus: 0.15 }
  },
  {
    id: 'prompt_cache',
    name: '프롬프트 캐시',
    badge: '🔋압축',
    icon: '🔋',
    color: '#34d399',
    glow: '#a7f3d0',
    hex: 0x34d399,
    theme: 'KV-Cache 프리픽스 재사용',
    desc: '유료 스킬(20 TK↑) 소모 -12 TK(최소 10) / 0 TK 기본기 충전 +12 TK + 위력 +18%',
    ruleText: '모든 스킬 (1~4번)',
    canAttach: (skill) => Boolean(skill && skill.kind !== 'guard' && skill.kind !== 'switch'),
    failReason: () => '장착 불가 스킬',
    effects: { costReduce: 12, minPaidCost: 10, paidThreshold: 20, freeBonusTk: 12, powerPct: 18 }
  },
  {
    id: 'guardrail_counter',
    name: '리액티브 카운터',
    badge: '🛡️반격',
    icon: '🛡️',
    color: '#60a5fa',
    glow: '#bfdbfe',
    hex: 0x60a5fa,
    theme: '가드레일 인터셉트 & 역추적',
    desc: '공격 위력 +16% (후공 시 추가 +12%, 총 +28% · 보조기 후공 HP +12%) + 시전 후 DEF +20% (2턴)',
    ruleText: '모든 스킬 (1~4번)',
    canAttach: (skill) => Boolean(skill && skill.kind !== 'guard' && skill.kind !== 'switch'),
    failReason: () => '장착 불가 스킬',
    effects: { basePowerPct: 16, secondMoverPowerPct: 12, secondMoverSupportHealPct: 12, postDefBuffPct: 20, postDefBuffTurns: 2 }
  },
  {
    id: 'glitch_payload',
    name: '버그 인젝터',
    badge: '🧪디버프',
    icon: '🧪',
    color: '#c084fc',
    glow: '#e9d5ff',
    hex: 0xc084fc,
    theme: '프롬프트 인젝션 페이로드',
    desc: '적중 시 48% 속성 상태이상 부여 · 대상이 이미 상태이상이면 위력 +26% (기본 +8%)',
    ruleText: '공격/복제 스킬',
    canAttach: (skill) => Boolean(skill && (skill.kind === 'attack' || skill.kind === 'copy')),
    failReason: () => '공격/복제 스킬만 장착 가능',
    effects: { statusChance: 0.48, basePowerPct: 8, debuffedPowerPct: 26 }
  },
  {
    id: 'siphon_webhook',
    name: '웹훅 드레인',
    badge: '🩸흡수',
    icon: '🩸',
    color: '#fb7185',
    glow: '#fecdd3',
    hex: 0xfb7185,
    theme: 'API 응답 스트림 하이재킹',
    desc: '최종 피해의 20% HP 흡수 + 상대 TK -8 탈취 (상대 보유량 한도)',
    ruleText: '공격/복제 스킬',
    canAttach: (skill) => Boolean(skill && (skill.kind === 'attack' || skill.kind === 'copy')),
    failReason: () => '공격/복제 스킬만 장착 가능',
    effects: { lifestealPct: 20, drainTk: 8 }
  },
  {
    id: 'overclock_burst',
    name: '오버클럭 폭주',
    badge: '💥폭주',
    icon: '💥',
    color: '#f97316',
    glow: '#fed7aa',
    hex: 0xf97316,
    theme: '추론 타임 스케일링(o-series 풀부스트)',
    desc: '위력 +32% + 상대 DEF 버프 무시 (소모 +10 TK · 반동 Max HP 6%)',
    ruleText: '공격 스킬',
    canAttach: (skill) => Boolean(skill && skill.kind === 'attack'),
    failReason: () => '공격 스킬만 장착 가능',
    effects: { powerPct: 32, ignoreDefBuff: true, costAdd: 10, recoilPct: 6 }
  },
  {
    id: 'mirror_sandbox',
    name: '샌드박스 실드',
    badge: '🔄정화',
    icon: '🔄',
    color: '#2dd4bf',
    glow: '#99f6e4',
    hex: 0x2dd4bf,
    theme: '격리 컨테이너 롤백 보호',
    desc: '사용 시 상태이상 정화 + 🛡️ 승인 대기 + HP 6% 롤백 복구 (해당 스킬 최대 2회)',
    ruleText: '승인 대기 없는 보조기 또는 0 TK 기본기',
    canAttach: (skill) => Boolean(skill && ((skill.kind === 'support' && !skill.effects?.selfApproval) || (skill.cost || 0) === 0)),
    failReason: (skill) => {
      if (skill && skill.kind === 'support' && skill.effects?.selfApproval) {
        return '이미 🛡️ 승인 대기가 있는 보조 스킬';
      }
      return '승인 대기 없는 보조 스킬 또는 0 TK 기본기만 장착 가능';
    },
    effects: { maxUses: 2, cleanse: true, selfApproval: true, healPct: 6 }
  }
];

export const PLUGIN_MAP = Object.fromEntries(PLUGINS.map(p => [p.id, p]));

function resolvePluginObj(pluginOrId) {
  if (!pluginOrId) return null;
  return typeof pluginOrId === 'string' ? (PLUGIN_MAP[pluginOrId] || null) : pluginOrId;
}

export function resolveSkillIndex(fighter, skillIdxOrSkill) {
  if (typeof skillIdxOrSkill === 'number') return skillIdxOrSkill;
  if (!skillIdxOrSkill || typeof skillIdxOrSkill !== 'object') return -1;
  if (typeof skillIdxOrSkill.skillIdx === 'number') return skillIdxOrSkill.skillIdx;
  const skills = fighter?.agent?.skills;
  if (!Array.isArray(skills)) return -1;
  return skills.findIndex(s => s.id === skillIdxOrSkill.id);
}

export function getInstalledPlugin(fighter, skillIdx) {
  if (!fighter || !fighter.plugins || skillIdx == null || skillIdx < 0) return null;
  const pid = fighter.plugins[skillIdx];
  return pid ? (PLUGIN_MAP[pid] || null) : null;
}

export function canAttachPlugin(fighter, skillIdx, pluginOrId) {
  const plugin = resolvePluginObj(pluginOrId);
  if (!plugin) return { ok: false, reason: '알 수 없는 플러그인' };
  const skills = fighter?.agent?.skills;
  if (!Array.isArray(skills) || skillIdx < 0 || skillIdx >= skills.length) {
    return { ok: false, reason: '유효하지 않은 스킬 슬롯' };
  }
  if (fighter.plugins && fighter.plugins[skillIdx]) {
    return { ok: false, reason: '이미 플러그인이 장착된 스킬' };
  }
  const baseSkill = skills[skillIdx];
  if (!plugin.canAttach(baseSkill)) {
    return { ok: false, reason: plugin.failReason ? plugin.failReason(baseSkill) : '장착 조건 불충족' };
  }
  return { ok: true, reason: '' };
}

function applyPluginToSkillCopy(rawSkill, skillIdx, plugin) {
  const baseCost = rawSkill.baseCost != null ? rawSkill.baseCost : (rawSkill.cost || 0);
  const basePriority = rawSkill.basePriority != null ? rawSkill.basePriority : (rawSkill.priority || 0);
  const baseHits = rawSkill.baseHits != null ? rawSkill.baseHits : (rawSkill.hits || 1);
  const basePower = rawSkill.basePower != null ? rawSkill.basePower : (rawSkill.power || 0);
  const baseEffects = rawSkill.effects ? { ...rawSkill.effects } : {};

  const eff = {
    ...rawSkill,
    skillIdx,
    baseCost,
    basePriority,
    baseHits,
    basePower,
    cost: rawSkill.cost || 0,
    priority: rawSkill.priority || 0,
    hits: rawSkill.hits || 1,
    power: rawSkill.power || 0,
    chargeTk: baseEffects.selfTk || 0,
    effects: baseEffects,
    pluginId: null,
    plugin: null,
    pluginSecondHitCritBonus: 0,
    _pluginApplied: null
  };

  if (!plugin) return eff;

  eff.pluginId = plugin.id;
  eff.plugin = plugin;
  eff._pluginApplied = plugin.id;

  switch (plugin.id) {
    case 'turbo_priority': {
      eff.priority = basePriority + (plugin.effects.priorityAdd ?? 1);
      if (basePower > 0) {
        const pct = basePriority >= 1
          ? (plugin.effects.alreadyPriorityPowerPct ?? 8)
          : (plugin.effects.powerPct ?? 0);
        if (pct !== 0) {
          eff.power = Math.round(basePower * (1 + pct / 100));
        }
      }
      break;
    }
    case 'parallel_thread': {
      eff.hits = plugin.effects.hits || 2;
      if (basePower > 0) {
        eff.power = Math.round(basePower * (plugin.effects.perHitPowerMult || 0.56));
      }
      eff.pluginSecondHitCritBonus = plugin.effects.secondHitCritBonus || 0.15;
      break;
    }
    case 'prompt_cache': {
      if (baseCost >= (plugin.effects.paidThreshold || 20)) {
        eff.cost = Math.max(plugin.effects.minPaidCost || 10, baseCost - (plugin.effects.costReduce || 12));
      } else if (baseCost === 0) {
        const nextTk = (baseEffects.selfTk || 0) + (plugin.effects.freeBonusTk || 12);
        eff.effects.selfTk = nextTk;
        eff.chargeTk = nextTk;
      }
      if (basePower > 0 && plugin.effects.powerPct) {
        eff.power = Math.round(basePower * (1 + plugin.effects.powerPct / 100));
      }
      break;
    }
    case 'guardrail_counter': {
      if (basePower > 0 && (plugin.effects.basePowerPct ?? 0) > 0) {
        eff.power = Math.round(basePower * (1 + (plugin.effects.basePowerPct ?? 10) / 100));
      }
      // Additional +22% second-mover power / +12% support heal & +20% DEF (2t) handled in battleEngine
      break;
    }
    case 'glitch_payload': {
      if (basePower > 0) {
        eff.power = Math.round(basePower * (1 + (plugin.effects.basePowerPct || 8) / 100));
      }
      // Additional +26% vs debuffed target & 55% type status handled in battleEngine
      break;
    }
    case 'siphon_webhook': {
      // 28% lifesteal & 10 TK drain handled in battleEngine
      break;
    }
    case 'overclock_burst': {
      if (basePower > 0) {
        eff.power = Math.round(basePower * (1 + (plugin.effects.powerPct || 32) / 100));
      }
      eff.cost = baseCost + (plugin.effects.costAdd || 10);
      eff.effects.ignoreDefBuff = true;
      eff.effects.recoilPct = (baseEffects.recoilPct || 0) + (plugin.effects.recoilPct || 6);
      break;
    }
    case 'mirror_sandbox': {
      // Up to 2 uses cleanse + approval handled in battleEngine
      break;
    }
    default:
      break;
  }

  return eff;
}

export function getEffectiveSkill(fighter, skillIdxOrSkill, overridePluginOrId = null) {
  if (skillIdxOrSkill == null) return null;

  let rawSkill;
  let skillIdx = -1;
  if (typeof skillIdxOrSkill === 'number') {
    skillIdx = skillIdxOrSkill;
    rawSkill = fighter?.agent?.skills?.[skillIdx] || null;
  } else {
    rawSkill = skillIdxOrSkill;
    skillIdx = resolveSkillIndex(fighter, rawSkill);
  }
  if (!rawSkill) return null;
  if (rawSkill.kind === 'guard' || rawSkill.kind === 'switch') return rawSkill;

  const overridePlugin = resolvePluginObj(overridePluginOrId);
  if (overridePlugin) {
    // Project against base skill if rawSkill already had another plugin applied
    const baseSource = (skillIdx >= 0 && rawSkill._pluginApplied && fighter?.agent?.skills?.[skillIdx])
      ? fighter.agent.skills[skillIdx]
      : rawSkill;
    return applyPluginToSkillCopy(baseSource, skillIdx, overridePlugin);
  }

  const installed = getInstalledPlugin(fighter, skillIdx);
  if (rawSkill._pluginApplied && installed && rawSkill._pluginApplied === installed.id) {
    return rawSkill;
  }
  return applyPluginToSkillCopy(rawSkill, skillIdx, installed);
}

export function getPluginPreviewDiff(fighter, skillIdx, pluginOrId, opts = {}) {
  const plugin = resolvePluginObj(pluginOrId);
  const baseSkill = fighter?.agent?.skills?.[skillIdx];
  if (!baseSkill) {
    return {
      costBefore: 0,
      costAfter: 0,
      powerBefore: 0,
      powerAfter: 0,
      hitsBefore: 1,
      hitsAfter: 1,
      priorityBefore: 0,
      priorityAfter: 0,
      chargeTkBefore: 0,
      chargeTkAfter: 0,
      summaryTags: []
    };
  }

  const before = getEffectiveSkill(fighter, skillIdx);
  const after = plugin ? getEffectiveSkill(fighter, baseSkill, plugin) : before;
  const summaryTags = [];
  const is2pTurbo = Boolean(opts?.isAlternating2P && plugin?.id === 'turbo_priority');

  if (after.cost !== before.cost) {
    summaryTags.push(`${before.cost} TK → ${after.cost} TK`);
  }
  if (after.chargeTk !== before.chargeTk) {
    summaryTags.push(`충전 +${before.chargeTk} → +${after.chargeTk} TK`);
  }
  if (after.priority !== before.priority && !is2pTurbo) {
    summaryTags.push(`선제 +${after.priority} NEW`);
  }
  if (after.hits !== before.hits && after.power > 0) {
    const totalAfter = after.power * after.hits;
    summaryTags.push(`위력 ${before.power} → ${after.hits}×${after.power} (총 ${totalAfter})`);
  } else if (after.power !== before.power) {
    summaryTags.push(`위력 ${before.power} → ${after.power}`);
  }

  if (plugin) {
    switch (plugin.id) {
      case 'turbo_priority':
        if (is2pTurbo) {
          summaryTags.push('2P: SPD +25% (2턴)');
          summaryTags.push('+15% 위력');
        }
        break;
      case 'parallel_thread':
        summaryTags.push('2타 치명 +15%p · 실드 파괴');
        break;
      case 'guardrail_counter':
        summaryTags.push(baseSkill.kind === 'support' ? '후공 HP +12% 회복' : '후공 추가 +12% (총 +28%)');
        summaryTags.push('시전 후 DEF +20% (2턴)');
        break;
      case 'glitch_payload': {
        const stId = GLITCH_TYPE_STATUS[baseSkill.type || fighter.agent.type] || 'RATE_LIMIT';
        const stLabel = stId === 'HALLUCINATION' ? '환각' : stId === 'OVERLOAD' ? '과부하' : stId === 'BLOCKED' ? '접근 차단' : '레이트 리밋';
        summaryTags.push(`48% ${stLabel} / 디버프 처형 +26%`);
        break;
      }
      case 'siphon_webhook':
        summaryTags.push('피해 20% HP 흡수 · TK -8 탈취');
        break;
      case 'overclock_burst':
        summaryTags.push('DEF 버프 무시 · 반동 6%');
        break;
      case 'mirror_sandbox':
        summaryTags.push('정화 + 🛡️ 승인 대기 + HP 6% (최대 2회)');
        break;
      default:
        break;
    }
  }

  return {
    costBefore: before.cost,
    costAfter: after.cost,
    powerBefore: before.power,
    powerAfter: after.power,
    hitsBefore: before.hits,
    hitsAfter: after.hits,
    priorityBefore: before.priority,
    priorityAfter: after.priority,
    chargeTkBefore: before.chargeTk,
    chargeTkAfter: after.chargeTk,
    summaryTags
  };
}
