// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CalendarSection } from '../../src/pages/settings/CalendarSection';
import type { SettingsOut } from '../../src/settings/data';
import * as zones from '../../src/settings/zones';

const SETTINGS = { time_zone: 'Asia/Riyadh', week_start: 'sun' } as SettingsOut;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the time zone and week start section (W4)', () => {
  it('offers the zone of this browser but saves nothing until it is chosen and saved', () => {
    vi.spyOn(zones, 'detectedZone').mockReturnValue('America/Los_Angeles');
    const onSave = vi.fn().mockResolvedValue(true);
    render(<CalendarSection settings={SETTINGS} online onSave={onSave} />);
    expect(screen.getByText(/هذا المتصفح يعمل بتوقيت/)).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: 'حفظ اليوم والأسبوع' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'اختيار منطقة هذا المتصفح' }));
    expect(onSave).not.toHaveBeenCalled(); // choosing is not saving
    fireEvent.click(screen.getByRole('button', { name: 'حفظ اليوم والأسبوع' }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({ time_zone: 'America/Los_Angeles' });
  });

  it('does not offer the browser zone when it is the one already set', () => {
    vi.spyOn(zones, 'detectedZone').mockReturnValue('Asia/Riyadh');
    render(<CalendarSection settings={SETTINGS} online onSave={vi.fn()} />);
    expect(screen.queryByText(/هذا المتصفح يعمل بتوقيت/)).toBeNull();
  });

  it('finds a zone by its identifier and saves the zone and the week start together', () => {
    vi.spyOn(zones, 'detectedZone').mockReturnValue(undefined);
    const onSave = vi.fn().mockResolvedValue(true);
    render(<CalendarSection settings={SETTINGS} online onSave={onSave} />);
    fireEvent.input(screen.getByLabelText('البحث عن منطقة زمنية'), { target: { value: 'los angeles' } });
    fireEvent.click(screen.getByRole('button', { name: /America\/Los_Angeles/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'الاثنين' }));
    fireEvent.click(screen.getByRole('button', { name: 'حفظ اليوم والأسبوع' }));
    expect(onSave).toHaveBeenCalledWith({ time_zone: 'America/Los_Angeles', week_start: 'mon' });
  });

  it('names its search without addressing anyone, and its hint promises only what the search does', () => {
    vi.spyOn(zones, 'detectedZone').mockReturnValue(undefined);
    render(<CalendarSection settings={SETTINGS} online onSave={vi.fn()} />);
    expect(screen.getByLabelText('البحث عن منطقة زمنية')).toBeTruthy();
    // the search finds the Arabic name of a zone or its identifier; it does not know Arabic city names
    expect(screen.getByText('اسم المنطقة الزمنية بالعربية، أو اسم المدينة بالإنجليزية')).toBeTruthy();
  });

  it('cannot save while offline', () => {
    vi.spyOn(zones, 'detectedZone').mockReturnValue(undefined);
    render(<CalendarSection settings={SETTINGS} online={false} onSave={vi.fn()} />);
    expect((screen.getByRole('button', { name: 'حفظ اليوم والأسبوع' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('the list of zones', () => {
  it('holds the default, UTC and every zone the browser lists, and searches by identifier', () => {
    const all = zones.allZones();
    expect(all).toContain('Asia/Riyadh');
    expect(all).toContain('UTC');
    expect(all).toContain('America/Los_Angeles');
    expect(zones.searchZones(all, 'los angeles')).toContain('America/Los_Angeles');
    expect(zones.searchZones(all, 'riyadh')).toContain('Asia/Riyadh');
    expect(zones.searchZones(all, '')).toEqual([]);
    expect(zones.searchZones(all, 'zzzzzz')).toEqual([]);
  });

  it('names a zone in Arabic where the browser can', () => {
    expect(zones.zoneName('Asia/Riyadh')).toMatch(/[؀-ۿ]/);
  });
});

// V3-09: the line under the zone says how the days are counted in words that address nobody.
describe('the zone line', () => {
  it('reads «تُحسب الأيام والتذكيرات وفق المنطقة الزمنية المحددة», with no second person', () => {
    render(<CalendarSection settings={SETTINGS} online onSave={vi.fn().mockResolvedValue(true)} />);
    expect(screen.getByText(/^تُحسب الأيام والتذكيرات وحدود الأسبوع وفق المنطقة الزمنية المحددة/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('بمنطقتك');
  });
});
