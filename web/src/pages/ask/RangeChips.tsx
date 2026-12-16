import type { components } from '../../api/schema';
import { fmt } from '../../lib/format';
import { Segmented } from '../../ui/Segmented';

export type AskRange = components['schemas']['AskRequest']['range'];

export interface RangeChipsProps {
  value: AskRange;
  onChange(range: AskRange): void;
  disabled?: boolean;
}

/** The range of data the answer reads (feature 22, V3-10A): the last 7 days, the last 30, or the whole cycle. */
export function RangeChips({ value, onChange, disabled }: RangeChipsProps) {
  const options: { value: AskRange; label: string }[] = [
    { value: '7d', label: `آخر ${fmt.count(7, 'day')}` },
    { value: '30d', label: `آخر ${fmt.count(30, 'day')}` },
    { value: 'cycle', label: 'الدورة كلها' },
  ];
  return <Segmented label="نطاق البيانات" options={options} value={value} onChange={onChange} disabled={disabled} />;
}
