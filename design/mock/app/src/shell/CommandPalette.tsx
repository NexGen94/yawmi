/* «لوحة الأوامر»: حوار زجاجي (الطبقة الثالثة) للانتقال بين الصفحات وتنفيذ الإجراءات السريعة، وللإضافة
   السريعة بلغة طبيعية. مستلهمة من نمط «القائمة الواحدة بالكتابة» في مدراء المهام: حقل بحث، ونتائج
   مجمّعة، ولوحة مفاتيح كاملة.
   - المفتاح Ctrl+K (وCmd+K)، وCtrl+/ بديلاً هادئاً، كما في الشائع من أدوات المهام. «اسأل» انتقل إلى Ctrl+J،
     ويبقى أمراً أول في الإجراءات داخل اللوحة نفسها.
   - دلالات: role="dialog" (Radix)، وحقل role="combobox" مع aria-activedescendant، وقائمة
     role="listbox" بمجموعات، وحجز التركيز داخل الحوار وإعادته إلى فاتحه عند الإغلاق بـEsc.
   - الإضافة السريعة: «مهمة كتابة التقرير غداً 30 دقيقة !1» تظهر معاينتها رقائق (النوع، اليوم، المدة،
     الأولوية) قبل Enter. المهمة تُضاف فعلاً إلى متجر المهام الوهمي (تظهر في صفحة المهام)، والأولوية
     للعرض فقط في العينة. وأي نص بلا كلمة «مهمة» أو «عادة» يُعرض أول صفٍّ له «إضافة كمهمة: …»، فلا تنتهي الكتابة
     إلى «لا نتائج» أبداً؛ ويبقى التحديد الأول على أول أمر مطابق إن وُجد، حتى لا تُضاف مهمة باسم صفحة عن طريق الخطأ. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Dialog as R } from 'radix-ui'
import { FOCUS_PLANS, type IconName } from '@/data/mock'
import { actions } from '@/data/store'
import { taskActions } from '@/data/tasks'
import { useOverlayRoot } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { NAV_GROUPS, navigate } from '@/router/router'
import { Icon, Kbd } from '@/ui'
import { openPalette, usePaletteOpen } from './palette-state'
import { KIND_LABEL, PRIORITY_WORD, minutesLabel, parseQuickAdd, plain, type QuickAdd } from './quickadd'

type Kind = 'nav' | 'overlay' | 'stay'
interface Cmd {
  id: string
  group: 'act' | 'nav'
  label: string
  hint?: string
  icon: IconName
  kbd?: string
  keywords: string
  kind: Kind
  run: () => void
}

const FAVORITE = FOCUS_PLANS.find((p) => p.favorite)!
const SAMPLE = 'مهمة كتابة التقرير غداً 4م 30 دقيقة !1'

function buildCommands(onAsk: () => void, showAsk: boolean): Cmd[] {
  const go = (to: string) => () => navigate(to)
  const acts: Cmd[] = [
    { id: 'a-habit', group: 'act', label: 'عادة جديدة', hint: 'محرر العادة', icon: 'plus', keywords: 'اضافه عاده habit new', kind: 'nav', run: go('habits/new') },
    { id: 'a-task', group: 'act', label: 'مهمة جديدة', hint: 'نموذج المهمة', icon: 'tasks', keywords: 'اضافه مهمه task new', kind: 'nav', run: go('tasks?new=1') },
    { id: 'a-focus', group: 'act', label: 'بدء تركيز', hint: `${FAVORITE.title} · ${FAVORITE.minutes} دقيقة`, icon: 'play', keywords: 'جلسه تركيز focus start', kind: 'nav', run: go(`focus?plan=${FAVORITE.id}&start=1`) },
    { id: 'a-log', group: 'act', label: 'تسجيل عادة', hint: 'العادات الباقية اليوم', icon: 'check', kbd: 'N', keywords: 'تاشير انجاز log', kind: 'overlay', run: () => actions.openQuickLog() },
    { id: 'a-morning', group: 'act', label: 'بدء يومية الصباح', icon: 'sun', keywords: 'صباح morning يوميه', kind: 'nav', run: go('day/morning') },
    { id: 'a-evening', group: 'act', label: 'إغلاق اليوم', icon: 'moon', keywords: 'مساء evening اغلاق يوميه', kind: 'nav', run: go('day/evening') },
    { id: 'a-breath', group: 'act', label: 'بدء جلسة تنفّس', icon: 'wind', keywords: 'تنفس breath', kind: 'nav', run: go('breath') },
    { id: 'a-ask', group: 'act', label: 'اسأل', hint: showAsk ? 'سؤال عن الأيام المسجّلة' : 'حقل السؤال في هذه الصفحة', icon: 'chat', kbd: 'Ctrl+J', keywords: 'سوال ask ai ذكاء', kind: 'overlay', run: onAsk },
    { id: 'a-keys', group: 'act', label: 'الاختصارات', hint: 'قائمة مفاتيح لوحة المفاتيح', icon: 'grid', kbd: '?', keywords: 'اختصارات shortcuts keyboard', kind: 'overlay', run: () => actions.openShortcuts() },
  ]
  const pages: Cmd[] = [
    ...NAV_GROUPS.flatMap((g) =>
      g.items.map<Cmd>((it) => ({ id: `p-${it.key}`, group: 'nav', label: it.label, hint: g.title, icon: it.icon, kbd: it.kbd, keywords: `${it.key} ${g.title}`, kind: 'nav', run: go(it.to) })),
    ),
    { id: 'p-ask', group: 'nav', label: 'صفحة اسأل', hint: 'مؤجل في المنتج', icon: 'chat', keywords: 'سوال ask', kind: 'nav', run: go('ask') },
    { id: 'p-mission', group: 'nav', label: 'رسالتي ورؤيتي', hint: 'الأهداف', icon: 'flag', keywords: 'رساله رؤيه mission vision', kind: 'nav', run: go('mission') },
    { id: 'p-settings', group: 'nav', label: 'الإعدادات', icon: 'gear', keywords: 'settings', kind: 'nav', run: go('settings') },
    { id: 'p-design', group: 'nav', label: 'نظام التصميم', hint: 'الرموز والطبقات والمكوّنات', icon: 'layers', keywords: 'تصميم design system glass زجاج', kind: 'nav', run: go('design-system') },
  ]
  return [...acts, ...pages]
}

const GROUP_TITLE = { qa: 'إضافة سريعة', act: 'إجراءات سريعة', nav: 'الانتقال إلى صفحة' } as const
type GroupKey = keyof typeof GROUP_TITLE

interface Opt { id: string; group: GroupKey; label: string; hint?: string; icon: IconName; kbd?: string; run: () => void; kind: Kind; /** the add row of plain text: never the default choice when a command matches */ implicit?: boolean }
/** «كمهمة» · «كعادة» · «كجلسة تركيز» */
const AS_KIND = (k: QuickAdd['kind']) => `ك${KIND_LABEL[k]}`

