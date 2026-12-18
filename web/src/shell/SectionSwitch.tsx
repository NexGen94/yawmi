import { isActive, sectionOf } from './nav';

/** On a phone, the pages of «اليوم» and «التقدّم» open with a switch between them, above the page. The pages of
 *  «الجلسات» (التركيز · التنفّس · التأمل) have it on every screen, since the menu holds the three as one item
 *  (D-171 #13). Links, not tabs: each one is a page. */
export function SectionSwitch({ path, wide = false }: { path: string; wide?: boolean }) {
  const section = sectionOf(path);
  if (section === null || (wide && section.id !== 'sessions')) return null;
  return (
    <nav class="section-switch" aria-label={`أقسام ${section.title}`}>
      <ul role="list">
        {section.items.map((link) => (
          <li key={link.href}>
            <a href={link.href} aria-current={isActive(link.href, path) ? 'page' : undefined}>
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
