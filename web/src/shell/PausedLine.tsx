import { Button } from '../ui/Button';
import { resumeRun } from './session';

/** The line a session's own page shows while the session is paused from the bar: what it is, and the way on. */
export function PausedLine() {
  return (
    <div class="paused-line" role="status">
      <span>الجلسة متوقفة مؤقتاً</span>
      <Button onClick={() => void resumeRun()}>استئناف</Button>
    </div>
  );
}
