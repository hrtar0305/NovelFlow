import { useLocation } from 'react-router-dom';
import { formatDateDot } from '../../utils/format';

/**
 * 수집하지 않은 날짜 주소로 들어와 최신일로 옮겨졌을 때 그 사실을 한 줄 알린다 — 예전엔 말없이 다른 날짜가 떠 링크가 틀린 줄 알았다
 * (2026-12-06 점검: '/novels/rankings/2025-01-01'). 옮기는 쪽이 format.missingDateState 로 state 를 단다. 다른 날짜로 옮기면 사라진다.
 */
export default function MissingDateNote() {
  const missing = (useLocation().state as { missingDate?: string } | null)?.missingDate;
  return missing ? <p className="date-note">{formatDateDot(missing)}은 수집하지 않은 날이라 가장 최근 수집일을 보여 드립니다.</p> : null;
}
