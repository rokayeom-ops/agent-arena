export const TYPES = {
  LIFE: {
    id: 'LIFE',
    name: '라이프',
    en: 'LIFE',
    icon: '📱',
    color: '#10b981',
    glow: '#a7f3d0',
    hex: 0x10b981,
    glowHex: 0xa7f3d0,
    strongAgainst: 'ORACLE',
    weakAgainst: 'LOCAL',
    desc: '일상·예약·소비·통화 실행력'
  },
  ORACLE: {
    id: 'ORACLE',
    name: '리서치',
    en: 'ORACLE',
    icon: '🔮',
    color: '#8b5cf6',
    glow: '#ddd6fe',
    hex: 0x8b5cf6,
    glowHex: 0xddd6fe,
    strongAgainst: 'CODE',
    weakAgainst: 'LIFE',
    desc: '실시간 검색·멀티모달·병렬 조사'
  },
  CODE: {
    id: 'CODE',
    name: '코드',
    en: 'CODE',
    icon: '💻',
    color: '#f59e0b',
    glow: '#fde68a',
    hex: 0xf59e0b,
    glowHex: 0xfde68a,
    strongAgainst: 'CLOUD',
    weakAgainst: 'ORACLE',
    desc: '자율 코딩·터미널·PR·IDE 제어'
  },
  CLOUD: {
    id: 'CLOUD',
    name: '클라우드',
    en: 'CLOUD',
    icon: '☁️',
    color: '#3b82f6',
    glow: '#93c5fd',
    hex: 0x3b82f6,
    glowHex: 0x93c5fd,
    strongAgainst: 'LOCAL',
    weakAgainst: 'CODE',
    desc: '24시간 클라우드 PC·업무·멀티봇'
  },
  LOCAL: {
    id: 'LOCAL',
    name: '온디바이스',
    en: 'LOCAL',
    icon: '🛡️',
    color: '#ef4444',
    glow: '#fca5a5',
    hex: 0xef4444,
    glowHex: 0xfca5a5,
    strongAgainst: 'LIFE',
    weakAgainst: 'CLOUD',
    desc: '로컬 주권·프라이버시·방화벽 차단'
  }
};

export const TYPE_ORDER = ['LIFE', 'ORACLE', 'CODE', 'CLOUD', 'LOCAL'];

export function getTypeMultiplier(attackType, defenderType, isTeam3v3 = false) {
  if (!attackType || !defenderType || !TYPES[attackType]) return 1.0;
  const strong = isTeam3v3 ? 1.5 : 1.3;
  const weak = isTeam3v3 ? 0.7 : 0.8;
  if (TYPES[attackType].strongAgainst === defenderType) return strong;
  if (TYPES[attackType].weakAgainst === defenderType) return weak;
  return 1.0;
}

export const STATUSES = {
  RATE_LIMIT: {
    id: 'RATE_LIMIT',
    name: '레이트 리밋',
    icon: '⚡',
    color: '#facc15',
    duration: 2,
    desc: '2턴간 SPD -35%, 25% 확률로 행동 지연'
  },
  HALLUCINATION: {
    id: 'HALLUCINATION',
    name: '환각',
    icon: '🌀',
    color: '#c084fc',
    duration: 2,
    desc: '2턴간 명중률 -25%, 빗나갈 시 자해 10'
  },
  OVERLOAD: {
    id: 'OVERLOAD',
    name: '과부하',
    icon: '🔥',
    color: '#fb923c',
    duration: 3,
    desc: '매 턴 최대 HP의 10% 지속 피해'
  },
  BLOCKED: {
    id: 'BLOCKED',
    name: '접근 차단',
    icon: '🔒',
    color: '#f87171',
    duration: 1,
    desc: '1턴간 30 TK 이상 고코스트 스킬 봉인'
  },
  APPROVAL: {
    id: 'APPROVAL',
    name: '승인 대기',
    icon: '🛡️',
    color: '#38bdf8',
    duration: 99,
    desc: '다음 1회 피격 데미지 50% 경감'
  }
};
