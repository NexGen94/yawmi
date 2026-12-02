// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AiLine } from '../src/pages/home/AiLine';
import { InstallCard } from '../src/pages/home/InstallCard';
import { resetInstallForTests } from '../src/pages/home/install';

// aria-controls names an element: while the disclosure is folded the element is not drawn, so the attribute
// must not point at an id that is not in the page (WAI-ARIA 1.2: it must refer to elements in the same document).

function controlled(button: HTMLElement): { id: string | null; found: boolean } {
  const id = button.getAttribute('aria-controls');
  return { id, found: id !== null && document.getElementById(id) !== null };
}

beforeEach(() => {
  localStorage.clear();
  resetInstallForTests();
});
afterEach(cleanup);

describe('disclosures: aria-controls never names a missing element', () => {
  it('«لماذا هذا؟» has no aria-controls while folded and one that exists once open', () => {
    render(<AiLine text="سطر" from="من أي بيانات: أيام." onHide={() => undefined} />);
    const why = screen.getByRole('button', { name: 'لماذا هذا؟' });
    expect(why.getAttribute('aria-expanded')).toBe('false');
    expect(why.hasAttribute('aria-controls')).toBe(false);
    fireEvent.click(why);
    expect(why.getAttribute('aria-expanded')).toBe('true');
    expect(controlled(why).found).toBe(true);
  });

  it('«كيف أثبّت؟» has no aria-controls while folded and one that exists once open', () => {
    localStorage.setItem('yawmi.install', 'offered');
    resetInstallForTests();
    render(<InstallCard />);
    const how = screen.getByRole('button', { name: 'كيف أثبّت؟' });
    expect(how.getAttribute('aria-expanded')).toBe('false');
    expect(how.hasAttribute('aria-controls')).toBe(false);
    fireEvent.click(how);
    expect(how.getAttribute('aria-expanded')).toBe('true');
    expect(controlled(how).found).toBe(true);
  });
});
