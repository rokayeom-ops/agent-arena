export const ACHIEVEMENTS = [
  {
    id: 'first_victory',
    icon: '🏆',
    name: '첫 프로토콜 제압',
    desc: 'AI 대전에서 첫 승리 달성',
    target: 1,
    getProgress: (save) => save?.stats?.totalWins ?? 0
  },
  {
    id: 'veteran_10',
    icon: '⚔️',
    name: '베테랑 오퍼레이터',
    desc: 'AI 대전 누적 10승 달성',
    target: 10,
    getProgress: (save) => save?.stats?.totalWins ?? 0
  },
  {
    id: 'streak_3',
    icon: '🔥',
    name: '연승 오버클럭',
    desc: 'AI 대전 3연승 달성',
    target: 3,
    getProgress: (save) => save?.stats?.maxWinStreak ?? 0
  },
  {
    id: 'synergy_starter',
    icon: '🔗',
    name: '프로토콜 공명',
    desc: '3vs3 팀 배틀에서 팀 시너지 첫 발동',
    target: 1,
    getProgress: (save) => Object.values(save?.stats?.synergiesTriggered ?? {})
      .reduce((sum, n) => sum + (Number(n) || 0), 0)
  },
  {
    id: 'synergy_master',
    icon: '💠',
    name: '시너지 아키텍트',
    desc: '5종 팀 시너지를 모두 1회 이상 발동',
    target: 5,
    getProgress: (save) => Object.values(save?.stats?.synergiesTriggered ?? {})
      .filter(n => (Number(n) || 0) > 0).length
  },
  {
    id: 'perfect_3v3',
    icon: '🛡️',
    name: '무결점 팀워크',
    desc: '3vs3 팀 배틀에서 아군 기절 0회로 승리',
    target: 1,
    getProgress: (save) => save?.stats?.modes?.team3v3?.zeroDeathWins ?? 0
  },
  {
    id: 'tourney_champ',
    icon: '👑',
    name: 'AI 패권 챔피언',
    desc: '5연승 토너먼트 최종 우승 달성',
    target: 1,
    getProgress: (save) => save?.stats?.modes?.tournament?.clears ?? 0
  },
  {
    id: 'codex_collector_10',
    icon: '📘',
    name: '에이전트 분석가',
    desc: '도감에 10종 이상 에이전트 등록',
    target: 10,
    getProgress: (save) => Object.values(save?.agents ?? {})
      .filter(a => a?.encountered === true).length
  },
  {
    id: 'codex_master_20',
    icon: '🌐',
    name: '유니버스 완성',
    desc: '20종 모든 AI 에이전트 도감 등록 완료',
    target: 20,
    getProgress: (save) => Object.values(save?.agents ?? {})
      .filter(a => a?.encountered === true).length
  },
  {
    id: 'crit_overload_15',
    icon: '⚡',
    name: '크리티컬 오버로드',
    desc: 'AI 대전 누적 치명타 15회 달성',
    target: 15,
    getProgress: (save) => save?.stats?.totalCrits ?? 0
  },
  {
    id: 'plugin_first',
    icon: '🔌',
    name: '첫 핫플러그',
    desc: '전투 중 스킬 강화 플러그인을 처음으로 장착하기',
    target: 1,
    getProgress: (save) => save?.stats?.totalPluginsInstalled ?? 0
  },
  {
    id: 'plugin_collector',
    icon: '🧩',
    name: '풀스택 엔지니어',
    desc: '8종의 MCP 플러그인을 모두 1회 이상 장착하기',
    target: 8,
    getProgress: (save) => Object.values(save?.stats?.pluginsInstalled ?? {})
      .filter(n => (Number(n) || 0) > 0).length
  },
  {
    id: 'comeback_counter',
    icon: '🛡️',
    name: '역전의 카운터',
    desc: '후공 리액션 또는 카운터 플러그인으로 승리하기',
    target: 1,
    getProgress: (save) => save?.stats?.counterWins ?? 0
  },
  {
    id: 'overclock_master',
    icon: '💥',
    name: '마스터 오버클럭',
    desc: '마스터 AI 상대로 플러그인 장착 후 승리하기',
    target: 1,
    getProgress: (save) => save?.stats?.hardPluginWins ?? 0
  }
];

export const ACHIEVEMENT_MAP = Object.fromEntries(ACHIEVEMENTS.map(a => [a.id, a]));

export function evaluateAchievements(save) {
  if (!save || typeof save !== 'object') {
    return { newlyUnlocked: [], state: save };
  }
  if (!save.achievements || typeof save.achievements !== 'object') {
    save.achievements = {};
  }

  const newlyUnlocked = [];
  const nowIso = new Date().toISOString();

  for (const ach of ACHIEVEMENTS) {
    const existing = save.achievements[ach.id];
    if (!existing || typeof existing !== 'object') {
      save.achievements[ach.id] = { unlocked: false, unlockedAt: null };
    }
    const record = save.achievements[ach.id];
    if (record.unlocked) continue;

    const progress = Number(ach.getProgress(save)) || 0;
    if (progress >= ach.target) {
      record.unlocked = true;
      record.unlockedAt = record.unlockedAt || nowIso;
      newlyUnlocked.push(ach);
    }
  }

  return { newlyUnlocked, state: save };
}
