// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';

import { PlanForm } from '../../src/pages/focus/PlanForm';

// R-handover M-18 (WCAG 3.3.1, 1.3.1): an error of the plan form was a detached <p role="alert">, so a
// screen reader on the field never heard why it was refused, and the form had no noValidate, so the
// browser's own English bubbles came first. Each error is now on its field (aria-invalid and
// aria-describedby), and the first field in error takes the focus.

function form(onSave = vi.fn(async (): Promise<string | null> => null)) {
  const { container } = render(<PlanForm online habits={[]} goalRef={null} onSave={onSave} />);
  return { onSave, form: container.querySelector('form') as HTMLFormElement };
}

const describedBy = (el: HTMLElement): string =>
  (el.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');

describe('the plan form (R-handover M-18)', () => {
  it('has noValidate, so the browser shows no bubble of its own', () => {
    expect(form().form.noValidate).toBe(true);
  });

  it('an empty title is said on the title field, which takes the focus, and nothing is sent', async () => {
    const { onSave, form: el } = form();
    fireEvent.submit(el);
    const title = screen.getByLabelText('عنوان الخطة');
    await waitFor(() => expect(title.getAttribute('aria-invalid')).toBe('true'));
    expect(describedBy(title)).toContain('العنوان مطلوب');
    expect(document.activeElement).toBe(title);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('minutes out of range are said on the minutes field', async () => {
    const { onSave, form: el } = form();
    fireEvent.input(screen.getByLabelText('عنوان الخطة'), { target: { value: 'خطة' } });
    fireEvent.input(screen.getByLabelText('الدقائق'), { target: { value: '3' } });
    fireEvent.submit(el);
    const minutes = screen.getByLabelText('الدقائق');
    await waitFor(() => expect(minutes.getAttribute('aria-invalid')).toBe('true'));
    expect(describedBy(minutes)).toMatch(/المدة من .* إلى .*دقيقة/);
    expect(screen.getByLabelText('عنوان الخطة').getAttribute('aria-invalid')).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('minutes typed with Arabic-Indic digits are read: «٣٠» is 30 and is sent (R-handover m-5)', async () => {
    const { onSave, form: el } = form();
    fireEvent.input(screen.getByLabelText('عنوان الخطة'), { target: { value: 'خطة' } });
    fireEvent.input(screen.getByLabelText('الدقائق'), { target: { value: '٣٠' } });
    fireEvent.submit(el);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('الدقائق').getAttribute('aria-invalid')).toBeNull();
    expect(JSON.stringify(onSave.mock.calls[0])).toContain('30');
  });

  it('days without a time are said on the time field', async () => {
    const { onSave, form: el } = form();
    fireEvent.input(screen.getByLabelText('عنوان الخطة'), { target: { value: 'خطة' } });
    fireEvent.click(screen.getAllByRole('button', { pressed: false }).find((b) => b.textContent === 'الأحد') as HTMLElement);
    fireEvent.submit(el);
    const time = screen.getByLabelText('وقت البدء');
    await waitFor(() => expect(time.getAttribute('aria-invalid')).toBe('true'));
    expect(describedBy(time)).toContain('الأيام والوقت معاً أو بدونهما');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('typing in a field in error clears its error', async () => {
    const { form: el } = form();
    fireEvent.submit(el);
    const title = screen.getByLabelText('عنوان الخطة');
    await waitFor(() => expect(title.getAttribute('aria-invalid')).toBe('true'));
    fireEvent.input(title, { target: { value: 'خ' } });
    await waitFor(() => expect(title.getAttribute('aria-invalid')).toBeNull());
  });

  it('a refusal of the server stays one alert beside the button', async () => {
    const { form: el } = form(vi.fn(async () => 'لم تُحفظ الخطة'));
    fireEvent.input(screen.getByLabelText('عنوان الخطة'), { target: { value: 'خطة' } });
    fireEvent.submit(el);
    expect((await screen.findByRole('alert')).textContent).toBe('لم تُحفظ الخطة');
  });
});
