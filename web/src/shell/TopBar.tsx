import { AskButton } from './AskButton';
import { ConnectionStatus } from './ConnectionStatus';
import { BrandMark } from './Sidebar';
import { ThemeToggle } from './ThemeToggle';

// The header above every page: the theme control and the «سؤال» entry point (not on /ask, where the
// page is the question). Under 900px there is no sidebar, so it carries the name and the connection
// state too. Each page writes its own <h1> below it.
export function TopBar(props: { narrow: boolean; ask: boolean }) {
  return (
    <header class="topbar">
      {props.narrow && (
        <div class="topbar-brand">
          <BrandMark />
          <span class="brand">يومي</span>
          <ConnectionStatus />
        </div>
      )}
      <div class="topbar-actions">
        <ThemeToggle compact />
        {props.ask && <AskButton />}
      </div>
    </header>
  );
}
