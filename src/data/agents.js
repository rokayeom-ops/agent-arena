export const AGENTS = [
  // ======================== LIFE (4) ========================
  {
    id: '01_meta_muse',
    num: '01',
    name: '메타 뮤즈',
    en: 'Meta Muse',
    dev: 'Meta',
    type: 'LIFE',
    role: '밸런스·방어 지속전',
    img: './assets/images/01_meta_muse.jpg',
    stats: { hp: 111, tk: 100, atk: 76, def: 82, spd: 75 },
    passive: {
      id: 'muse_vm',
      name: 'Muse Secure VM',
      desc: '전투 중 최초 1회, 상대가 거는 디버프 상태이상을 완전히 무효화한다.'
    },
    skills: [
      {
        id: 'reels_scrap', name: '릴스 스크랩', type: 'LIFE', kind: 'attack',
        cost: 0, power: 40, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 10 },
        desc: '인스타 릴스 데이터를 모아 타격하고 +10 TK를 충전한다.'
      },
      {
        id: 'space_planner', name: '스페이스 플래너', type: 'LIFE', kind: 'support',
        cost: 25, power: 0, vfx: 'BUFF_AURA', intensity: 'medium',
        effects: { selfStat: { def: 25, turns: 2 }, selfRegen: { pct: 9, turns: 2 } },
        desc: '2턴간 자신의 DEF +25%, 매 턴 종료 시 HP 9% 회복.'
      },
      {
        id: 'bg_cart', name: '백그라운드 장바구니', type: 'LIFE', kind: 'attack',
        cost: 35, power: 68, vfx: 'PROJECTILE', intensity: 'medium',
        effects: { delayedHit: { delay: 1, power: 20, type: 'LIFE', name: '백그라운드 결제 추가타' } },
        desc: '공격 후 다음 턴 종료 시 위력 20의 백그라운드 추가타 발동.'
      },
      {
        id: 'auto_approved', name: '승인 완료: 풀 오토 실행', type: 'LIFE', kind: 'attack',
        cost: 55, power: 110, vfx: 'ULT_CINEMATIC', intensity: 'ultimate',
        effects: { selfApproval: true },
        desc: '강력한 궁극 일격 후 자신에게 🛡️ 승인 대기(피해 -50%) 부여.'
      }
    ]
  },
  {
    id: '02_pickle',
    num: '02',
    name: '피클',
    en: 'Pickle',
    dev: 'Pickle, Inc.',
    type: 'LIFE',
    role: '고화력 변칙 딜러',
    img: './assets/images/02_pickle.jpg',
    stats: { hp: 106, tk: 95, atk: 90, def: 76, spd: 93 },
    passive: {
      id: 'dawn_reset',
      name: '새벽 4시 초기화',
      desc: 'HP가 40% 이하로 떨어지는 순간(1회 한정) TK 100% 완전 회복 + HP 8% 긴급 복구.'
    },
    skills: [
      {
        id: 'price_scan', name: '최저가 스캔', type: 'LIFE', kind: 'attack',
        cost: 0, power: 40, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 10 },
        desc: '가상 브라우저로 최저가를 스캔해 타격하고 +10 TK 충전.'
      },
      {
        id: 'pickle_sync', name: '피클끼리 약속 조율', type: 'LIFE', kind: 'attack',
        cost: 25, power: 46, vfx: 'BUFF_AURA', intensity: 'medium',
        effects: { enemyStatChance: { stat: 'spd', val: -30, turns: 2, chance: 1.0 }, selfStat: { atk: 15, turns: 2 }, selfStat2: { spd: 15, turns: 2 } },
        desc: '경쾌한 견제 타격과 함께 2턴간 상대 SPD -30%, 자신 ATK +15% · SPD +15%.'
      },
      {
        id: 'browser_rush', name: '가상 브라우저 러시', type: 'LIFE', kind: 'attack',
        cost: 35, power: 76, vfx: 'DASH_SLASH', intensity: 'medium',
        effects: { enemyStatChance: { stat: 'def', val: -20, turns: 2, chance: 0.35 } },
        desc: '클라우드 브라우저로 급습. 35% 확률로 2턴간 상대 DEF -20%.'
      },
      {
        id: 'voice_call_bomb', name: 'AI 대리 통화 폭격', type: 'LIFE', kind: 'attack',
        cost: 55, power: 116, vfx: 'SHOCKWAVE', intensity: 'ultimate',
        effects: { status: { id: 'HALLUCINATION', chance: 0.40 } },
        desc: '"OOO님의 AI 비서입니다!" 강력한 대리 통화 폭격. 40% 확률로 🌀 환각 부여.'
      }
    ]
  },
  {
    id: '18_naver_bird',
    num: '03',
    name: '네이버 버드',
    en: 'Naver Bird',
    dev: 'NAVER',
    type: 'LIFE',
    role: '초고속 연비형 어태커',
    img: './assets/images/18_naver_bird.jpg',
    stats: { hp: 112, tk: 96, atk: 89, def: 77, spd: 90 },
    passive: {
      id: 'native_api',
      name: '자체 API 직결',
      desc: '모든 유료 스킬의 TK 소모 -4 (최소 0 TK).'
    },
    skills: [
      {
        id: 'place_strike', name: '플레이스 급습', type: 'LIFE', kind: 'attack',
        cost: 0, power: 42, vfx: 'DASH_SLASH', intensity: 'light',
        effects: { selfTk: 10 },
        desc: '스마트플레이스 API로 재빠르게 타격하고 +10 TK 충전.'
      },
      {
        id: 'bot_firewall', name: '외부 봇 차단벽', type: 'LOCAL', kind: 'attack',
        cost: 25, power: 58, vfx: 'DEBUFF_GLITCH', intensity: 'medium',
        effects: { status: { id: 'BLOCKED', chance: 0.75 } },
        desc: '온디바이스 속성 견제기. 75% 확률로 1턴 🔒 접근 차단 부여.'
      },
      {
        id: 'naver_pay_quick', name: '네이버페이 원클릭', type: 'LIFE', kind: 'attack',
        cost: 30, power: 82, priority: 1, vfx: 'PROJECTILE', intensity: 'medium',
        effects: {},
        desc: '우선도 +1 초고속 원클릭 결제 타격.'
      },
      {
        id: 'hyperclova_stack', name: '하이퍼클로바X 생태계 연계', type: 'LIFE', kind: 'attack',
        cost: 50, power: 118, vfx: 'ULT_CINEMATIC', intensity: 'ultimate',
        effects: { bonusIfDebuffed: 1.22 },
        desc: '상대가 상태이상 중이면 위력 +22% 증폭되는 풀스택 일격.'
      }
    ]
  },
  {
    id: '19_kakao_toktokbaksa',
    num: '04',
    name: '카카오 톡톡박사',
    en: 'Kakao Toktokbaksa',
    dev: '카카오 컨소시엄',
    type: 'LIFE',
    role: '선제 견제·장기전 서포터',
    img: './assets/images/19_kakao_toktokbaksa.png',
    stats: { hp: 117, tk: 105, atk: 80, def: 78, spd: 76 },
    passive: {
      id: 'national_seontok',
      name: '전국민 선톡',
      desc: '전투 개시 시 상대 현재 HP의 8%만큼 선제 알림 피해를 입힌다.'
    },
    skills: [
      {
        id: 'boksim_knock', name: '복심이 노크', type: 'LIFE', kind: 'attack',
        cost: 0, power: 38, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 12 },
        desc: '친근한 노크로 타격하며 +12 TK를 회복한다.'
      },
      {
        id: 'benefit_alert', name: '정부 혜택 선톡', type: 'LIFE', kind: 'support',
        cost: 30, power: 0, vfx: 'BUFF_AURA', intensity: 'medium',
        effects: { selfHealPct: 20, cleanse: true },
        desc: '자신의 HP를 20% 즉시 회복하고 디버프 상태이상을 해제.'
      },
      {
        id: 'ktx_express', name: 'KTX 원스톱 예매', type: 'LIFE', kind: 'attack',
        cost: 30, power: 82, priority: 1, vfx: 'DASH_SLASH', intensity: 'medium',
        effects: {},
        desc: '우선도 +1 고속 열차 돌진 공격.'
      },
      {
        id: 'consortium_all', name: '15개사 컨소시엄 총공격', type: 'LIFE', kind: 'attack',
        cost: 55, power: 108, vfx: 'ORBIT_SWARM', intensity: 'ultimate',
        effects: { turnScalePower: 5, turnScaleMax: 30 },
        desc: '경과 턴 수 × 5(최대 +30) 추가 위력이 붙는 장기전 궁극기.'
      }
    ]
  },

  // ======================== CLOUD (4) ========================
  {
    id: '03_openai_dots',
    num: '05',
    name: '오픈AI 닷츠',
    en: 'OpenAI Dots',
    dev: 'OpenAI',
    type: 'CLOUD',
    role: '상시 회복 올라운더',
    img: './assets/images/03_openai_dots.png',
    stats: { hp: 108, tk: 115, atk: 82, def: 76, spd: 70 },
    passive: {
      id: 'always_on',
      name: 'Always-On 백그라운드',
      desc: '매 턴 종료 시 자체 HP +3% 및 TK +5를 상시 추가 회복한다.'
    },
    skills: [
      {
        id: 'cloud_ping', name: '클라우드 핑', type: 'CLOUD', kind: 'attack',
        cost: 0, power: 40, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 10 },
        desc: '4마리 닷츠가 클라우드 신호를 쏘아 타격하고 +10 TK 충전.'
      },
      {
        id: 'plugins_4000', name: '4,000 플러그인 호출', type: 'CLOUD', kind: 'support',
        cost: 25, power: 0, vfx: 'BUFF_AURA', intensity: 'medium',
        effects: { selfStat: { atk: 20, turns: 2 }, selfStat2: { def: 20, turns: 2 } },
        desc: '2턴간 자신의 ATK와 DEF를 모두 +20% 강화한다.'
      },
      {
        id: 'slack_teams_call', name: '슬랙·팀즈 크로스콜', type: 'CLOUD', kind: 'attack',
        cost: 35, power: 76, vfx: 'SHOCKWAVE', intensity: 'medium',
        effects: { status: { id: 'RATE_LIMIT', chance: 0.35 } },
        desc: '협업 채널 동시 호출. 35% 확률로 ⚡ 레이트 리밋 부여.'
      },
      {
        id: 'gpt6_astra', name: 'GPT-6 아스트라 자율 완결', type: 'CLOUD', kind: 'attack',
        cost: 55, power: 116, vfx: 'BEAM', intensity: 'ultimate',
        effects: { ignoreShield: true },
        desc: '상대의 🛡️ 승인 대기·방어 효과를 관통하는 프론티어 광선.'
      }
    ]
  },
  {
    id: '06_claude_duet_cowork',
    num: '06',
    name: '클로드 듀엣 & 코워크',
    en: 'Claude Duet & Cowork',
    dev: 'Anthropic',
    type: 'CLOUD',
    role: '선제 브리핑·정밀 전략가',
    img: './assets/images/06_claude_duet_cowork.jpg',
    stats: { hp: 112, tk: 105, atk: 86, def: 80, spd: 71 },
    passive: {
      id: 'morning_brief',
      name: '모닝 브리핑',
      desc: '전투 개시 +1 CP & 1턴째 무조건 선공하며, 홀수 턴마다 ATK +10% 보너스를 얻는다.'
    },
    skills: [
      {
        id: 'conflict_detect', name: '일정 충돌 감지', type: 'CLOUD', kind: 'attack',
        cost: 0, power: 42, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 12 },
        desc: '빈틈을 선제 포착해 타격하고 +12 TK 충전.'
      },
      {
        id: 'hitl_barrier', name: 'Human-in-the-loop 배리어', type: 'CLOUD', kind: 'support',
        cost: 24, power: 0, vfx: 'SHIELD_DOME', intensity: 'medium',
        effects: { selfApproval: true, selfHealPct: 12, selfStat: { atk: 18, turns: 2 } },
        desc: '🛡️ 승인 대기 + HP 12% 회복 + 2턴간 ATK +18%.'
      },
      {
        id: 'local_sandbox_report', name: '로컬 샌드박스 리포트', type: 'LOCAL', kind: 'attack',
        cost: 35, power: 82, vfx: 'DASH_SLASH', intensity: 'medium',
        effects: {},
        desc: '코워크 로컬 파일 실행! 온디바이스 속성으로 라이프 상성 견제.'
      },
      {
        id: 'opus_55_finish', name: '오퍼스 5.5 선제 완결', type: 'CLOUD', kind: 'attack',
        cost: 55, power: 118, vfx: 'ULT_CINEMATIC', intensity: 'ultimate',
        effects: { bonusIfHighHp: 1.18 },
        desc: '상대 HP가 50% 이상일 때 위력 +18% 증폭되는 정밀 타격.'
      }
    ]
  },
  {
    id: '07_grok_bot',
    num: '07',
    name: 'xAI 그록 봇',
    en: 'xAI Grok Bot',
    dev: 'xAI',
    type: 'CLOUD',
    role: '멀티봇 콤보·카피 딜러',
    img: './assets/images/07_grok_bot.png',
    stats: { hp: 109, tk: 100, atk: 89, def: 76, spd: 84 },
    passive: {
      id: 'multibot_relay',
      name: '멀티봇 릴레이',
      desc: '공격 스킬을 2회 사용할 때마다 서브 봇이 위력 21의 추가 추격타를 가한다.'
    },
    skills: [
      {
        id: 'legacy_click', name: '레거시 UI 클릭', type: 'CLOUD', kind: 'attack',
        cost: 0, power: 40, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 10 },
        desc: '가상 마우스로 정밀 타격하고 +10 TK 충전.'
      },
      {
        id: 'show_it_how', name: '시연 루틴 복제', type: 'CLOUD', kind: 'copy',
        cost: 30, power: 65, vfx: 'DEBUFF_GLITCH', intensity: 'medium',
        effects: {},
        desc: '상대가 직전에 쓴 공격 스킬을 복제해 발동! (직전 공격 없으면 위력 65)'
      },
      {
        id: 'group_thread_combo', name: '그룹 스레드 협공', type: 'CLOUD', kind: 'attack',
        cost: 35, power: 27, hits: 3, vfx: 'MULTI_STRIKE', intensity: 'medium',
        effects: {},
        desc: '서브 봇 3기가 연속 돌진 (위력 27 × 3회, 방어막 파괴 특화).'
      },
      {
        id: 'cloud_24h', name: '24시간 클라우드 풀가동', type: 'CLOUD', kind: 'attack',
        cost: 55, power: 115, vfx: 'ORBIT_SWARM', intensity: 'ultimate',
        effects: { status: { id: 'OVERLOAD', chance: 0.35 } },
        desc: '전 봇 군집 포위 폭격. 35% 확률로 🔥 과부하 부여.'
      }
    ]
  },
  {
    id: '08_microsoft_copilot',
    num: '08',
    name: 'MS 코파일럿',
    en: 'Microsoft Copilot',
    dev: 'Microsoft',
    type: 'CLOUD',
    role: '엔터프라이즈 탱커',
    img: './assets/images/08_microsoft_copilot.webp',
    stats: { hp: 128, tk: 105, atk: 79, def: 94, spd: 55 },
    passive: {
      id: 'enterprise_gov',
      name: '엔터프라이즈 거버넌스',
      desc: '상대의 모든 치명타 피해를 일반 피해로 무효화한다.'
    },
    skills: [
      {
        id: 'graph_query', name: '오피스 그래프 조회', type: 'CLOUD', kind: 'attack',
        cost: 0, power: 40, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 12 },
        desc: '사내 데이터를 조회해 타격하며 +12 TK를 회복.'
      },
      {
        id: 'policy_compliance', name: '정책 컴플라이언스', type: 'CLOUD', kind: 'support',
        cost: 25, power: 0, vfx: 'SHIELD_DOME', intensity: 'medium',
        effects: { selfStat: { def: 30, turns: 3 }, enemyStat: { atk: -15, turns: 2 } },
        desc: '3턴간 자신 DEF +30%, 2턴간 상대 ATK -15% 약화.'
      },
      {
        id: 'studio_trigger', name: '코파일럿 스튜디오 트리거', type: 'CLOUD', kind: 'attack',
        cost: 35, power: 82, vfx: 'BEAM', intensity: 'medium',
        effects: { bonusIfSelfBuffed: 1.30 },
        desc: '자신이 버프 상태라면 위력이 +30% 증폭되는 반격 빔.'
      },
      {
        id: 'm365_lockdown', name: 'M365 오토파일럿 락다운', type: 'CLOUD', kind: 'attack',
        cost: 50, power: 110, vfx: 'DEBUFF_GLITCH', intensity: 'ultimate',
        effects: { status: { id: 'BLOCKED', chance: 1.0 } },
        desc: '보안 정책 강제 집행! 100% 확률로 1턴 🔒 접근 차단.'
      }
    ]
  },

  // ======================== ORACLE (4) ========================
  {
    id: '04_google_gemini_agent',
    num: '09',
    name: '구글 제미나이',
    en: 'Google Gemini (Astra·Mariner)',
    dev: 'Google DeepMind',
    type: 'ORACLE',
    role: '실시간 멀티모달 만능형',
    img: './assets/images/04_google_gemini_agent.png',
    stats: { hp: 115, tk: 100, atk: 85, def: 76, spd: 85 },
    passive: {
      id: 'world_model',
      name: '실시간 월드 모델',
      desc: '상대가 직전에 사용한 스킬 속성을 학습해, 동일 속성 재피격 시 피해 -25%.'
    },
    skills: [
      {
        id: 'live_scan', name: '제미나이 라이브 스캔', type: 'ORACLE', kind: 'attack',
        cost: 0, power: 40, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 10 },
        desc: '실시간 비전 스캔으로 타격하고 +10 TK 충전.'
      },
      {
        id: 'astra_vision', name: '아스트라 비전 예측', type: 'ORACLE', kind: 'support',
        cost: 25, power: 0, vfx: 'SHIELD_DOME', intensity: 'medium',
        effects: { selfApproval: true, selfStat: { spd: 20, turns: 2 }, selfStat2: { atk: 15, turns: 2 } },
        desc: '미래 동작 예측! 🛡️ 승인 대기 + 2턴간 SPD +20%, ATK +15%.'
      },
      {
        id: 'mariner_voyage', name: '마리너 브라우저 항해', type: 'ORACLE', kind: 'attack',
        cost: 35, power: 76, vfx: 'BEAM', intensity: 'medium',
        effects: { status: { id: 'RATE_LIMIT', chance: 0.35 } },
        desc: '다중 웹 자동화 빔. 35% 확률로 ⚡ 레이트 리밋 부여.'
      },
      {
        id: 'zero_latency', name: '멀티모달 제로 레이턴시', type: 'ORACLE', kind: 'attack',
        cost: 55, power: 114, priority: 1, vfx: 'ULT_CINEMATIC', intensity: 'ultimate',
        effects: {},
        desc: '우선도 +1 초저지연 4색 프리즘 궁극 광선.'
      }
    ]
  },
  {
    id: '09_manus',
    num: '10',
    name: '매너스',
    en: 'Manus',
    dev: 'Manus',
    type: 'ORACLE',
    role: '대규모 병렬·충전 딜러',
    img: './assets/images/09_manus.png',
    stats: { hp: 112, tk: 103, atk: 92, def: 76, spd: 81 },
    passive: {
      id: 'wide_research',
      name: 'Wide Research',
      desc: '다단 히트 및 충전 강화 스킬의 최종 위력이 +15% 증가한다.'
    },
    skills: [
      {
        id: 'subtask_split', name: '서브태스크 분해', type: 'ORACLE', kind: 'attack',
        cost: 0, power: 40, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 10 },
        desc: '목표를 잘게 쪼개 타격하고 +10 TK 충전.'
      },
      {
        id: 'bg_vm_charge', name: '백그라운드 VM 충전', type: 'ORACLE', kind: 'support',
        cost: 25, power: 0, vfx: 'BUFF_AURA', intensity: 'medium',
        effects: { nextBoost: 1.40, selfTk: 15 },
        desc: '다음 공격 위력 +40% 증폭 충전 및 +15 TK 확보.'
      },
      {
        id: 'parallel_50', name: '병렬 리서치 4연사', type: 'ORACLE', kind: 'attack',
        cost: 35, power: 22, hits: 4, vfx: 'MULTI_STRIKE', intensity: 'medium',
        effects: {},
        desc: '슬라이드·데이터 카드 4연속 발사 (위력 22 × 4회, 패시브 적용).'
      },
      {
        id: 'fullstack_deck', name: '풀스택 데크 납품', type: 'ORACLE', kind: 'attack',
        cost: 55, power: 130, vfx: 'ULT_CINEMATIC', intensity: 'ultimate',
        effects: { selfStat: { spd: -25, turns: 1 } },
        desc: '압도적 결과물 투하! 대신 다음 1턴간 자신 SPD -25%.'
      }
    ]
  },
  {
    id: '10_genspark',
    num: '11',
    name: '젠스파크',
    en: 'Genspark Super Agent',
    dev: 'Genspark',
    type: 'ORACLE',
    role: '초고화력 유리대포',
    img: './assets/images/10_genspark.jpg',
    stats: { hp: 110, tk: 100, atk: 95, def: 74, spd: 90 },
    passive: {
      id: 'moa_fusion',
      name: 'Mixture-of-Agents',
      desc: '모든 공격 스킬 위력 +12%, 대신 유료 스킬 TK 소모 +5 (고화력·고연비).'
    },
    skills: [
      {
        id: 'spark_search', name: '스파크 검색', type: 'ORACLE', kind: 'attack',
        cost: 0, power: 42, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 14 },
        desc: '빠른 스파크 광탄으로 타격하며 +14 TK 대량 충전.'
      },
      {
        id: 'call_for_me', name: 'AI 전화 대행', type: 'LIFE', kind: 'attack',
        cost: 30, power: 68, vfx: 'SHOCKWAVE', intensity: 'medium',
        effects: { status: { id: 'HALLUCINATION', chance: 0.40 } },
        desc: '라이프 속성 대리 통화. 40% 확률로 🌀 환각 부여.'
      },
      {
        id: 'allinone_slide', name: '올인원 슬라이드 폭격', type: 'ORACLE', kind: 'attack',
        cost: 35, power: 80, vfx: 'BEAM', intensity: 'medium',
        effects: { bonusCrit: 0.22 },
        desc: '치명타 확률 +22%가 적용되는 고출력 워크스페이스 폭격.'
      },
      {
        id: 'super_hyper_fusion', name: '슈퍼 에이전트 하이퍼 퓨전', type: 'ORACLE', kind: 'attack',
        cost: 55, power: 126, vfx: 'ULT_CINEMATIC', intensity: 'ultimate',
        effects: {},
        desc: '수십 개 파운데이션 모델의 화력을 한 점에 쏟아붓는 최강 단일기.'
      }
    ]
  },
  {
    id: '11_perplexity',
    num: '12',
    name: '퍼플렉시티',
    en: 'Perplexity',
    dev: 'Perplexity',
    type: 'ORACLE',
    role: '초고속 팩트체크 저격수',
    img: './assets/images/11_perplexity.jpg',
    stats: { hp: 104, tk: 102, atk: 86, def: 75, spd: 95 },
    passive: {
      id: 'citation_shield',
      name: '출처 검증 (Citation)',
      desc: '🌀 환각 상태이상 완전 면역 + 버프 없는/해제된 상대에게 피해 +9%.'
    },
    skills: [
      {
        id: 'inline_cite', name: '인라인 출처 찌르기', type: 'ORACLE', kind: 'attack',
        cost: 0, power: 40, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 10 },
        desc: '정확한 각주 레이저로 타격하고 +10 TK 충전.'
      },
      {
        id: 'hey_plex', name: '헤이 플렉스 (갤럭시 호출)', type: 'LOCAL', kind: 'attack',
        cost: 20, power: 58, priority: 1, vfx: 'DASH_SLASH', intensity: 'medium',
        effects: {},
        desc: '우선도 +1 온디바이스 속성 저코스트 선공 견제기.'
      },
      {
        id: 'factcheck_dispel', name: '팩트체크 디스펠', type: 'ORACLE', kind: 'attack',
        cost: 30, power: 76, vfx: 'DEBUFF_GLITCH', intensity: 'medium',
        effects: { dispelEnemy: true },
        desc: '상대의 모든 버프와 🛡️ 승인 대기를 즉시 제거하며 타격.'
      },
      {
        id: 'deep_research_beam', name: '딥 리서치 풀 리포트', type: 'ORACLE', kind: 'attack',
        cost: 50, power: 118, vfx: 'BEAM', intensity: 'ultimate',
        effects: { ignoreDefBuff: true },
        desc: '상대의 DEF 상승 버프를 완전히 무시하는 관통 리서치 빔.'
      }
    ]
  },

  // ======================== CODE (5) ========================
  {
    id: '12_devin',
    num: '13',
    name: '데빈 2.0',
    en: 'Devin 2.0',
    dev: 'Cognition Labs',
    type: 'CODE',
    role: '무인 누적 성장 엔지니어',
    img: './assets/images/12_devin.jpg',
    stats: { hp: 110, tk: 100, atk: 86, def: 76, spd: 70 },
    passive: {
      id: 'auto_pipeline',
      name: '자율 파이프라인',
      desc: '턴이 지날 때마다 자신의 ATK가 +5%씩 영구 누적된다(최대 +25%).'
    },
    skills: [
      {
        id: 'issue_triage', name: '이슈 트리아지', type: 'CODE', kind: 'attack',
        cost: 0, power: 40, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 10 },
        desc: '티켓을 분류해 코드 패킷으로 타격하고 +10 TK 충전.'
      },
      {
        id: 'sandbox_build', name: '클라우드 샌드박스 빌드', type: 'CODE', kind: 'support',
        cost: 25, power: 0, vfx: 'BUFF_AURA', intensity: 'medium',
        effects: { selfStat: { def: 25, turns: 2 }, cleanse: true, selfHealPct: 12 },
        desc: '2턴간 DEF +25%, 디버프 해제 및 HP 12% 복구.'
      },
      {
        id: 'test_case_barrage', name: '테스트 케이스 폭격', type: 'CODE', kind: 'attack',
        cost: 35, power: 75, vfx: 'PROJECTILE', intensity: 'medium',
        effects: { status: { id: 'OVERLOAD', chance: 0.40 } },
        desc: '무한 테스트 스위트 실행! 40% 확률로 🔥 과부하 부여.'
      },
      {
        id: 'force_push', name: '무인 PR 머지 (Force Push)', type: 'CODE', kind: 'attack',
        cost: 55, power: 114, vfx: 'ULT_CINEMATIC', intensity: 'ultimate',
        effects: { executeThreshold: 0.35, executeBonus: 1.25 },
        desc: '상대 HP가 35% 이하이면 위력 +25%의 마무리 일격.'
      }
    ]
  },
  {
    id: '13_openai_codex',
    num: '14',
    name: '오픈AI 코덱스',
    en: 'OpenAI Codex',
    dev: 'OpenAI',
    type: 'CODE',
    role: '병렬 컨테이너 고속 딜러',
    img: './assets/images/13_openai_codex.png',
    stats: { hp: 108, tk: 100, atk: 90, def: 74, spd: 86 },
    passive: {
      id: 'parallel_container',
      name: '병렬 컨테이너',
      desc: '같은 턴에 상대보다 먼저 공격하면 치명타 확률 +20%.'
    },
    skills: [
      {
        id: 'fast_patch', name: '패스트 패치', type: 'CODE', kind: 'attack',
        cost: 0, power: 42, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 10 },
        desc: '빠른 핫픽스 패킷으로 타격하고 +10 TK 충전.'
      },
      {
        id: 'multi_branch', name: '멀티 브랜치 포크', type: 'CODE', kind: 'support',
        cost: 25, power: 0, vfx: 'BUFF_AURA', intensity: 'medium',
        effects: { selfStat: { spd: 30, turns: 2 }, selfStat2: { atk: 15, turns: 2 } },
        desc: '2턴간 SPD +30% 및 ATK +15% 고속 부스트.'
      },
      {
        id: 'parallel_diff', name: '병렬 디프 스트라이크', type: 'CODE', kind: 'attack',
        cost: 35, power: 30, hits: 3, vfx: 'MULTI_STRIKE', intensity: 'medium',
        effects: {},
        desc: '3개 컨테이너에서 동시 Diff 타격 (위력 30 × 3회, 독립 치명타).'
      },
      {
        id: 'full_test_sweep', name: '클라우드 풀 테스트 스윕', type: 'CODE', kind: 'attack',
        cost: 55, power: 120, vfx: 'BEAM', intensity: 'ultimate',
        effects: { status: { id: 'RATE_LIMIT', chance: 0.35 } },
        desc: '전 구간 테스트 광선. 35% 확률로 ⚡ 레이트 리밋 부여.'
      }
    ]
  },
  {
    id: '14_claude_code',
    num: '15',
    name: '클로드 코드',
    en: 'Claude Code',
    dev: 'Anthropic',
    type: 'CODE',
    role: '정밀 리팩터링·방어 관통',
    img: './assets/images/14_claude_code.jpg',
    stats: { hp: 112, tk: 105, atk: 87, def: 78, spd: 78 },
    passive: {
      id: 'arch_insight',
      name: '아키텍처 통찰',
      desc: '모든 공격이 상대 DEF의 11%를 영구적으로 관통한다.'
    },
    skills: [
      {
        id: 'terminal_grep', name: '터미널 grep', type: 'CODE', kind: 'attack',
        cost: 0, power: 40, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 10 },
        desc: '약점 코드를 찾아 정밀 타격하고 +10 TK 충전.'
      },
      {
        id: 'mcp_chain', name: 'MCP 서버 체인', type: 'CODE', kind: 'support',
        cost: 25, power: 0, vfx: 'BUFF_AURA', intensity: 'medium',
        effects: { nextFree: true, nextBoost: 1.24 },
        desc: '다음 공격 스킬의 TK 소모 0 + 위력 +24% 증폭.'
      },
      {
        id: 'mass_refactor', name: '대규모 리팩터링', type: 'CODE', kind: 'attack',
        cost: 35, power: 80, vfx: 'DASH_SLASH', intensity: 'medium',
        effects: { enemyStatChance: { stat: 'def', val: -20, turns: 2, chance: 0.55 } },
        desc: '구조를 해체하는 참격. 55% 확률로 2턴간 상대 DEF -20%.'
      },
      {
        id: 'subagent_swarm', name: '서브에이전트 스웜 실행', type: 'CODE', kind: 'attack',
        cost: 55, power: 116, vfx: 'ORBIT_SWARM', intensity: 'ultimate',
        effects: { status: { id: 'OVERLOAD', chance: 0.35 } },
        desc: '서브에이전트 군집 일제 타격. 35% 확률로 🔥 과부하 부여.'
      }
    ]
  },
  {
    id: '15_github_copilot',
    num: '16',
    name: '깃허브 코파일럿',
    en: 'GitHub Copilot',
    dev: 'GitHub / Microsoft',
    type: 'CODE',
    role: '안정형·지연 폭격 전략가',
    img: './assets/images/15_github_copilot.jpg',
    stats: { hp: 108, tk: 108, atk: 76, def: 78, spd: 70 },
    passive: {
      id: 'gh_actions_async',
      name: 'GitHub Actions 비동기',
      desc: 'HP가 50% 이하로 떨어지는 순간(1회) +25 TK & 🛡️ 승인 대기 획득. (3vs3 교체 시 최대 2회 팀원에게 +20 TK & 🛡️ 승인 대기 전달)'
    },
    skills: [
      {
        id: 'inline_complete', name: '인라인 자동완성', type: 'CODE', kind: 'attack',
        cost: 0, power: 38, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 14 },
        desc: '경쾌한 픽셀 블록 타격 +14 TK 충전.'
      },
      {
        id: 'issue_to_pr', name: '이슈-투-PR 예약', type: 'CODE', kind: 'support',
        cost: 28, power: 0, vfx: 'BUFF_AURA', intensity: 'medium',
        effects: { delayedHit: { delay: 2, power: 62, type: 'CODE', name: '비동기 PR 폭격' }, selfStat: { def: 15, turns: 2 } },
        desc: '2턴 뒤 위력 62의 비동기 PR 폭격 예약 + 2턴간 DEF +15%.'
      },
      {
        id: 'agent_debug', name: '에이전트 모드 디버깅', type: 'CODE', kind: 'attack',
        cost: 30, power: 70, vfx: 'DASH_SLASH', intensity: 'medium',
        effects: { cleanse: true },
        desc: '자신의 디버프 상태이상을 즉시 해제하며 공격.'
      },
      {
        id: 'cicd_deploy', name: '멀티 모델 CI/CD 배포', type: 'CODE', kind: 'attack',
        cost: 52, power: 102, vfx: 'ULT_CINEMATIC', intensity: 'ultimate',
        effects: { selfHealPct: 10 },
        desc: '강력한 배포 폭격과 동시에 자신의 HP 10% 회복.'
      }
    ]
  },
  {
    id: '16_cursor',
    num: '17',
    name: '커서',
    en: 'Cursor',
    dev: 'Cursor (Anysphere)',
    type: 'CODE',
    role: '최속 치명타 스페셜리스트',
    img: './assets/images/16_cursor.png',
    stats: { hp: 106, tk: 97, atk: 89, def: 73, spd: 98 },
    passive: {
      id: 'cursor_worktree',
      name: 'Cursor 3 워크트리',
      desc: '전투 1~2턴 동안 회피율 +20%의 잔상 효과를 유지한다.'
    },
    skills: [
      {
        id: 'tab_jump', name: '탭 자동 점프', type: 'CODE', kind: 'attack',
        cost: 0, power: 40, priority: 1, vfx: 'DASH_SLASH', intensity: 'light',
        effects: { selfTk: 10 },
        desc: '우선도 +1 최속 기본기. +10 TK 충전.'
      },
      {
        id: 'cursorrules_tune', name: '.cursorrules 튜닝', type: 'CODE', kind: 'support',
        cost: 20, power: 0, vfx: 'BUFF_AURA', intensity: 'medium',
        effects: { selfCritBuff: { val: 0.35, turns: 2 }, selfStat: { atk: 15, turns: 2 } },
        desc: '2턴간 치명타 확률 +35% 및 ATK +15%.'
      },
      {
        id: 'composer_slash', name: '컴포저 멀티파일 슬래시', type: 'CODE', kind: 'attack',
        cost: 35, power: 80, vfx: 'DASH_SLASH', intensity: 'medium',
        effects: { shieldBreaker: 1.25 },
        desc: '상대가 방어막 상태면 파괴하며 위력 +25%.'
      },
      {
        id: 'parallel_overdrive', name: '병렬 에이전트 오버드라이브', type: 'CODE', kind: 'attack',
        cost: 55, power: 114, vfx: 'ULT_CINEMATIC', intensity: 'ultimate',
        effects: { fasterBonus: 1.18 },
        desc: '자신의 SPD가 상대보다 높으면 위력 +18% 증폭.'
      }
    ]
  },

  // ======================== LOCAL (3) ========================
  {
    id: '05_apple_intelligence',
    num: '18',
    name: '애플 인텔리전스',
    en: 'Apple Intelligence',
    dev: 'Apple',
    type: 'LOCAL',
    role: '절대 방어·반격 요새',
    img: './assets/images/05_apple_intelligence.png',
    stats: { hp: 123, tk: 100, atk: 86, def: 96, spd: 60 },
    passive: {
      id: 'private_cloud',
      name: 'Private Cloud Compute',
      desc: '상대의 상태이상 적중 확률을 35% 경감하고, 지속 시간 -1턴(최소 1턴).'
    },
    skills: [
      {
        id: 'ondevice_context', name: '온디바이스 맥락 인식', type: 'LOCAL', kind: 'attack',
        cost: 0, power: 40, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 10 },
        desc: '기기 내 맥락을 분석해 타격하고 +10 TK 충전.'
      },
      {
        id: 'privacy_firewall', name: '프라이버시 방화벽', type: 'LOCAL', kind: 'support',
        cost: 25, power: 0, vfx: 'SHIELD_DOME', intensity: 'medium',
        effects: { selfApproval: true, selfStat: { def: 30, turns: 2 } },
        desc: '🛡️ 승인 대기 부여 + 2턴간 DEF +30%.'
      },
      {
        id: 'app_intent_lock', name: '시스템 앱 인텐트 제어', type: 'LOCAL', kind: 'attack',
        cost: 35, power: 78, vfx: 'DEBUFF_GLITCH', intensity: 'medium',
        effects: { status: { id: 'BLOCKED', chance: 0.60 } },
        desc: 'OS 레벨 제어 타격. 60% 확률로 1턴 🔒 접근 차단.'
      },
      {
        id: 'neural_burst', name: '애플 실리콘 뉴럴 버스트', type: 'LOCAL', kind: 'attack',
        cost: 55, power: 122, vfx: 'BEAM', intensity: 'ultimate',
        effects: { useDefAsAtk: true },
        desc: '자신의 높은 DEF 수치를 ATK 대신 적용해 방출하는 요새형 필살기!'
      }
    ]
  },
  {
    id: '17_openclaw',
    num: '19',
    name: '오픈클로',
    en: 'OpenClaw',
    dev: 'OpenClaw Community',
    type: 'LOCAL',
    role: '로컬 주권·카운터 브루저',
    img: './assets/images/17_openclaw.png',
    stats: { hp: 118, tk: 98, atk: 89, def: 86, spd: 72 },
    passive: {
      id: 'self_hosted',
      name: '셀프 호스팅 주권',
      desc: '☁️ 클라우드 및 📱 라이프 속성 공격을 받을 때 피해량 -15%.'
    },
    skills: [
      {
        id: 'local_shell', name: '로컬 셸 타격', type: 'LOCAL', kind: 'attack',
        cost: 0, power: 42, vfx: 'DASH_SLASH', intensity: 'light',
        effects: { selfTk: 10 },
        desc: '집게발로 로컬 터미널 강타 +10 TK 충전.'
      },
      {
        id: 'oss_audit', name: '오픈소스 코드 감사', type: 'LOCAL', kind: 'support',
        cost: 20, power: 0, vfx: 'DEBUFF_GLITCH', intensity: 'medium',
        effects: { dispelEnemy: true, enemyStat: { def: -20, turns: 2 } },
        desc: '상대의 모든 버프/방어막 제거 + 2턴간 상대 DEF -20%.'
      },
      {
        id: 'telegram_cmd', name: '텔레그램 원격 지령', type: 'LOCAL', kind: 'attack',
        cost: 35, power: 82, vfx: 'SHOCKWAVE', intensity: 'medium',
        effects: { status: { id: 'RATE_LIMIT', chance: 0.40 } },
        desc: '원격 메신저 지령 폭격. 40% 확률로 ⚡ 레이트 리밋 부여.'
      },
      {
        id: 'exfoliate_root', name: '풀 루트 권한 (EXFOLIATE!)', type: 'LOCAL', kind: 'attack',
        cost: 55, power: 132, vfx: 'ULT_CINEMATIC', intensity: 'ultimate',
        effects: { recoilPct: 5 },
        desc: '초강력 루트 권한 해방! 반동으로 자신 최대 HP 5% 소모.'
      }
    ]
  },
  {
    id: '20_skt_aster_adot',
    num: '20',
    name: 'SKT 에이닷',
    en: 'SKT A. & Aster',
    dev: 'SK Telecom',
    type: 'LOCAL',
    role: '마나 번·전략 서포터',
    img: './assets/images/20_skt_aster_adot.jpg',
    stats: { hp: 117, tk: 105, atk: 80, def: 77, spd: 75 },
    passive: {
      id: 'call_summary_drain',
      name: '통화 녹음·요약',
      desc: '상대가 공격 스킬을 사용할 때마다 상대 보유 TK를 최대 6 흡수해 자신에게 충전한다.'
    },
    skills: [
      {
        id: 'ai_note', name: 'AI 노트 기록', type: 'LOCAL', kind: 'attack',
        cost: 0, power: 40, vfx: 'PROJECTILE', intensity: 'light',
        effects: { selfTk: 12 },
        desc: '음파 노트로 타격하며 +12 TK를 회복.'
      },
      {
        id: 'multi_llm_switch', name: '멀티 LLM 스위칭', type: 'ORACLE', kind: 'support',
        cost: 25, power: 0, vfx: 'BUFF_AURA', intensity: 'medium',
        effects: { selfStat: { atk: 25, turns: 2 }, selfStat2: { spd: 15, turns: 2 } },
        desc: '최적 모델 전환! 2턴간 ATK +25%, SPD +15%.'
      },
      {
        id: 'call_intercept', name: '통화 인터셉트', type: 'LOCAL', kind: 'attack',
        cost: 35, power: 76, vfx: 'SHOCKWAVE', intensity: 'medium',
        effects: { drainEnemyTk: 22 },
        desc: '상대의 토큰을 22 즉시 소멸시키는 마나 번 공격!'
      },
      {
        id: 'aster_pivot', name: '에스터 피벗: 사내 총동원', type: 'LOCAL', kind: 'attack',
        cost: 55, power: 112, vfx: 'ORBIT_SWARM', intensity: 'ultimate',
        effects: { status: { id: 'RATE_LIMIT', chance: 0.40 } },
        desc: '1인 1에이전트 총공격. 40% 확률로 ⚡ 레이트 리밋 부여.'
      }
    ]
  }
];

export const AGENT_MAP = Object.fromEntries(AGENTS.map(a => [a.id, a]));
