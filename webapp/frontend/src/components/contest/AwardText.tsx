import { awardTier } from '../../utils/contestNovels';

/**
 * 수상 표기: 제목 위 작은 굵은 코랄 글자(머리말), 대상 · 최우수상은 코랄 채움 라벨. 표 · 모바일 행 · 작품 상세 같음. 본선은 흐린 글자.
 * 제목 아래 점 · 알약 · 막대 태그와 표지 띠는 눈에 띄지 않거나 어색했다(사용자 2026-12-06, 여섯 번 검토 끝에 머리말).
 * 표지 위 쇼케이스 칩(contest-award-chip)도 같은 꼴 — 채움 라벨 + 어두운 칩의 코랄 글자.
 */
export default function AwardText({ award }: { award?: string | null }) {
  if (!award) return null;
  return <span className={`award-text award-text--${awardTier(award)}`}>{award}</span>;
}
