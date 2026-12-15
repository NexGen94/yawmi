import { Icon } from '../ui/Icon';
import { tabOf, TABS } from './nav';
import { openQuickLog } from './overlays';

// Under 640px: one floating bar at the bottom (D-172): four tabs (the open one grows and shows its word) and ONE
// round primary button beside them, which opens the quick log. «التقدّم» leads to the habits and holds the goals and
// the review; «الجلسات» leads to the focus and holds the breathing and the meditation. The search, «سؤال» and the
// settings are in the header's capsule.
export function BottomBar({ path }: { path: string }) {
  const current = tabOf(path);
  return (
    <nav class="bottom-bar" aria-label="التنقل الرئيسي">
      <div class="bar-tabs">
        {TABS.map((tab) => (
          <a key={tab.key} class="bar-item" href={tab.href} aria-current={current === tab.key ? 'page' : undefined}>
            <Icon name={tab.icon} />
            <span class="bar-label">{tab.label}</span>
          </a>
        ))}
      </div>
      <button type="button" class="bar-plus" data-quick-log-opener="" aria-label="تسجيل سريع" onClick={openQuickLog}>
        <Icon name="plus" size={24} />
      </button>
    </nav>
  );
}
