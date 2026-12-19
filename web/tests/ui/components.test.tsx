// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { useState } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Badge } from '../../src/ui/Badge';
import { Button } from '../../src/ui/Button';
import { Card } from '../../src/ui/Card';
import { CheckRow } from '../../src/ui/CheckRow';
import { Chips } from '../../src/ui/Chips';
import { Dialog } from '../../src/ui/Dialog';
import { Disclosure } from '../../src/ui/Disclosure';
import { Drawer } from '../../src/ui/Drawer';
import { Field } from '../../src/ui/Field';
import { HeroCard } from '../../src/ui/HeroCard';
import { Segmented } from '../../src/ui/Segmented';
import { Skeleton } from '../../src/ui/Skeleton';
import { Slider } from '../../src/ui/Slider';
import { StateFrame } from '../../src/ui/StateFrame';
import { Toast } from '../../src/ui/Toast';

const styles = resolve(import.meta.dirname, '..', '..', 'src', 'styles');
const css = (name: string): string => readFileSync(join(styles, name), 'utf8');

/** Loads the real tokens and component styles into the document, so computed sizes come from
 *  the stylesheets the app ships (happy-dom resolves var()). */
function withStyles(): void {
  const style = document.createElement('style');
  style.textContent = css('tokens.css') + '\n' + css('components.css');
  document.head.append(style);
}

describe('StateFrame', () => {
  const noop = (): void => undefined;

  it('loading: busy, a hidden status for screen readers, skeletons, and no content', () => {
    const { container } = render(
      <StateFrame state="loading" emptyText="لا عادات بعد" onRetry={noop}>
        <p>المحتوى</p>
      </StateFrame>,
    );
    const frame = container.firstElementChild;
    expect(frame?.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('status').textContent).toContain('جارٍ التحميل');
    expect(container.querySelector('.skeleton')).toBeTruthy();
    expect(screen.queryByText('المحتوى')).toBeNull();
  });

  it('loading uses the skeleton the page passes, sized like its content', () => {
    const { container } = render(
      <StateFrame state="loading" emptyText="أ" onRetry={noop} skeleton={<Skeleton blockSize="120px" />}>
        <p>المحتوى</p>
      </StateFrame>,
    );
    const skeletons = container.querySelectorAll('.skeleton');
    expect(skeletons).toHaveLength(1);
    expect((skeletons[0] as HTMLElement).style.blockSize).toBe('120px');
  });

  // V3-13 (D-159, D-188): a page with nothing to show keeps its frame, as V3-00 does: the empty words in a card across the
  // content (`<section class="card"><div class="empty">`), and a failed load in a card across it too (`.card.err-card`).
  it('empty with emptyCard: the empty words are a card of the page, not a bare centred column', () => {
    const { container } = render(
      <StateFrame state="ready" empty emptyCard emptyText="لا عادات بعد" onRetry={noop}>
        <p>المحتوى</p>
      </StateFrame>,
    );
    const block = container.querySelector('.state-empty');
    expect(block?.classList.contains('card')).toBe(true);
    expect(block?.textContent).toContain('لا عادات بعد');
  });

  it('empty without emptyCard (inside a card, a dialog, a menu) stays a bare block', () => {
    const { container } = render(
      <StateFrame state="ready" empty emptyText="لا عادات بعد" onRetry={noop}>
        <p>المحتوى</p>
      </StateFrame>,
    );
    expect(container.querySelector('.state-empty')?.classList.contains('card')).toBe(false);
  });

  /** The rule that draws the error (and the offline message with no copy) as a card. */
  const cardRule = (): string => /\.state-error,\s*\.state-offline\s*\{([^}]*)\}/.exec(css('components.css'))?.[1] ?? '';

  it('an error with no copy is a card across its frame, not a narrow one at the start of the line', () => {
    const rule = cardRule();
    expect(rule).toMatch(/background:\s*var\(--surface\)/);
    expect(rule).not.toMatch(/max-inline-size/);
  });

  it('ready: the content, not busy', () => {
    const { container } = render(
      <StateFrame state="ready" emptyText="لا عادات بعد" onRetry={noop}>
        <p>المحتوى</p>
      </StateFrame>,
    );
    expect(screen.getByText('المحتوى')).toBeTruthy();
    expect(container.firstElementChild?.getAttribute('aria-busy')).toBe('false');
  });

  it('empty: the sentence that says what is missing and the action that fills it', () => {
    render(
      <StateFrame
        state="ready"
        empty
        emptyText="لا عادات بعد."
        emptyAction={<Button variant="primary">عادة جديدة</Button>}
        onRetry={noop}
      >
        <p>المحتوى</p>
      </StateFrame>,
    );
    expect(screen.getByText('لا عادات بعد.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'عادة جديدة' })).toBeTruthy();
    expect(screen.queryByText('المحتوى')).toBeNull();
  });

  it('error: «تعذّر التحميل» in an alert region and «إعادة المحاولة», which calls onRetry once', () => {
    const onRetry = vi.fn();
    render(
      <StateFrame state="error" emptyText="أ" onRetry={onRetry}>
        <p>المحتوى</p>
      </StateFrame>,
    );
    expect(screen.getByRole('alert').textContent).toContain('تعذّر التحميل');
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('المحتوى')).toBeNull();
  });

  it('offline with a saved copy: the copy with the badge «نسخة محفوظة · بلا اتصال»', () => {
    render(
      <StateFrame state="offline" stale emptyText="أ" onRetry={noop}>
        <p>المحتوى</p>
      </StateFrame>,
    );
    expect(screen.getByText('المحتوى')).toBeTruthy();
    expect(screen.getByText('نسخة محفوظة · بلا اتصال')).toBeTruthy();
  });

  it('offline without a saved copy: «لا نسخة محفوظة بعد»', () => {
    render(
      <StateFrame state="offline" emptyText="أ" onRetry={noop}>
        <p>المحتوى</p>
      </StateFrame>,
    );
    expect(screen.getByText('لا نسخة محفوظة بعد')).toBeTruthy();
    expect(screen.queryByText('المحتوى')).toBeNull();
    // V3-13 (D-188): drawn as the error is, a card across the frame, so an offline page keeps its width too
    expect(screen.getByText('لا نسخة محفوظة بعد').closest('.state-message')?.classList.contains('state-offline')).toBe(true);
    expect(cardRule()).toMatch(/background:\s*var\(--surface\)/);
  });

  it('keeps the same outer element from loading to ready, so nothing remounts or jumps', () => {
    withStyles();
    const { container, rerender } = render(
      <StateFrame state="loading" emptyText="أ" onRetry={noop}>
        <p>المحتوى</p>
      </StateFrame>,
    );
    const before = container.firstElementChild as HTMLElement;
    expect(getComputedStyle(before).getPropertyValue('display')).toBe('flow-root');
    rerender(
      <StateFrame state="ready" emptyText="أ" onRetry={noop}>
        <p>المحتوى</p>
      </StateFrame>,
    );
    expect(container.firstElementChild).toBe(before);
  });
});

