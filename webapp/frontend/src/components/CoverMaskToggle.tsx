import { Eye, EyeSlash } from 'react-bootstrap-icons';
import { useCoverMask } from '../theme/coverMaskContext';
import StableLabel from './ui/StableLabel';

const CoverMaskToggle = () => {
  const { maskAll, toggleMaskAll } = useCoverMask();

  return (
    <button
      type="button"
      onClick={toggleMaskAll}
      className="theme-toggle-btn"
      aria-label={maskAll ? '모든 표지 보기' : '모든 표지 가리기'}
      title={maskAll ? '모든 표지를 다시 표시합니다' : '성인 등급과 상관없이 모든 표지를 가립니다'}
    >
      <span className="theme-toggle-btn__icon">
        {maskAll ? <Eye size={15} /> : <EyeSlash size={15} />}
      </span>
      {/* 옆 테마 버튼('라이트')처럼 누르면 일어날 일을 쓴다 — '표지 숨김'은 상태로 읽혀 카드의 '표지 보기'와 문법이 달랐다. */}
      <StableLabel current={maskAll ? '표지 보기' : '표지 가리기'} options={['표지 보기', '표지 가리기']} />
    </button>
  );
};

export default CoverMaskToggle;
