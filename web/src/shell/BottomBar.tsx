import { ICONS, tabOf, TABS } from './nav';
import { Icon } from './NavList';
import { openQuickLog } from './overlays';

// Under 640px: four tabs in a bar fixed at the bottom, and the round «+» beside it, which opens the
// quick log. «التقدّم» leads to the habits and holds the goals and the review; «الجلسات» leads to the
// focus and holds the breathing. «سؤال» and the settings are in the header.
export function BottomBar({ path }: { path: string }) {
  const current = tabOf(path);
  return (
    <nav class="bottom-bar" aria-label="التنقل الرئيسي">
      <div class="bar-tabs">
        {TABS.map((tab) => (
          <a key={tab.key} class="bar-item" href={tab.href} aria-current={current === tab.key ? 'page' : undefined}>
            <Icon d={tab.icon} />
            <span class="bar-label">{tab.label}</span>
          </a>
        ))}
      </div>
      <button type="button" class="bar-plus" data-quick-log-opener aria-label="تسجيل سريع" onClick={openQuickLog}>
        <Icon d={ICONS.plus} />
      </button>
    </nav>
  );
}
