export const SYNERGIES = [
  {
    id: 'k_ai_national',
    name: 'K-AI 국가대표',
    icon: '🇰🇷',
    color: '#10b981',
    glow: '#a7f3d0',
    hex: 0x10b981,
    glowHex: 0xa7f3d0,
    minCount: 2,
    members: ['02_pickle', '18_naver_bird', '19_kakao_toktokbaksa', '20_skt_aster_adot'],
    effectText: '팀 전원 ATK +4% · SPD +6% · 개전 시 팀 전원 +8 TK',
    desc: '국내 대표 AI 및 한인 창업 에이전트 연대. 빠른 초동 템포와 풍부한 초기 토큰으로 주도권을 장악합니다.',
    effects: {
      atkPct: 4,
      spdPct: 6,
      openingTk: 8
    }
  },
  {
    id: 'frontier_coders',
    name: '프론티어 코더',
    icon: '💻',
    color: '#f59e0b',
    glow: '#fde68a',
    hex: 0xf59e0b,
    glowHex: 0xfde68a,
    minCount: 2,
    members: ['12_devin', '13_openai_codex', '14_claude_code', '15_github_copilot', '16_cursor'],
    effectText: '팀 전원 ATK +6% · 치명타 확률 +6%p',
    desc: '자율 코딩·터미널·IDE 에이전트 연합. 정밀한 약점 공략으로 팀 전체 화력과 치명타율을 끌어올립니다.',
    effects: {
      atkPct: 6,
      critBonus: 0.06
    }
  },
  {
    id: 'deep_research_council',
    name: '딥 리서치 의회',
    icon: '🔮',
    color: '#8b5cf6',
    glow: '#ddd6fe',
    hex: 0x8b5cf6,
    glowHex: 0xddd6fe,
    minCount: 2,
    members: ['04_google_gemini_agent', '07_grok_bot', '09_manus', '10_genspark', '11_perplexity'],
    effectText: '팀 전원 공격 스킬 위력 +12% · 유료 스킬 소모 -4 TK',
    desc: '실시간 검색·멀티모달·병렬 조사 지성 연합. 최적화된 프롬프트 라우팅으로 고코스트 스킬 연비를 개선합니다.',
    effects: {
      skillPowerPct: 12,
      tkCostReduce: 4
    }
  },
  {
    id: 'hyperscale_cloud',
    name: '하이퍼스케일 클라우드',
    icon: '☁️',
    color: '#3b82f6',
    glow: '#93c5fd',
    hex: 0x3b82f6,
    glowHex: 0x93c5fd,
    minCount: 2,
    members: ['03_openai_dots', '06_claude_duet_cowork', '07_grok_bot', '08_microsoft_copilot', '01_meta_muse'],
    effectText: '팀 전원 DEF +5% · 개전 시 선봉 에이전트 🛡️ 승인 대기 부여',
    desc: '24시간 클라우드 인프라와 엔터프라이즈 거버넌스 결합. 견고한 초기 방어막으로 초반 공세를 안정적으로 받아냅니다.',
    effects: {
      defPct: 5,
      openingApprovalLead: true
    }
  },
  {
    id: 'sovereign_shield',
    name: '로컬 보안 프로토콜',
    icon: '🛡️',
    color: '#ef4444',
    glow: '#fca5a5',
    hex: 0xef4444,
    glowHex: 0xfca5a5,
    minCount: 2,
    members: ['05_apple_intelligence', '17_openclaw', '20_skt_aster_adot', '01_meta_muse', '18_naver_bird'],
    effectText: '팀 전원 DEF +6% · 상태이상 피격 확률 20% 경감',
    desc: '온디바이스 주권·보안 VM·외부 봇 차단 연합. 견고한 방화벽으로 디버프와 화력 집중을 억제합니다.',
    effects: {
      defPct: 6,
      statusResist: 0.20
    }
  }
];

export const SYNERGY_MAP = Object.fromEntries(SYNERGIES.map(s => [s.id, s]));

export function evaluateTeamSynergies(teamAgentIds) {
  const uniqueIds = new Set((teamAgentIds || []).filter(Boolean));
  const active = [];
  for (const syn of SYNERGIES) {
    const matchedIds = syn.members.filter(id => uniqueIds.has(id));
    if (matchedIds.length >= syn.minCount) {
      active.push({
        ...syn,
        matchedIds,
        count: matchedIds.length
      });
    }
  }
  return active;
}

export function aggregateSynergyBonuses(activeSynergies) {
  const bonuses = {
    atkPct: 0,
    defPct: 0,
    spdPct: 0,
    skillPowerPct: 0,
    critBonus: 0,
    tkCostReduce: 0,
    openingTk: 0,
    openingApprovalLead: false,
    statusResist: 0
  };

  let resistSurvivalProd = 1;
  for (const syn of (activeSynergies || [])) {
    const eff = syn?.effects || {};
    if (eff.atkPct) bonuses.atkPct += eff.atkPct;
    if (eff.defPct) bonuses.defPct += eff.defPct;
    if (eff.spdPct) bonuses.spdPct += eff.spdPct;
    if (eff.skillPowerPct) bonuses.skillPowerPct += eff.skillPowerPct;
    if (eff.critBonus) bonuses.critBonus += eff.critBonus;
    if (eff.tkCostReduce) bonuses.tkCostReduce += eff.tkCostReduce;
    if (eff.openingTk) bonuses.openingTk += eff.openingTk;
    if (eff.openingApprovalLead) bonuses.openingApprovalLead = true;
    if (eff.statusResist > 0) {
      resistSurvivalProd *= (1 - Math.min(1, eff.statusResist));
    }
  }
  bonuses.statusResist = Number((1 - resistSurvivalProd).toFixed(6));

  return bonuses;
}

export function getAgentSynergies(agentId) {
  if (!agentId) return [];
  return SYNERGIES.filter(syn => syn.members.includes(agentId));
}