/** The sentence a screen reader gets for the preview (the chips themselves are sight only). */
function spokenOf(qa: QuickAdd): string {
  const parts = [`${KIND_LABEL[qa.kind]}: ${qa.title || 'بلا عنوان بعد'}`, qa.dayLabel ?? 'بلا موعد', ...(qa.timeLabel ? [`الساعة ${qa.timeLabel}`] : []), qa.minutes ? minutesLabel(qa.minutes) : 'بلا مدة', qa.priority ? PRIORITY_WORD[qa.priority] : 'أولوية عادية']
  return `المعاينة: ${parts.join('، ')}`
}

const PRI_HUE: Record<number, string> = { 1: 't-late', 2: 't-moo', 3: 't-foc', 4: 't-ink' }

function Preview({ qa }: { qa: QuickAdd }) {
  const chips: { k: string; v: string; set: boolean; icon?: IconName; hue?: string; sub?: string }[] = [
    { k: 'النوع', v: KIND_LABEL[qa.kind], set: true, icon: qa.kind === 'task' ? 'tasks' : qa.kind === 'habit' ? 'check' : 'play' },
    { k: 'اليوم', v: qa.dayLabel ?? 'بلا موعد', set: qa.dayLabel !== null, icon: 'cal', sub: qa.dayLabel && qa.dayDate && qa.dayDate !== qa.dayLabel ? qa.dayDate : undefined },
    ...(qa.timeLabel ? [{ k: 'الوقت', v: qa.timeLabel, set: true, icon: 'clock' as IconName }] : []),
    { k: 'المدة', v: qa.minutes ? minutesLabel(qa.minutes) : 'بلا مدة', set: qa.minutes !== null, icon: 'clock' },
    { k: 'الأولوية', v: qa.priority ? PRIORITY_WORD[qa.priority] : 'عادية', set: qa.priority !== null, icon: 'flag', hue: qa.priority ? PRI_HUE[qa.priority] : undefined },
  ]
  return (
    <div className="cp-preview">
      <p className="sr" role="status">{spokenOf(qa)}</p>
      <div className="cp-chips" aria-hidden="true">
        {chips.map((c) => (
          <span key={c.k} className={`cp-chip ${c.hue ?? ''}`} data-set={c.set}>
            {c.icon && <span className="cp-chip-ic"><Icon name={c.icon} size="xs" /></span>}
            <small>{c.k}</small>
            <b>{c.v}</b>
            {c.sub && <small className="cp-chip-sub">{c.sub}</small>}
          </span>
        ))}
      </div>
      {!qa.title && <p className="t-small" aria-hidden="true">العنوان بعد الكلمة الأولى، ثم Enter: {KIND_LABEL[qa.kind] === 'جلسة تركيز' ? 'للجلسة' : `لل${KIND_LABEL[qa.kind]}`}.</p>}
    </div>
  )
}

