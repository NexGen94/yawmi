// «بدء تركيز N دقيقة» (V3-05, plan 3.2): one link for the morning's dock and the board's next step. With a positive
// planned figure the session starts here, through V3-02's one-session `beginFocus`, and the focus page opens on it;
// without one (none, or 0) the link opens the focus page as it is.

import { useLocation } from 'preact-iso';
import { useRef } from 'preact/hooks';

import { fmt } from '../../lib/format';
import { Icon } from '../../ui/Icon';
import { timer } from '../../ui/icons';
import { focusHref, focusMinutes, startPlannedFocus } from './focus-link';

export function FocusStart({ planned, class: className }: { planned: number | null | undefined; class: string }) {
  const { route } = useLocation();
  // a start under way: a second press starts nothing more
  const starting = useRef(false);
  const minutes = focusMinutes(planned);
  return (
    <a
      class={className}
      href={focusHref(minutes)}
      onClick={(e) => {
        // A modified click (new tab) keeps the plain link. The router's click listener sits on `window` and does
        // not honour preventDefault, so the click stops here.
        if (minutes === null || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        e.stopPropagation();
        if (starting.current) return;
        starting.current = true;
        void startPlannedFocus(minutes, (href) => route(href)).finally(() => {
          starting.current = false;
        });
      }}
    >
      <Icon icon={timer} size={16} />
      {minutes === null ? 'بدء تركيز' : `بدء تركيز ${fmt.stat(minutes, 'minute')}`}
    </a>
  );
}
