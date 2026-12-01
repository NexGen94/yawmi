import { AskButton } from './AskButton';
import { ConnectionStatus } from './ConnectionStatus';
import { FOOT } from './nav';
import { Icon } from './NavList';
import { BrandMark } from './Sidebar';
import { ThemeToggle } from './ThemeToggle';

// The header above every page. Wide (640px and up): the theme control and the «سؤال» capsule with
// Ctrl+K (not on /ask, where the page is the question). Phone: the name at the start and, at the end,
// ONE capsule with «سؤال» (round), the connection state and the settings. Each page writes its own
// <h1> below it.
export function TopBar(props: { narrow: boolean; ask: boolean }) {
  if (props.narrow) {
    return (
      <header class="topbar topbar-phone">
        <div class="topbar-brand">
          <BrandMark />
          <span class="brand">يومي</span>
        </div>
        <div class="phone-capsule">
          {props.ask && <AskButton round />}
          <ConnectionStatus />
          <a class="capsule-settings" href={FOOT.settings.href} aria-label={FOOT.settings.label}>
            <Icon d={FOOT.settings.icon} />
          </a>
        </div>
      </header>
    );
  }
  return (
    <header class="topbar">
      <div class="topbar-actions">
        <ThemeToggle compact />
        {props.ask && <AskButton />}
      </div>
    </header>
  );
}