function Body({ onAsk, showAsk, markRan }: { onAsk: () => void; showAsk: boolean; markRan: (ran: boolean) => void }) {
  const { pageState } = useMock()
  const [q, setQ] = useState('')
  // the row the keys are on: null until the arrows or the pointer choose one (then the default below)
  const [active, setActive] = useState<number | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const cmds = useMemo(() => buildCommands(onAsk, showAsk), [onAsk, showAsk])
  const explicit = useMemo(() => parseQuickAdd(q), [q])
  // any other text is a task waiting to be added: «إضافة كمهمة: …» is always the first row
  const qa = useMemo(() => explicit ?? parseQuickAdd(q, true), [explicit, q])

  const submitQuick = (x: QuickAdd) => {
    const extras = [x.dayLabel, x.timeLabel, x.minutes ? minutesLabel(x.minutes) : null, x.priority ? `أولوية ${x.priority}` : null].filter(Boolean).join(' · ')
    const tail = extras ? ` · ${extras}` : ''
    if (x.kind === 'task') {
      markRan(false)
      taskActions.add({ title: x.title, due: x.due, estimateMin: x.minutes ?? undefined, note: x.timeLabel ? `الساعة ${x.timeLabel}` : undefined, pending: pageState === 'offline' || undefined }, { text: `${pageState === 'offline' ? 'حُفظت على هذا الجهاز' : 'أُضيفت مهمة'}: ${x.title}${tail}` })
      return
    }
    markRan(true)
    if (x.kind === 'habit') {
      navigate('habits/new')
      actions.toast(`فُتح محرر العادة: ${x.title}${tail}`)
    } else {
      navigate(`focus?plan=${FAVORITE.id}`)
      actions.toast(`تركيز جاهز: ${x.title}${x.minutes ? ` · ${minutesLabel(x.minutes)}` : ''}`)
    }
  }

  const options = useMemo<Opt[]>(() => {
    const out: Opt[] = []
    if (qa && qa.title) {
      out.push({
        id: 'qa', group: 'qa', label: `إضافة ${AS_KIND(qa.kind)}: ${qa.title}`, hint: [qa.dayLabel, qa.timeLabel, qa.minutes ? minutesLabel(qa.minutes) : null, qa.priority ? `أولوية ${qa.priority}` : null].filter(Boolean).join(' · ') || undefined,
        icon: 'plus', kind: qa.kind === 'task' ? 'stay' : 'nav', run: () => submitQuick(qa), implicit: !explicit,
      })
    }
    const toks = plain(q).split(/\s+/).filter(Boolean)
    const hit = (c: Cmd) => !toks.length || toks.every((t) => plain(`${c.label} ${c.hint ?? ''} ${c.keywords}`).includes(t))
    for (const g of ['act', 'nav'] as const) {
      for (const c of cmds) if (c.group === g && hit(c)) out.push({ id: c.id, group: g, label: c.label, hint: c.hint, icon: c.icon, kbd: c.kbd, run: c.run, kind: c.kind })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, qa, cmds, pageState])

  // plain text with a matching command: the first command is the default, so Enter on «العادات» opens the page; the add row is one arrow up
  const base = options[0]?.implicit && options.length > 1 ? 1 : 0
  const idx = Math.min(active ?? base, Math.max(0, options.length - 1))
  const activeId = options[idx] ? `cp-opt-${options[idx].id}` : undefined
  useEffect(() => {
    if (activeId) listRef.current?.querySelector<HTMLElement>(`#${activeId}`)?.scrollIntoView({ block: 'nearest' })
  }, [activeId])

  const choose = (o: Opt | undefined) => {
    if (!o) return
    if (o.id !== 'qa') markRan(o.kind !== 'stay')
    openPalette(false)
    if (o.kind === 'overlay') window.setTimeout(o.run, 0)
    else o.run()
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((idx + 1) % Math.max(1, options.length)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((idx - 1 + options.length) % Math.max(1, options.length)) }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); choose(options[idx]) }
  }

  const groups = (['qa', 'act', 'nav'] as const).map((g) => ({ g, items: options.filter((o) => o.group === g) })).filter((x) => x.items.length)
  return (
    <>
      <div className="cp-search">
        <Icon name="search" />
        <input
          className="cp-input" type="text" role="combobox" aria-expanded="true" aria-controls="cp-list" aria-autocomplete="list" aria-activedescendant={activeId}
          aria-label="بحث عن صفحة أو إجراء، أو كتابة مهمة" placeholder="بحث، أو «مهمة …» للإضافة" autoComplete="off" spellCheck={false} enterKeyHint="go"
          value={q} onChange={(e) => { setQ(e.target.value); setActive(null) }} onKeyDown={onKey} data-autofocus
        />
        <R.Close asChild><button type="button" className="icbtn" aria-label="إغلاق لوحة الأوامر"><Icon name="x" /></button></R.Close>
      </div>
      {qa && (explicit || qa.dayLabel || qa.timeLabel || qa.minutes || qa.priority) ? <Preview qa={qa} /> : !q && (
        <p className="cp-tip t-small">
          الإضافة السريعة: أي نص يُضاف كمهمة، ويُفهم فيه اليوم والوقت والمدة، وعلامة الأولوية !1 إلى !4. وكلمة «عادة» أو «تركيز» في أوله تغيّر النوع.{' '}
          <button type="button" className="cp-try" onClick={() => { setQ(SAMPLE); setActive(null); document.querySelector<HTMLInputElement>('.cp-input')?.focus() }}>مثال جاهز</button>
        </p>
      )}
      <div className="cp-list" id="cp-list" role="listbox" aria-label="النتائج" ref={listRef}>
        {groups.map(({ g, items }) => (
          <div key={g} role="group" aria-labelledby={`cp-g-${g}`} className="cp-group">
            <div id={`cp-g-${g}`} className="cp-gh" role="presentation">{GROUP_TITLE[g]}</div>
            {items.map((o) => {
              const sel = options[idx]?.id === o.id
              return (
                <div
                  key={o.id} id={`cp-opt-${o.id}`} role="option" aria-selected={sel} className="cp-opt"
                  onPointerMove={() => { const i = options.findIndex((x) => x.id === o.id); if (i !== idx) setActive(i) }}
                  onClick={() => choose(o)}
                >
                  <span className="cp-ic"><Icon name={o.icon} size="s" /></span>
                  <span className="cp-lbl"><span>{o.label}</span>{o.hint && <small>{o.hint}</small>}</span>
                  {o.kbd && <span className="cp-kbd" aria-hidden="true"><Kbd>{o.kbd}</Kbd></span>}
                  {sel && <span className="cp-enter" aria-hidden="true"><Icon name="chev" size="xs" /></span>}
                </div>
              )
            })}
          </div>
        ))}
        {!options.length && (
          <div className="cp-empty" role="presentation">
            <Icon name="search" />
            <b>لا نتائج لـ «{q}»</b>
            <span className="t-small">كلمة أقصر تُظهر نتائج أكثر، والنص الذي فيه عنوان يُضاف كمهمة مباشرة.</span>
          </div>
        )}
      </div>
      <p className="sr" role="status">{options.length ? `${options.length} نتيجة` : 'لا نتائج'}</p>
      <p className="cp-foot" aria-hidden="true"><span><Kbd>↑</Kbd> <Kbd>↓</Kbd> تنقّل</span><span><Kbd>Enter</Kbd> تنفيذ</span><span><Kbd>Esc</Kbd> إغلاق</span></p>
    </>
  )
}

