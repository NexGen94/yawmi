/* The mock toolbar: NOT part of the app. Yellow paper so it can never be mistaken for «يومي». */
import type { ReactNode } from 'react'
import { hrefOf } from '@/router/router'
import { useMock, setMock, resetMock, type MockState } from './state'

function Group<K extends keyof MockState>({ label, k, options }: { label: string; k: K; options: { v: MockState[K]; t: string }[] }) {
  const m = useMock()
  return (
    <div className="tool-grp" role="group" aria-label={label}>
      <span className="tool-lab" aria-hidden="true">{label}</span>
      {options.map((o) => (
        <button key={String(o.v)} type="button" className="tool-btn" aria-pressed={m[k] === o.v} onClick={() => setMock({ [k]: o.v } as Partial<MockState>)}>
          {o.t}
        </button>
      ))}
    </div>
  )
}

export function Toolbar({ onIndex }: { onIndex?: boolean }) {
  const m = useMock()
  if (m.toolbar === 'off') return null
  if (m.toolbar === 'min') {
    return (
      <button type="button" className="tool-handle" onClick={() => setMock({ toolbar: 'open' })} aria-label="إظهار شريط أدوات المحاكاة">
        أدوات المحاكاة
      </button>
    )
  }
  const link = (to: string, t: ReactNode) => <a className="tool-btn" href={hrefOf(to)}>{t}</a>
  return (
    <div className="tool" role="region" aria-label="شريط أدوات المحاكاة (ليس جزءاً من التطبيق)">
      <span className="tool-name">محاكاة «يومي» · ليست من التطبيق</span>
      <Group label="الوضع" k="theme" options={[{ v: 'dark', t: 'داكن' }, { v: 'light', t: 'فاتح' }, { v: 'auto', t: 'تلقائي' }]} />
      <Group label="المقاس" k="size" options={[{ v: 'auto', t: 'ملء النافذة' }, { v: 390, t: '390' }, { v: 768, t: '768' }, { v: 1440, t: '1440' }]} />
      <Group label="الحالة" k="pageState" options={[{ v: 'normal', t: 'عادية' }, { v: 'empty', t: 'فارغة' }, { v: 'loading', t: 'تحميل' }, { v: 'error', t: 'خطأ' }, { v: 'offline', t: 'بلا اتصال' }]} />
      <Group label="الوقت" k="time" options={[{ v: 'morning', t: 'صباح 7:40' }, { v: 'day', t: 'نهار 1:20' }, { v: 'evening', t: 'مساء 9:10' }]} />
      <Group label="الزر الدائري" k="round" options={[{ v: 'plus', t: '+' }, { v: 'ask', t: 'اسأل' }]} />
      <Group label="الزجاج" k="glass" options={[{ v: 'live', t: 'حي' }, { v: 'solid', t: 'مصمت' }]} />
      <Group label="إضافات" k="session" options={[{ v: false, t: 'بلا جلسة' }, { v: true, t: 'جلسة جارية' }]} />
      <div className="tool-grp">
        <button type="button" className="tool-btn" aria-pressed={m.update} onClick={() => setMock({ update: !m.update })}>تحديث متاح</button>
        {onIndex ? link('home', 'إلى التطبيق') : link('index', 'فهرس الشاشات')}
        <button type="button" className="tool-btn" onClick={() => resetMock()}>إعادة الضبط</button>
        <button type="button" className="tool-btn" onClick={() => setMock({ toolbar: 'min' })}>إخفاء</button>
      </div>
    </div>
  )
}