describe('Button', () => {
  it('is a real button, type="button" unless told otherwise, in the primary and quiet variants', () => {
    const onClick = vi.fn();
    render(
      <>
        <Button variant="primary" onClick={onClick}>
          حفظ الصباح
        </Button>
        <Button>إلغاء</Button>
        <Button type="submit">إرسال</Button>
      </>,
    );
    const primary = screen.getByRole('button', { name: 'حفظ الصباح' });
    expect(primary.getAttribute('type')).toBe('button');
    expect(primary.className).toContain('btn-primary');
    expect(screen.getByRole('button', { name: 'إلغاء' }).className).toContain('btn-quiet');
    expect(screen.getByRole('button', { name: 'إرسال' }).getAttribute('type')).toBe('submit');
    fireEvent.click(primary);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('primary and quiet are at least 44px tall, from --hit', () => {
    withStyles();
    render(
      <>
        <Button variant="primary">بارز</Button>
        <Button variant="quiet">هادئ</Button>
      </>,
    );
    for (const name of ['بارز', 'هادئ']) {
      expect(getComputedStyle(screen.getByRole('button', { name })).getPropertyValue('min-block-size')).toBe('44px');
    }
  });

  it('keeps the disabled look inside Dialog, Drawer and HeroCard', () => {
    withStyles();
    render(
      <>
        <HeroCard title="بطاقة بارزة">
          <Button variant="primary">بارز مفعّل في البطاقة</Button>
          <Button variant="primary" disabled>
            بارز معطّل في البطاقة
          </Button>
          <Button variant="quiet">هادئ مفعّل في البطاقة</Button>
          <Button variant="quiet" disabled>
            هادئ معطّل في البطاقة
          </Button>
        </HeroCard>
        <Dialog open title="حوار" onClose={() => undefined}>
          <Button variant="primary">بارز مفعّل في الحوار</Button>
          <Button variant="primary" disabled>
            بارز معطّل في الحوار
          </Button>
          <Button variant="quiet">هادئ مفعّل في الحوار</Button>
          <Button variant="quiet" disabled>
            هادئ معطّل في الحوار
          </Button>
        </Dialog>
        <Drawer open title="درج" onClose={() => undefined}>
          <Button variant="primary" disabled>
            بارز معطّل في الدرج
          </Button>
          <Button variant="quiet" disabled>
            هادئ معطّل في الدرج
          </Button>
        </Drawer>
      </>,
    );

    const disabledNames = [
      'بارز معطّل في البطاقة',
      'هادئ معطّل في البطاقة',
      'بارز معطّل في الحوار',
      'هادئ معطّل في الحوار',
      'بارز معطّل في الدرج',
      'هادئ معطّل في الدرج',
    ];
    for (const name of disabledNames) {
      const btn = screen.getByRole('button', { name, hidden: true });
      const style = getComputedStyle(btn);
      // Values of the beach palette (#71): --c-surface-2, --c-ink-2, --c-line.
      expect(style.getPropertyValue('background'), name).toBe('#EEF1F5');
      expect(style.getPropertyValue('color'), name).toBe('#2E3B46');
      // A hairline in --c-line and a lighter fade than before (R-handover M-4: 0.65 and no border read
      // as murky on the dark surfaces, about 3.9 to 1).
      expect(style.getPropertyValue('border-color'), name).toBe('#6E7983');
      expect(style.getPropertyValue('opacity'), name).toBe('0.8');
      expect(style.getPropertyValue('cursor'), name).toBe('not-allowed');
    }

    // The primary deep sea of the beach palette (#71).
    expect(
      getComputedStyle(screen.getByRole('button', { name: 'بارز مفعّل في الحوار', hidden: true })).getPropertyValue('background'),
    ).toBe('#266595');
    expect(
      getComputedStyle(screen.getByRole('button', { name: 'بارز مفعّل في البطاقة', hidden: true })).getPropertyValue('background'),
    ).toBe('#266595');
  });
});

describe('every control meets the 44px target', () => {
  beforeEach(withStyles);

  it('check rows, segments, chips, fields, sliders, disclosures, dialog close and toast actions', () => {
    render(
      <>
        <CheckRow checked={false} label="قراءة" onToggle={() => undefined} />
        <Segmented
          label="العرض"
          options={[
            { value: 'a', label: 'اليوم' },
            { value: 'b', label: 'الأسبوع' },
          ]}
          value="a"
          onChange={() => undefined}
        />
        <Chips label="المشاعر" options={[{ value: 'calm', label: 'هادئ' }]} selected={[]} onChange={() => undefined} />
        <Field label="العنوان" value="" onInput={() => undefined} />
        <Slider label="الهدوء" min={1} max={10} value={5} onChange={() => undefined} />
        <Disclosure summary="التفاصيل">نص</Disclosure>
        <Toast message="أُرسل التسجيل" action={{ label: 'تراجع', onAction: () => undefined }} />
      </>,
    );
    const controls = [
      screen.getByRole('button', { name: 'قراءة' }),
      ...screen.getAllByRole('radio'),
      screen.getByRole('button', { name: 'هادئ' }),
      screen.getByLabelText('العنوان'),
      screen.getByRole('slider', { name: 'الهدوء' }),
      screen.getByText('التفاصيل').closest('summary') as HTMLElement,
      screen.getByRole('button', { name: 'تراجع' }),
    ];
    for (const el of controls) {
      expect(getComputedStyle(el).getPropertyValue('min-block-size'), el.outerHTML).toBe('44px');
    }
  });

  // R-handover M-3: a one-digit segment (the paces of /breath, the ratings 1 to 5 of /focus) was 41 wide.
  it('a segment and a chip are 44px wide as well, however short the label', () => {
    render(
      <>
        <Segmented
          label="التقييم"
          options={[
            { value: '1', label: '1' },
            { value: '2', label: '2' },
          ]}
          value="1"
          onChange={() => undefined}
        />
        <Chips label="الأيام" options={[{ value: 's', label: 'س' }]} selected={[]} onChange={() => undefined} />
      </>,
    );
    for (const el of [...screen.getAllByRole('radio'), screen.getByRole('button', { name: 'س' })]) {
      expect(getComputedStyle(el).getPropertyValue('min-inline-size'), el.outerHTML).toBe('44px');
    }
  });

  it('the dialog close button', () => {
    render(
      <Dialog open title="حوار" onClose={() => undefined}>
        نص
      </Dialog>,
    );
    const close = screen.getByRole('button', { name: 'إغلاق' });
    expect(getComputedStyle(close).getPropertyValue('min-block-size')).toBe('44px');
    expect(getComputedStyle(close).getPropertyValue('min-inline-size')).toBe('44px');
  });
});

describe('CheckRow', () => {
  it('is a toggle button: aria-pressed, named by everything it shows (label, note, badge), described by its hint', () => {
    const onToggle = vi.fn();
    render(
      <CheckRow
        checked={false}
        label="المشي"
        note="بعد الاستيقاظ"
        hint="التسجيل لم يُرسل بعد"
        badge={<Badge tone="late">متأخر</Badge>}
        onToggle={onToggle}
      />,
    );
    // WCAG 2.5.3 (axe: label-content-name-mismatch): the words on the button are in its name.
    const row = screen.getByRole('button', { name: 'المشي بعد الاستيقاظ متأخر' });
    expect(row.getAttribute('aria-pressed')).toBe('false');
    const describedIds = (row.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
    expect(describedIds).toHaveLength(1);
    expect(document.getElementById(describedIds[0] as string)?.textContent).toBe('التسجيل لم يُرسل بعد');
    fireEvent.click(row);
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it('puts its badge in its name even when there is no note, and has no description without a hint', () => {
    render(<CheckRow checked={false} label="قراءة 20 صفحة" badge={<Badge>O1</Badge>} onToggle={() => undefined} />);
    const row = screen.getByRole('button', { name: 'قراءة 20 صفحة O1' });
    expect(row.getAttribute('aria-describedby')).toBeNull();
  });

  // V3-13: in the two columns of the home card a title past its width is cut with an ellipsis (e2e/home-board.spec.ts
  // keeps a row within 72px); the whole title is then on the label itself, shown on hover, and the name is unchanged.
  it('the label carries its whole text as its title, and the name stays the words on the row', () => {
    const title = 'دقائق تجريبية (الحاسوب)';
    render(<CheckRow checked={false} label={title} note="10 من 30" onToggle={() => undefined} />);
    const row = screen.getByRole('button', { name: `${title} 10 من 30` });
    const label = row.querySelector('.check-label');
    expect(label?.getAttribute('title')).toBe(title);
    expect(row.getAttribute('title')).toBeNull();
  });

  it('visually distinguishes a disabled row from an enabled one', () => {
    expect(css('components.css')).toMatch(/\.check-row:disabled\s*\{[^}]*color:\s*var\(--c-ink-2\)/);
    expect(css('components.css')).toMatch(/\.check-row:disabled\s+\.check-mark\s*\{[^}]*background:\s*var\(--c-blue-pale\)/);
  });

  it('done shows a drawn check mark, not a colour alone', () => {
    const { container, rerender } = render(<CheckRow checked={false} label="المشي" onToggle={() => undefined} />);
    expect(container.querySelector('.check-mark path')).toBeNull();
    rerender(<CheckRow checked label="المشي" onToggle={() => undefined} />);
    expect(screen.getByRole('button', { name: 'المشي' }).getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.check-mark path')).toBeTruthy();
  });

  it('a pressed row turns off with false', () => {
    const onToggle = vi.fn();
    render(<CheckRow checked label="المشي" onToggle={onToggle} />);
    fireEvent.click(screen.getByRole('button', { name: 'المشي' }));
    expect(onToggle).toHaveBeenCalledWith(false);
  });

  it('reads its hint aloud with the row and never draws it: a visually hidden span named by aria-describedby', () => {
    render(<CheckRow checked label="المشي" hint="التسجيل لم يُرسل بعد؛ النقر يتراجع عنه" onToggle={() => undefined} />);
    const row = screen.getByRole('button', { name: 'المشي' });
    const ids = (row.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
    expect(ids).toHaveLength(1);
    const hint = document.getElementById(ids[0] ?? '');
    expect(hint?.textContent).toBe('التسجيل لم يُرسل بعد؛ النقر يتراجع عنه');
    expect(hint?.classList.contains('visually-hidden')).toBe(true);
  });

  it('names the label, the note and the badge together, in that order, and describes with the hint alone', () => {
    render(<CheckRow checked={false} label="المشي" note="بعد الاستيقاظ" hint="تلميح" badge={<Badge>O1</Badge>} onToggle={() => undefined} />);
    const row = screen.getByRole('button', { name: 'المشي بعد الاستيقاظ O1' });
    const name = (row.getAttribute('aria-labelledby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent)
      .join('|');
    expect(name).toBe('المشي|بعد الاستيقاظ|O1');
    const description = (row.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent)
      .join('|');
    expect(description).toBe('تلميح');
  });

  it('adds no description for a hint that is not given', () => {
    render(<CheckRow checked={false} label="المشي" onToggle={() => undefined} />);
    expect(screen.getByRole('button', { name: 'المشي' }).hasAttribute('aria-describedby')).toBe(false);
  });

  it('a note may be markup, not only text', () => {
    render(<CheckRow checked={false} label="المشي" note={<span class="lead">جملة</span>} onToggle={() => undefined} />);
    expect(document.querySelector('.check-note .lead')?.textContent).toBe('جملة');
  });
});

describe('Slider that nobody moved (Task 24)', () => {
  it('shows «—» and no fill instead of a number it will not save, and a number once it is set', () => {
    const { container, rerender } = render(<Slider label="الهدوء" min={1} max={10} value={5} unset onChange={() => undefined} />);
    expect(container.querySelector('.slider-value')?.textContent).toBe('—');
    expect(container.querySelector('.slider')?.getAttribute('data-unset')).toBe('true');
    rerender(<Slider label="الهدوء" min={1} max={10} value={5} onChange={() => undefined} />);
    expect(container.querySelector('.slider-value')?.textContent).toBe('5');
    expect(container.querySelector('.slider')?.getAttribute('data-unset')).toBeNull();
  });

  it('the filled part of the track follows the value, as a percentage of the range', () => {
    const { container } = render(<Slider label="س" min={0} max={10} value={4} onChange={() => undefined} />);
    expect((container.querySelector('.slider-fill') as HTMLElement).style.inlineSize).toBe('40%');
  });
});

describe('Segmented with many options (Task 24)', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ value: `v${i}`, label: `خيار ${i}` }));
  const css = readFileSync(join(resolve(import.meta.dirname, '../../src/styles'), 'components.css'), 'utf8');

  it('is a track of up to four options and separate chips beyond that, with the same radio semantics', () => {
    const { container, rerender } = render(<Segmented label="س" options={many(4)} value="v0" onChange={() => undefined} />);
    expect(container.querySelector('.segmented')?.classList.contains('segmented-chips')).toBe(false);
    rerender(<Segmented label="س" options={many(5)} value="v0" onChange={() => undefined} />);
    const group = screen.getByRole('radiogroup', { name: 'س' });
    expect(group.classList.contains('segmented-chips')).toBe(true);
    expect(within(group).getAllByRole('radio')).toHaveLength(5);
  });

  it('a track is held inside its container (it wraps only as a fallback), and the chips of five or more wrap by design', () => {
    const rule = (selector: string): string =>
      css.split('}').map((block) => block.split('{')).find(([head]) => (head ?? '').trim().endsWith(selector))?.[1] ?? '';
    expect(rule('.segmented')).toContain('max-inline-size: 100%');
    expect(rule('.segmented')).toContain('flex-wrap: wrap');
    expect(rule('.segmented-chips')).toContain('flex-wrap: wrap');
    expect(rule('.segmented-chips')).not.toContain('background: var(--c-blue-pale)');
  });
});

describe('Segmented', () => {
  const options = [
    { value: 'day', label: 'اليوم' },
    { value: 'week', label: 'الأسبوع' },
    { value: 'cycle', label: 'الدورة' },
  ];

  function Harness(props: { start?: string }) {
    const [value, setValue] = useState(props.start ?? 'day');
    return (
      <div dir="rtl">
        <Segmented label="المدى" options={options} value={value} onChange={setValue} />
      </div>
    );
  }

  it('is a radio group with one tab stop on the selected option', () => {
    render(<Harness />);
    expect(screen.getByRole('radiogroup', { name: 'المدى' })).toBeTruthy();
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    expect(radios.map((r) => r.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
  });

  it('click selects', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('radio', { name: 'الدورة' }));
    expect(screen.getByRole('radio', { name: 'الدورة' }).getAttribute('aria-checked')).toBe('true');
  });

  it('arrow keys follow the visual direction in RTL, wrap, and move focus with the selection', () => {
    render(<Harness />);
    const first = screen.getByRole('radio', { name: 'اليوم' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowLeft' });
    const week = screen.getByRole('radio', { name: 'الأسبوع' });
    expect(week.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(week);

    fireEvent.keyDown(week, { key: 'ArrowRight' });
    expect(screen.getByRole('radio', { name: 'اليوم' }).getAttribute('aria-checked')).toBe('true');

    fireEvent.keyDown(screen.getByRole('radio', { name: 'اليوم' }), { key: 'ArrowRight' });
    expect(screen.getByRole('radio', { name: 'الدورة' }).getAttribute('aria-checked')).toBe('true');

    fireEvent.keyDown(screen.getByRole('radio', { name: 'الدورة' }), { key: 'ArrowDown' });
    expect(screen.getByRole('radio', { name: 'اليوم' }).getAttribute('aria-checked')).toBe('true');
  });

  it('Home and End are not bound (D-171): the choice and the focus stay', () => {
    render(<Harness />);
    const first = screen.getByRole('radio', { name: 'اليوم' });
    first.focus();
    for (const key of ['End', 'Home']) {
      expect(fireEvent.keyDown(first, { key })).toBe(true);
      expect(first.getAttribute('aria-checked')).toBe('true');
      expect(document.activeElement).toBe(first);
    }
  });
});

describe('Chips', () => {
  it('a group of toggle buttons that report the new selection', () => {
    const onChange = vi.fn();
    render(
      <Chips
        label="المشاعر"
        options={[
          { value: 'calm', label: 'هدوء' },
          { value: 'tired', label: 'تعب' },
        ]}
        selected={['calm']}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('group', { name: 'المشاعر' })).toBeTruthy();
    const calm = screen.getByRole('button', { name: 'هدوء' });
    const tired = screen.getByRole('button', { name: 'تعب' });
    expect(calm.getAttribute('aria-pressed')).toBe('true');
    expect(tired.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(tired);
    expect(onChange).toHaveBeenLastCalledWith(['calm', 'tired']);
    fireEvent.click(calm);
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});

describe('Field', () => {
  it.each(['text', 'number'] as const)('renders a labelled %s input', (type) => {
    render(<Field label="القيمة" type={type} value="" onInput={() => undefined} />);
    expect((screen.getByLabelText('القيمة') as HTMLInputElement).type).toBe(type);
  });

  // The browser's own date and time controls spoke English («mm/dd/yyyy», «08:00 PM») on an Arabic
  // page (Task 24): a date and a time are a text field with an Arabic placeholder, 24 hours, and the
  // value the callers always had («2026-12-08», «20:00»).
  describe('date and time', () => {
    it('are text fields with an Arabic placeholder, read from left to right', () => {
      render(
        <>
          <Field label="الوقت" type="time" value="" onInput={() => undefined} />
          <Field label="اليوم" type="date" value="" onInput={() => undefined} />
        </>,
      );
      const time = screen.getByLabelText('الوقت') as HTMLInputElement;
      const date = screen.getByLabelText('اليوم') as HTMLInputElement;
      expect([time.type, date.type]).toEqual(['text', 'text']);
      expect(time.placeholder).toBe('ساعة:دقيقة');
      expect(date.placeholder).toBe('سنة-شهر-يوم');
      expect([time.getAttribute('dir'), date.getAttribute('dir')]).toEqual(['ltr', 'ltr']);
    });

    // R-handover C-1: an unfinished value used to be reported as '' («no value»), so the habit editor
    // saved with the end date silently dropped. A text that is not yet a time or a day is now reported
    // as it shows, so the page's own check refuses it; only an empty field reports ''.
    it('a time reports «HH:MM» once it is a time, and the shown text until then; Arabic-Indic digits count', () => {
      const onInput = vi.fn();
      render(<Field label="الوقت" type="time" value="" onInput={onInput} />);
      const input = screen.getByLabelText('الوقت');
      for (const typed of ['2', '20:', '8:05', '٢٠:٣٠', '24:00', '12:60', 'abc', '']) fireEvent.input(input, { target: { value: typed } });
      expect(onInput.mock.calls.map((c) => c[0])).toEqual(['2', '20:', '08:05', '20:30', '24:00', '12:60', '', '']);
    });

    it('a date reports «YYYY-MM-DD» once it is a real day, and the shown text until then', () => {
      const onInput = vi.fn();
      render(<Field label="اليوم" type="date" value="" onInput={onInput} />);
      const input = screen.getByLabelText('اليوم');
      for (const typed of ['2026', '2026-12', '2026-12-08', '٢٠٢٦-١٢-٠٩', '2026-02-30', '2026-13-01']) fireEvent.input(input, { target: { value: typed } });
      expect(onInput.mock.calls.map((c) => c[0])).toEqual(['2026', '2026-12', '2026-12-08', '2026-12-09', '2026-02-30', '2026-13-01']);
    });

    /** A page that keeps what the field reports, as every caller does. */
    function Typed(props: { label: string; type: 'date' | 'time'; error?: string; onInput?: (value: string) => void }) {
      const [value, setValue] = useState('');
      return (
        <Field
          label={props.label}
          type={props.type}
          value={value}
          error={props.error}
          onInput={(next) => {
            setValue(next);
            props.onInput?.(next);
          }}
        />
      );
    }

    // R-handover B-2: the iPhone numeric keypad has digits only, no «-» and no «:».
    it('puts the hyphens of a date in as the digits come, and reports the day', () => {
      const onInput = vi.fn();
      render(<Typed label="إلى" type="date" onInput={onInput} />);
      const input = screen.getByLabelText('إلى') as HTMLInputElement;
      fireEvent.input(input, { target: { value: '20261' } });
      expect(input.value).toBe('2026-1');
      fireEvent.input(input, { target: { value: '2026-1231' } });
      expect(input.value).toBe('2026-12-31');
      expect(onInput).toHaveBeenLastCalledWith('2026-12-31');
      expect(input.inputMode).toBe('numeric');
    });

    it('puts the colon of a time in as the digits come', () => {
      const onInput = vi.fn();
      render(<Typed label="الوقت" type="time" onInput={onInput} />);
      const input = screen.getByLabelText('الوقت') as HTMLInputElement;
      fireEvent.input(input, { target: { value: '0830' } });
      expect(input.value).toBe('08:30');
      expect(onInput).toHaveBeenLastCalledWith('08:30');
      expect(input.inputMode).toBe('numeric');
    });

    it('a pasted day in another form shows as «YYYY-MM-DD»', () => {
      const onInput = vi.fn();
      render(<Typed label="اليوم" type="date" onInput={onInput} />);
      const input = screen.getByLabelText('اليوم') as HTMLInputElement;
      fireEvent.input(input, { target: { value: '2026/12/08' } });
      expect(input.value).toBe('2026-12-08');
      expect(onInput).toHaveBeenLastCalledWith('2026-12-08');
    });

    it('a backspace over a hyphen stays done', () => {
      render(<Typed label="اليوم" type="date" />);
      const input = screen.getByLabelText('اليوم') as HTMLInputElement;
      fireEvent.input(input, { target: { value: '20261' } });
      expect(input.value).toBe('2026-1');
      fireEvent.input(input, { target: { value: '2026-' } });
      expect(input.value).toBe('2026-');
      fireEvent.input(input, { target: { value: '2026' } });
      expect(input.value).toBe('2026');
    });

    it('keeps the caret after the same digit when a separator goes in before it', () => {
      render(<Typed label="اليوم" type="date" />);
      const input = screen.getByLabelText('اليوم') as HTMLInputElement;
      input.focus();
      input.value = '2026-12-08';
      fireEvent.input(input);
      // The «1» of the month deleted: «2026-|2-08» stays as it is, the caret after the hyphen.
      input.value = '2026-2-08';
      input.setSelectionRange(5, 5);
      fireEvent.input(input);
      expect(input.value).toBe('2026-2-08');
      expect(input.selectionStart).toBe(5);
      // «20261|» shows «2026-1|».
      input.value = '20261';
      input.setSelectionRange(5, 5);
      fireEvent.input(input);
      expect(input.value).toBe('2026-1');
      expect(input.selectionStart).toBe(6);
    });

    it('an unfinished value is marked invalid with a message once the field is left, not while it is typed', () => {
      render(<Typed label="إلى" type="date" />);
      const input = screen.getByLabelText('إلى') as HTMLInputElement;
      fireEvent.input(input, { target: { value: '2026-12' } });
      expect(input.getAttribute('aria-invalid')).toBeNull();
      fireEvent.blur(input);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      const message = screen.getByText(/تاريخ غير مكتمل أو غير صحيح/);
      expect(input.getAttribute('aria-describedby')).toContain(message.id);
      fireEvent.input(input, { target: { value: '2026-12-08' } });
      expect(input.getAttribute('aria-invalid')).toBeNull();
      expect(screen.queryByText(/تاريخ غير مكتمل/)).toBeNull();
    });

    it('an impossible time is marked invalid once the field is left', () => {
      render(<Typed label="الوقت" type="time" />);
      const input = screen.getByLabelText('الوقت');
      fireEvent.input(input, { target: { value: '2500' } });
      fireEvent.blur(input);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(screen.getByText(/وقت غير مكتمل أو غير صحيح/)).toBeTruthy();
    });

    it("the page's own message comes first", () => {
      render(<Typed label="الوقت" type="time" error="الوقت مطلوب." />);
      const input = screen.getByLabelText('الوقت');
      fireEvent.input(input, { target: { value: '2' } });
      fireEvent.blur(input);
      expect(screen.getByText('الوقت مطلوب.')).toBeTruthy();
      expect(screen.queryByText(/وقت غير مكتمل/)).toBeNull();
    });

    // R-handover M-17 (1): the text and the placeholder of these left-to-right fields sit at the
    // right, the start of the Arabic form: the end of their own left-to-right line.
    it('sit at the start of the Arabic form', () => {
      render(<Field label="اليوم" type="date" value="" onInput={() => undefined} />);
      expect(screen.getByLabelText('اليوم').classList.contains('field-typed')).toBe(true);
      const css = readFileSync(resolve(import.meta.dirname, '../../src/styles/components.css'), 'utf8');
      expect(css).toMatch(/\.field-typed\s*\{[^}]*text-align:\s*end;/);
    });

    it('keeps what is being typed, and follows the value when the page changes it', () => {
      const { rerender } = render(<Field label="اليوم" type="date" value="" onInput={() => undefined} />);
      const input = screen.getByLabelText('اليوم') as HTMLInputElement;
      fireEvent.input(input, { target: { value: '2026-1' } });
      expect(input.value).toBe('2026-1');
      rerender(<Field label="اليوم" type="date" value="2026-12-31" onInput={() => undefined} />);
      expect(input.value).toBe('2026-12-31');
    });

    it('says a valid date in words under the field', () => {
      render(<Field label="اليوم" type="date" value="2026-11-14" onInput={() => undefined} />);
      expect(screen.getByText('السبت، 14 نوفمبر 2026')).toBeTruthy();
    });
  });

  it('reports the typed value', () => {
    const onInput = vi.fn();
    render(<Field label="العنوان" value="" onInput={onInput} />);
    fireEvent.input(screen.getByLabelText('العنوان'), { target: { value: 'قراءة' } });
    expect(onInput).toHaveBeenCalledWith('قراءة');
  });

  it('describes the input by its hint and its error, and marks it invalid', () => {
    render(<Field label="الهدف" type="number" value="0" hint="مرة في اليوم" error="القيمة أكبر من صفر" onInput={() => undefined} />);
    const input = screen.getByLabelText('الهدف');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const described = (input.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent)
      .join(' ');
    expect(described).toContain('مرة في اليوم');
    expect(described).toContain('القيمة أكبر من صفر');
  });

  it('a multiline field is a labelled textarea', () => {
    render(<Field label="اليومية" multiline value="" onInput={() => undefined} />);
    expect(screen.getByLabelText('اليومية').tagName).toBe('TEXTAREA');
  });

  // R-handover m-1: a teal border on every resting field (5 to 9 on a form) competed with the one
  // primary button. At rest the border is the neutral control border (3 to 1, the field is still found,
  // WCAG 1.4.11); the ring colour marks the field being typed in. This assertion used to require --c-blue at rest.
  // V3-03 (D-172): the same three rules on the v3 role tokens. --border-control is the value --c-line had (the two
  // are paired in tests/styles), --ring is the ring of the prototype, --surface-2 is the disabled ground.
  it('the input border is the neutral --border-control at rest and --ring on focus, and disabled fields have a distinct surface', () => {
    expect(css('components.css')).toMatch(/\.field-input\s*\{[^}]*border:\s*1px solid var\(--border-control\)/);
    expect(css('components.css')).toMatch(/\.field-input:focus\s*\{[^}]*border-color:\s*var\(--ring\)/);
    expect(css('components.css')).not.toMatch(/\.field-input\s*\{[^}]*border:\s*1px solid var\(--ring\)/);
    expect(css('components.css')).toMatch(/\.field-input:disabled\s*\{[^}]*background:\s*var\(--surface-2\)/);
  });
});

describe('Slider', () => {
  function Harness(props: { onChange: (v: number) => void }) {
    const [value, setValue] = useState(5);
    return (
      <div dir="rtl">
        <Slider
          label="الهدوء"
          min={1}
          max={10}
          value={value}
          onChange={(v) => {
            setValue(v);
            props.onChange(v);
          }}
        />
      </div>
    );
  }

  it('moves with the arrow keys: up and visual left raise it in RTL, down and right lower it', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const slider = screen.getByRole('slider', { name: 'الهدوء' });
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith(6);
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith(7);
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith(6);
    fireEvent.keyDown(slider, { key: 'ArrowDown' });
    expect(onChange).toHaveBeenLastCalledWith(5);
  });

  it('Home and End go to the ends, and the value never leaves the range', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const slider = screen.getByRole('slider', { name: 'الهدوء' });
    fireEvent.keyDown(slider, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith(10);
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith(10);
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith(1);
  });

  it('shows its value as text next to the label', () => {
    render(<Harness onChange={() => undefined} />);
    expect(screen.getByText('5')).toBeTruthy();
  });
});

describe('Dialog', () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          فتح
        </button>
        <Dialog open={open} title="تأكيد الإغلاق" onClose={() => setOpen(false)}>
          <button type="button">أول</button>
          <button type="button">ثانٍ</button>
        </Dialog>
      </>
    );
  }

  function open(): HTMLElement {
    const opener = screen.getByRole('button', { name: 'فتح' });
    opener.focus();
    fireEvent.click(opener);
    return opener;
  }

  it('is a labelled modal dialog that takes the focus when it opens', () => {
    render(<Harness />);
    expect(screen.queryByRole('dialog')).toBeNull();
    open();
    const dialog = screen.getByRole('dialog', { name: 'تأكيد الإغلاق' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'أول' }));
  });

  it('traps Tab and Shift+Tab inside', () => {
    render(<Harness />);
    open();
    const close = screen.getByRole('button', { name: 'إغلاق' });
    const first = screen.getByRole('button', { name: 'أول' });
    const dialog = screen.getByRole('dialog');
    const focusables = [...dialog.querySelectorAll('button')];
    const last = focusables[focusables.length - 1] as HTMLElement;
    const head = focusables[0] as HTMLElement;
    expect(focusables).toContain(close);
    expect(focusables).toContain(first);

    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(head);

    head.focus();
    fireEvent.keyDown(head, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('pulls the focus back if it escapes', () => {
    render(<Harness />);
    const opener = open();
    opener.focus();
    fireEvent.focusIn(opener);
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  it('closes with Escape and returns the focus to what opened it', () => {
    render(<Harness />);
    const opener = open();
    expect(opener.hasAttribute('inert')).toBe(true);
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener.hasAttribute('inert')).toBe(false);
    expect(document.documentElement.style.overflow).toBe('');
    expect(document.body.style.overflow).toBe('');
    expect(document.activeElement).toBe(opener);
  });

  it('with no field in its content, focuses the first action, not the close button', () => {
    render(
      <Dialog open title="إغلاق اليوم" onClose={() => undefined} actions={<Button variant="primary">إغلاق اليوم</Button>}>
        <p>نص فقط</p>
      </Dialog>,
    );
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'إغلاق اليوم' }));
  });

  it('closes with its close button and returns the focus', () => {
    render(<Harness />);
    const opener = open();
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('closes when clicking the backdrop and returns the focus', () => {
    const { container } = render(<Harness />);
    const opener = open();
    const backdrop = container.querySelector('[data-layer-backdrop]') as HTMLElement;
    fireEvent.click(backdrop);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('skips roving tabindex="-1" radios and controls inside closed Disclosure when trapping Tab', () => {
    render(
      <Dialog open title="خيارات" onClose={() => undefined}>
        <Segmented
          label="المدى"
          options={[
            { value: 'day', label: 'اليوم' },
            { value: 'week', label: 'الأسبوع' },
          ]}
          value="day"
          onChange={() => undefined}
        />
        <Disclosure summary="تفاصيل إضافية">
          <button type="button">زر مخفي</button>
        </Disclosure>
      </Dialog>,
    );
    const closeBtn = screen.getByRole('button', { name: 'إغلاق' });
    const dayRadio = screen.getByRole('radio', { name: 'اليوم' });
    const summary = screen.getByText('تفاصيل إضافية').closest('summary') as HTMLElement;
    expect(document.activeElement).toBe(dayRadio);

    summary.focus();
    fireEvent.keyDown(summary, { key: 'Tab' });
    expect(document.activeElement).toBe(closeBtn);

    closeBtn.focus();
    fireEvent.keyDown(closeBtn, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(summary);
  });
});

describe('Drawer', () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          سؤال
        </button>
        <Drawer open={open} title="سؤال" onClose={() => setOpen(false)}>
          <label>
            السؤال
            <input />
          </label>
        </Drawer>
      </>
    );
  }

  it('traps the focus, locks scroll and marks background inert, closes with Escape and gives the focus back', () => {
    withStyles();
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'سؤال' });
    opener.focus();
    fireEvent.click(opener);
    const drawer = screen.getByRole('dialog', { name: 'سؤال' });
    expect(getComputedStyle(drawer).getPropertyValue('block-size')).toBe('100%');
    expect(getComputedStyle(drawer).getPropertyValue('max-block-size')).toBe('100%');
    expect(opener.hasAttribute('inert')).toBe(true);
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(document.activeElement).toBe(screen.getByLabelText('السؤال'));
    const items = [...drawer.querySelectorAll<HTMLElement>('button, input')];
    const last = items[items.length - 1] as HTMLElement;
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener.hasAttribute('inert')).toBe(false);
    expect(document.documentElement.style.overflow).toBe('');
    expect(document.activeElement).toBe(opener);
  });

  // Re-review of PR 212: `inert` on the buttons while busy would drop the focus to <body> (out of the trap, and a
  // screen reader loses its place); the panel takes it instead.
  it('when it turns busy, the focus moves from its buttons to the panel', () => {
    function Busy() {
      const [busy, setBusy] = useState(false);
      return (
        <Drawer open title="تخصيص" onClose={() => undefined} busy={busy} actions={<Button onClick={() => setBusy(true)}>تم</Button>}>
          <p>المحتوى</p>
        </Drawer>
      );
    }
    render(<Busy />);
    const done = screen.getByRole('button', { name: 'تم' });
    done.focus();
    fireEvent.click(done);
    const drawer = screen.getByRole('dialog', { name: 'تخصيص' });
    expect(drawer.getAttribute('aria-busy')).toBe('true');
    expect(document.activeElement).toBe(drawer);
  });
});

describe('Escape closes only the topmost layer', () => {
  it('a dialog opened inside a drawer makes the drawer inert and closes first', () => {
    const closeDrawer = vi.fn();
    const closeDialog = vi.fn();
    const { container } = render(
      <Drawer open title="سؤال" onClose={closeDrawer}>
        <button type="button">زر الدرج</button>
        <Dialog open title="تأكيد" onClose={closeDialog}>
          <button type="button">نعم</button>
        </Dialog>
      </Drawer>,
    );
    const drawerHead = container.querySelector('.drawer > .layer-head') as HTMLElement;
    expect(drawerHead.hasAttribute('inert')).toBe(true);
    expect(screen.getByRole('button', { name: 'زر الدرج', hidden: true }).hasAttribute('inert')).toBe(true);
    expect(screen.getByRole('button', { name: 'نعم' }).hasAttribute('inert')).toBe(false);
    fireEvent.keyDown(screen.getByRole('button', { name: 'نعم' }), { key: 'Escape' });
    expect(closeDialog).toHaveBeenCalledTimes(1);
    expect(closeDrawer).not.toHaveBeenCalled();
  });
});

describe('Toast', () => {
  it('announces politely and offers its action', () => {
    const onAction = vi.fn();
    render(<Toast message="أُرسل التسجيل" action={{ label: 'تراجع', onAction }} />);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('أُرسل التسجيل');
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('can be dismissed when it has onDismiss', () => {
    const onDismiss = vi.fn();
    render(<Toast message="حُفظت العادة" onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('Disclosure', () => {
  it('is a native details element: closed by default, open on request', () => {
    const { container, rerender } = render(<Disclosure summary="التفاصيل">النص الكامل</Disclosure>);
    const details = container.querySelector('details');
    expect(details?.open).toBe(false);
    expect(details?.querySelector('summary')?.textContent).toContain('التفاصيل');
    rerender(
      <Disclosure summary="التفاصيل" defaultOpen>
        النص الكامل
      </Disclosure>,
    );
    expect(container.querySelector('details')?.open).toBe(true);
  });
});

describe('Skeleton, Badge, Card, HeroCard', () => {
  it('Skeleton is hidden from assistive technology and takes logical sizes', () => {
    const { container } = render(<Skeleton blockSize="22px" inlineSize="40%" />);
    const el = container.querySelector('.skeleton') as HTMLElement;
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.style.blockSize).toBe('22px');
    expect(el.style.inlineSize).toBe('40%');
  });

  it('Badge carries its meaning in text; the late tone adds a drawn ring and is never red', () => {
    const { container } = render(
      <>
        <Badge>O1</Badge>
        <Badge tone="late">متأخرة يومين</Badge>
      </>,
    );
    expect(screen.getByText('O1')).toBeTruthy();
    const late = screen.getByText('متأخرة يومين').closest('.badge');
    expect(late?.className).toContain('badge-late');
    expect(late?.className).not.toContain('signal');
    expect(late?.querySelector('.badge-ring')).toBeTruthy();
    expect(container.querySelectorAll('.badge')).toHaveLength(2);
  });

  it('Card and HeroCard with a title are regions named by their heading', () => {
    render(
      <>
        <Card title="إدخالات اليوم">نص</Card>
        <HeroCard title="إنجاز اليوم">نص</HeroCard>
      </>,
    );
    expect(screen.getByRole('region', { name: 'إدخالات اليوم' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'إنجاز اليوم' }).className).toContain('hero-card');
    expect(screen.getByRole('heading', { name: 'إدخالات اليوم' }).tagName).toBe('H2');
  });

  it('a Card heading level can be set', () => {
    render(
      <Card title="المحطات" headingLevel={3}>
        نص
      </Card>,
    );
    expect(screen.getByRole('heading', { name: 'المحطات' }).tagName).toBe('H3');
  });
});

describe('components.css', () => {
  const sheet = css('components.css');
  const outside = sheet.replace(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  const reduced = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/.exec(sheet)?.[1] ?? '';

  // Since Sunny Beach Day (approved 2026-11-22) the HeroCard is a light tinted surface, not an ink one:
  // the hero follows the light-surface rules, and no .on-ink rule is left (R-handover M-4).
  const rules = [...sheet.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, head, body]) => ({
    selector: (head ?? '').trim(),
    body: body ?? '',
  }));
  const heroRules = rules.filter((rule) => rule.selector.includes('.hero-card'));
  const tokenText = css('tokens.css');
  const darkAt = tokenText.indexOf('@media (prefers-color-scheme: dark)');
  const tokenHex = (block: 'light' | 'dark', name: string): string => {
    const part = block === 'light' ? tokenText.slice(0, darkAt) : tokenText.slice(darkAt);
    const hex = new RegExp(`${name}:[^;]*?(#[0-9A-Fa-f]{6})\\b`).exec(part)?.[1];
    if (!hex) throw new Error(`no ${block} ${name}`);
    return hex;
  };
  const luminance = (hex: string): number => {
    const [r, g, b] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string): number => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  };

  it('shows focus with the one outline ring, the same on the hero and inside a dialog or drawer', () => {
    // R-handover M-2: the ring is an outline of --c-focus on :focus-visible, which a component's own
    // box-shadow cannot erase (the old --focus box-shadow ring was erased by .btn-primary, checked
    // segments, invalid fields and everything inside a dialog). The whole-app scan is focus-ring.test.ts.
    expect(sheet).toMatch(/(?:^|\}|\*\/)\s*:focus-visible\s*\{\s*outline:\s*3px solid var\(--c-focus\);\s*outline-offset:\s*2px;\s*\}/);
    expect(sheet).not.toMatch(/var\(--focus\)/);
    expect(sheet).not.toContain('--focus-on-ink');
    // The light hero keeps the ring: no rule gives it a ring of its own, and --c-focus is 3 to 1
    // against the hero surface in both schemes (WCAG 1.4.11).
    expect(heroRules.filter((rule) => rule.selector.includes(':focus-visible'))).toEqual([]);
    for (const block of ['light', 'dark'] as const) {
      expect(contrast(tokenHex(block, '--c-focus'), tokenHex(block, '--c-hero-bg')), block).toBeGreaterThanOrEqual(3);
    }
    expect(sheet).not.toMatch(/:where\(\.dialog,\s*\.drawer\)[^{]*:focus-visible/);
  });

  it('pins Drawer to full block-size, reserves scrollbar-gutter: stable on :root, and keeps a single scroll-lock mechanism', () => {
    expect(sheet).toMatch(/\.drawer\s*\{[^}]*block-size:\s*100%;[^}]*max-block-size:\s*100%;/s);
    expect(sheet).toMatch(/\.dialog\s*\{[^}]*overscroll-behavior:\s*contain;/s);
    expect(sheet).toMatch(/\.drawer\s*\{[^}]*overscroll-behavior:\s*contain;/s);
    expect(sheet).toMatch(/\.layer\s*\{[^}]*overscroll-behavior:\s*contain;/s);
    expect(sheet).toMatch(/:root\s*\{[^}]*scrollbar-gutter:\s*stable;/s);
    expect(sheet).not.toMatch(/:has\(\.layer\)/);
  });

  it('never restyles a button under Dialog, Drawer, HeroCard or .on-ink without excluding :disabled', () => {
    const unguardedScopedButtonRules = (cssText: string): string[] => {
      const stripped = cssText.replace(/\/\*[\s\S]*?\*\//g, '');
      const offenders: string[] = [];
      for (const [, rawSelector] of stripped.matchAll(/([^{}@]+)\{[^}]*\}/g)) {
        const selector = (rawSelector ?? '').trim();
        if (
          /(?:\.dialog|\.drawer|\.hero-card|\.on-ink)\b[^{]*\s+[^{]*(?:\.btn(?:-[\w-]+)?|\bbutton\b)/.test(selector) &&
          !selector.includes(':not(:disabled)') &&
          !selector.includes(':disabled')
        ) {
          offenders.push(selector);
        }
      }
      return offenders;
    };

    expect(unguardedScopedButtonRules(outside)).toEqual([]);
    expect(unguardedScopedButtonRules(`${outside}\n.dialog .btn-primary { background: var(--c-ink); }`)).toHaveLength(1);
    expect(unguardedScopedButtonRules(`${outside}\n.drawer .btn-quiet { background: var(--c-surface); }`)).toHaveLength(1);
    expect(unguardedScopedButtonRules(`${outside}\n.hero-card .btn-primary { background: var(--c-bg); }`)).toHaveLength(1);
    expect(unguardedScopedButtonRules(`${outside}\n.on-ink .btn-quiet { color: var(--c-bg); }`)).toHaveLength(1);
  });

  it('gives a pressed Chip a visible shape, the same in the hero as on the page', () => {
    // No ink surface is left (R-handover M-4): the dead .on-ink rules are gone.
    expect(sheet).not.toMatch(/\.on-ink\b/);
    // Off the ink surfaces a pressed chip is teal-pale with a teal border (Sunny Beach Day), never the
    // solid fill that the one prominent button of a view has (Task 24 ruling); a dialog needs no rule.
    expect(sheet).toMatch(/\.chip\[aria-pressed='true'\]\s*\{[^}]*border-color:\s*var\(--c-blue\);[^}]*background:\s*var\(--c-blue-pale\);/s);
    expect(sheet).not.toMatch(/:is\(\.dialog,\s*\.drawer\)\s+\.chip\[aria-pressed='true'\]/);

    withStyles();

    // Inside the light hero a pressed chip has the light-surface pressed style, the same as on the page,
    // and differs from the solid fill of the prominent button.
    render(
      <>
        <HeroCard title="البطاقة البارزة">
          <Chips label="في البطاقة" options={[{ value: 'calm', label: 'هدوء البطاقة' }]} selected={['calm']} onChange={() => undefined} />
        </HeroCard>
        <Chips label="على الصفحة" options={[{ value: 'calm', label: 'هدوء الصفحة' }]} selected={['calm']} onChange={() => undefined} />
        <Button variant="primary">زر بارز</Button>
      </>,
    );
    const inHero = getComputedStyle(screen.getByRole('button', { name: 'هدوء البطاقة' }));
    const onPage = getComputedStyle(screen.getByRole('button', { name: 'هدوء الصفحة' }));
    for (const property of ['background', 'border-color', 'color']) {
      expect(inHero.getPropertyValue(property), property).toBe(onPage.getPropertyValue(property));
    }
    // The beach palette (#71): --c-blue-pale and --c-blue.
    expect(inHero.getPropertyValue('background')).toBe('#DFEFFE');
    expect(inHero.getPropertyValue('border-color')).toBe('#266595');
    expect(inHero.getPropertyValue('background')).not.toBe(
      getComputedStyle(screen.getByRole('button', { name: 'زر بارز' })).getPropertyValue('background'),
    );
  });

  it('gives WeekBars, Sparkline, Heatmap, Disclosure and secondary text one set of colours, which the light HeroCard keeps', () => {
    expect(sheet).not.toMatch(/\.on-ink\b/);

    // The light hero: the normal (light-surface) rules apply, and no rule that reaches the hero brings
    // (#71: progress and done marks are drawn in the calm sea green, --c-calm, as in the approved mock.)
    // an on-ink token back.
    expect(sheet).toMatch(/(?:^|\})\s*\.bars-bar\s*\{[^}]*fill:\s*var\(--c-calm\)/);
    expect(sheet).toMatch(/(?:^|\})\s*\.bars-latest\s*\{[^}]*fill:\s*var\(--c-ink\)/);
    expect(sheet).toMatch(/(?:^|\})\s*\.bars-value\s*\{[^}]*fill:\s*var\(--c-ink\)/);
    expect(sheet).toMatch(/(?:^|\})\s*\.spark-line\s*\{[^}]*stroke:\s*var\(--c-calm\)/);
    expect(sheet).toMatch(/(?:^|\})\s*\.heat-done\s*\{[^}]*fill:\s*var\(--c-calm\)/);
    expect(sheet).toMatch(/(?:^|\})\s*\.heat-future\s*\{[^}]*stroke:\s*var\(--c-blue\)/);
    expect(sheet).toMatch(/(?:^|\})\s*\.disclosure-chevron\s*\{[^}]*color:\s*var\(--c-ink-2\)/);
    expect(sheet).toMatch(/(?:^|\})\s*\.check-note\s*\{[^}]*color:\s*var\(--c-ink-2\)/);
    const chartOrText = /\.(?:bars-[\w-]+|spark-[\w-]+|heat-[\w-]+|disclosure[\w-]*|check-note|field-label|field-hint|slider-label|state-text)\b/;
    for (const rule of heroRules.filter((r) => chartOrText.test(r.selector))) {
      expect(rule.body, rule.selector).not.toMatch(/var\(--(?:c-blue-light|c-bg|focus-on-ink)\)/);
    }
  });

  it('never redefines .num or .num-lg outside index.css', () => {
    const hasNumRule = (cssText: string): boolean => /(?:^|[},])\s*\.num(?:-lg)?(?![\w-])\s*[,{]/m.test(cssText);
    expect(hasNumRule(sheet)).toBe(false);
    expect(hasNumRule(`${sheet}\n.num { font-size: 12px; }`)).toBe(true);
    expect(hasNumRule(`${sheet}\n.num-lg { font-size: 24px; }`)).toBe(true);
  });

  it('every animated or transitioning rule is stilled under prefers-reduced-motion', () => {
    expect(reduced).not.toBe('');
    const moving: string[] = [];
    for (const [, selector, body] of outside.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (/\b(animation|transition)\s*:/.test(body ?? '') && !/:\s*none\b/.test(/(animation|transition)\s*:[^;]*/.exec(body ?? '')?.[0] ?? '')) {
        for (const part of (selector ?? '').split(',')) {
          const cls = /\.[\w-]+/.exec(part)?.[0];
          if (cls) moving.push(cls);
        }
      }
    }
    expect(moving.length).toBeGreaterThan(0);
    for (const cls of moving) expect(reduced, cls).toContain(cls);
    expect(reduced).toMatch(/animation:\s*none/);
    expect(reduced).toMatch(/transition:\s*none/);
  });
});

afterEach(() => {
  document.head.querySelectorAll('style').forEach((style) => style.remove());
});

describe('Segmented and Chips: disabled (the habit editor locks fields)', () => {
  it('a disabled Segmented has every radio disabled and reports no change', () => {
    const onChange = vi.fn();
    render(
      <Segmented
        label="النوع"
        disabled
        options={[
          { value: 'a', label: 'أ' },
          { value: 'b', label: 'ب' },
        ]}
        value="a"
        onChange={onChange}
      />,
    );
    const radios = screen.getAllByRole('radio') as HTMLButtonElement[];
    expect(radios.every((r) => r.disabled)).toBe(true);
    fireEvent.click(radios[1] as HTMLButtonElement);
    fireEvent.keyDown(radios[0] as HTMLButtonElement, { key: 'ArrowLeft' });
    expect(onChange).not.toHaveBeenCalled();
    // The selected option is still said to be selected.
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
  });

  it('a disabled Chips has every chip disabled and reports no change', () => {
    const onChange = vi.fn();
    render(<Chips label="الأيام" disabled options={[{ value: 'a', label: 'أ' }]} selected={[]} onChange={onChange} />);
    const chip = screen.getByRole('button', { name: 'أ' }) as HTMLButtonElement;
    expect(chip.disabled).toBe(true);
    fireEvent.click(chip);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('Segmented: one option disabled', () => {
  const options = [
    { value: 'a', label: 'أ' },
    { value: 'b', label: 'ب', disabled: true },
    { value: 'c', label: 'ج' },
  ];

  it('only that option is disabled and a click on it reports nothing', () => {
    const onChange = vi.fn();
    render(<Segmented label="النوع" options={options} value="a" onChange={onChange} />);
    const radios = screen.getAllByRole('radio') as HTMLButtonElement[];
    expect(radios.map((r) => r.disabled)).toEqual([false, true, false]);
    fireEvent.click(radios[1] as HTMLButtonElement);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(radios[2] as HTMLButtonElement);
    expect(onChange).toHaveBeenCalledWith('c');
  });

  it('the arrow keys skip a disabled option', () => {
    const onChange = vi.fn();
    render(
      <div dir="ltr">
        <Segmented label="النوع" options={options} value="a" onChange={onChange} />
      </div>,
    );
    fireEvent.keyDown(screen.getAllByRole('radio')[0] as HTMLElement, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('c');
  });
});

describe('Segmented: wrapping never selects a disabled option (R-1), in RTL', () => {
  const ends = [
    { value: 'a', label: 'أ', disabled: true },
    { value: 'b', label: 'ب' },
    { value: 'c', label: 'ج' },
    { value: 'd', label: 'د', disabled: true },
  ];
  const press = (key: string, from: number, value: string) => {
    const onChange = vi.fn();
    render(
      <div dir="rtl">
        <Segmented label="النوع" options={ends} value={value} onChange={onChange} />
      </div>,
    );
    fireEvent.keyDown(screen.getAllByRole('radio')[from] as HTMLElement, { key });
    return onChange;
  };

  it('the arrows wrap around past the disabled ends to an enabled option', () => {
    // RTL: ArrowLeft goes forward. From «ج» it passes «د» and «أ» and lands on «ب».
    expect(press('ArrowLeft', 2, 'c')).toHaveBeenLastCalledWith('b');
    cleanup();
    // ArrowRight goes back. From «ب» it passes «أ» and «د» and lands on «ج».
    expect(press('ArrowRight', 1, 'b')).toHaveBeenLastCalledWith('c');
  });

  it('with only one enabled option no key selects another', () => {
    const onChange = vi.fn();
    render(
      <div dir="rtl">
        <Segmented
          label="النوع"
          options={[
            { value: 'a', label: 'أ' },
            { value: 'b', label: 'ب', disabled: true },
          ]}
          value="a"
          onChange={onChange}
        />
      </div>,
    );
    const first = screen.getAllByRole('radio')[0] as HTMLElement;
    for (const key of ['Home', 'End', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
      fireEvent.keyDown(first, { key });
    }
    expect(onChange.mock.calls.every(([value]) => value === 'a')).toBe(true);
  });

  it('a click on a disabled option selects nothing', () => {
    const onChange = vi.fn();
    render(
      <div dir="rtl">
        <Segmented label="النوع" options={ends} value="b" onChange={onChange} />
      </div>,
    );
    fireEvent.click(screen.getAllByRole('radio')[3] as HTMLElement);
    fireEvent.click(screen.getAllByRole('radio')[0] as HTMLElement);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('visible labels over a choice and a unit beside a number (R-handover m-3)', () => {
  it('Segmented with showLabel draws its label above the group and names the group by it', () => {
    render(<Segmented label="عدد السطور" showLabel options={[{ value: 'a', label: 'أ' }, { value: 'b', label: 'ب' }]} value="a" onChange={() => undefined} />);
    const group = screen.getByRole('radiogroup', { name: 'عدد السطور' });
    const visible = screen.getByText('عدد السطور');
    expect(visible.classList.contains('segmented-label')).toBe(true);
    expect(group.getAttribute('aria-labelledby')).toBe(visible.id);
    expect(group.hasAttribute('aria-label')).toBe(false);
  });

  it('Segmented without it keeps the label for screen readers only', () => {
    render(<Segmented label="المدى" options={[{ value: 'a', label: 'أ' }]} value="a" onChange={() => undefined} />);
    expect(screen.getByRole('radiogroup', { name: 'المدى' }).getAttribute('aria-label')).toBe('المدى');
    expect(document.querySelector('.segmented-label')).toBeNull();
  });

  it('Slider with a display shows «5 دقائق» where it showed a bare 5', () => {
    const { container } = render(
      <Slider label="المدة" min={1} max={10} value={5} display={(v) => `${v} دقائق`} onChange={() => undefined} />,
    );
    expect(container.querySelector('.slider-value')?.textContent).toBe('5 دقائق');
  });
});

describe('Segmented with every option a Tab stop (V3-07, D-171)', () => {
  const options = [
    { value: 'a', label: 'أ' },
    { value: 'b', label: 'ب' },
    { value: 'c', label: 'ج', disabled: true },
  ];

  it('by default one stop (the chosen option), as before', () => {
    render(<Segmented label="س" options={options} value="a" onChange={() => undefined} />);
    expect(screen.getAllByRole('radio').map((r) => r.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
  });

  it('with tabEach every enabled option is reached by Tab, and Enter or Space (a click of the button) chooses it', () => {
    const chosen: string[] = [];
    render(<Segmented label="س" options={options} value="a" tabEach onChange={(v) => chosen.push(v)} />);
    expect(screen.getAllByRole('radio').map((r) => r.getAttribute('tabindex'))).toEqual(['0', '0', '-1']);
    const b = screen.getByRole('radio', { name: 'ب' });
    expect(b.tagName).toBe('BUTTON');
    fireEvent.click(b);
    expect(chosen).toEqual(['b']);
  });
});
