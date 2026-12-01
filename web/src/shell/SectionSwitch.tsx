import { isActive, sectionOf } from './nav';

/** On a phone, the pages of «التقدّم» (العادات · الأهداف · المراجعة) and of «الجلسات» (التركيز ·
 *  التنفّس) open with a switch between them, above the page. Links, not tabs: each one is a page. */
export function SectionSwitch({ path }: { path: string }) {
  const section = sectionOf(path);
  if (section === null) return null;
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
