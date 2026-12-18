// @vitest-environment happy-dom
// «⋯» (V3-04): a choice in the panel closes it, and the focus goes back to the button instead of staying on a
// control that is now hidden (the keyboard user would otherwise be left on nothing).
import { fireEvent, render, screen } from '@testing-library/preact';
import { expect, it, vi } from 'vitest';

import { MoreMenu } from '../../src/ui/MoreMenu';

it('a choice in the panel closes it and gives the focus back to «⋯»', () => {
  const skip = vi.fn();
  render(
    <MoreMenu label="خيارات: القراءة">
      <button type="button" onClick={skip}>
        تخطي
      </button>
    </MoreMenu>,
  );
  const more = screen.getByRole('button', { name: 'خيارات: القراءة' });
  fireEvent.click(more);
  const choice = screen.getByRole('button', { name: 'تخطي' });
  choice.focus();
  fireEvent.click(choice);
  expect(skip).toHaveBeenCalledOnce();
  expect(more.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(more);
});