export function CommandPalette({ onAsk, showAsk }: { onAsk: () => void; showAsk: boolean }) {
  const open = usePaletteOpen()
  const root = useOverlayRoot()
  const opener = useRef<HTMLElement | null>(null)
  const was = useRef(false)
  const ran = useRef(false)
  // read while the dialog opens, before the focus moves into it
  if (open && !was.current && typeof document !== 'undefined') {
    const a = document.activeElement
    opener.current = a instanceof HTMLElement && a !== document.body ? a : null
    ran.current = false
  }
  useEffect(() => { was.current = open }, [open])
  return (
    <R.Root open={open} onOpenChange={openPalette}>
      <R.Portal container={root ?? undefined}>
        <R.Overlay className="ov-scrim" />
        <R.Content
          className="cp glass strong"
          onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('.cp-input')?.focus() }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            // an item that moved the user elsewhere leaves the focus to where it went; Esc and the scrim give it back
            if (ran.current) return
            const el = opener.current
            opener.current = null
            if (el && el.isConnected) el.focus()
            else document.getElementById('page-title')?.focus()
          }}
        >
          <R.Title className="sr">لوحة الأوامر</R.Title>
          <R.Description className="sr">بحث عن صفحة أو إجراء سريع، أو كتابة مهمة بلغة عادية لإضافتها. الأسهم للتنقل وEnter للتنفيذ وEsc للإغلاق.</R.Description>
          <Body onAsk={onAsk} showAsk={showAsk} markRan={(r) => { ran.current = r }} />
        </R.Content>
      </R.Portal>
    </R.Root>
  )
}
