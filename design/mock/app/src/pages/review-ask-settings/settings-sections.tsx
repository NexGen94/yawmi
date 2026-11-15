/* The eleven sections of the settings (web pages/settings), each a solid card. What changes:
   - one rank of buttons: a save is tonal and disabled until something changed; the section whose
     text changed gets the ONE prominent «حفظ» (the next step), never two at once by design;
   - choices (segmented, switches) save as they are made and say «حُفظ» beside the title;
   - offline, nothing that needs the server works, and the reason is said ONCE at the top of the
     page (ع8), not under every button.
   No key, token or password is shown anywhere: the provider is named, the key lives on the server. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ASK_CONSENT, SETTINGS } from '@/data/mock'
import { actions } from '@/data/store'
import { useMock } from '@/mock/state'
import { hrefOf, navigate } from '@/router/router'
import { Button, Card, Chip, Chips, ConfirmDialog, Disclosure, Icon, Kbd, Segmented, TextArea, TextField, Why, cx } from '@/ui'
import { ConsentDialog, ConsentNotice, Switch } from './ai'
import { SHORTCUTS_ALL } from './mock-extra'
import { ras, setRas, useRas, type MemItem } from './ras-store'

const DAY_SHORT = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت']

/** «حُفظ» for a few seconds beside a section title after an immediate save. */
function useSaved(): [boolean, () => void] {
  const [on, setOn] = useState(false)
  const t = useRef(0)
  useEffect(() => () => window.clearTimeout(t.current), [])
  return [on, () => { setOn(true); window.clearTimeout(t.current); t.current = window.setTimeout(() => setOn(false), 2600) }]
}
function SavedNote({ on }: { on: boolean }) {
  return <span className="st-saved" role="status">{on && <><Icon name="check" size="xs" />حُفظ</>}</span>
}

function Section({ id, icon, hue, title, sub, children, saved }: { id: string; icon: Parameters<typeof Icon>[0]['name']; hue: 'hab' | 'foc' | 'moo' | 'bre' | 'late' | 'ink'; title: string; sub?: string; children: ReactNode; saved?: boolean }) {
  return (
    <Card as="section" className="st-sec" aria-labelledby={`st-h-${id}`}>
      <div className="card-h" id={`st-${id}`}>
        <span className={`tile t-${hue}`}><Icon name={icon} /></span>
        <div className="grow"><h3 id={`st-h-${id}`}>{title}</h3>{sub && <span className="sub">{sub}</span>}</div>
        {saved !== undefined && <SavedNote on={saved} />}
      </div>
      <div className="st-body">{children}</div>
    </Card>
  )
}

/** Registers a section's unsaved text; returns the id of the section that holds the one primary. */
function useDirty(id: string, dirty: boolean) {
  useEffect(() => {
    setRas((s) => ({ dirty: dirty ? id : s.dirty === id ? null : s.dirty }))
  }, [id, dirty])
  useEffect(() => () => setRas((s) => ({ dirty: s.dirty === id ? null : s.dirty })), [id])
  return useRas((s) => s.dirty)
}

const useOff = () => useMock().pageState === 'offline'
const useEmpty = () => useMock().pageState === 'empty'

/* ---------- أنا ---------- */
export function ProfileSection() {
  const off = useOff()
  const empty = useEmpty()
  const mission = useRas((s) => s.mission)
  const vision = useRas((s) => s.vision)
  const baseM = empty ? '' : mission
  const baseV = empty ? '' : vision
  const [m, setM] = useState(baseM)
  const [v, setV] = useState(baseV)
  useEffect(() => { setM(baseM); setV(baseV) }, [baseM, baseV])
  const dirty = m !== baseM || v !== baseV
  const owner = useDirty('profile', dirty)
  return (
    <Section id="profile" icon="user" hue="hab" title="رسالتي ورؤيتي" sub="نص شخصي يُحفظ كما كُتب، ويظهر في الرئيسية بلا تعديل">
      <TextArea label="رسالتي" value={m} maxLength={600} rows={3} placeholder="(رسالتي)" onChange={(e) => setM(e.target.value)} />
      <TextArea label="رؤيتي" value={v} maxLength={600} rows={3} placeholder="(رؤيتي)" onChange={(e) => setV(e.target.value)} />
      <div className="st-acts">
        <Button variant={owner === null || owner === 'profile' ? 'primary' : 'tonal'} icon="check" disabled={!dirty || off} onClick={() => { setRas({ mission: m, vision: v }); actions.toast('حُفظت رسالتي ورؤيتي') }}>حفظ رسالتي ورؤيتي</Button>
        {!dirty && !off && <Why>يعمل الحفظ بعد تعديل النص.</Why>}
      </div>
    </Section>
  )
}

const TARGET_ERR = 'الهدف عدد صحيح من 5 إلى 600 دقيقة، أو فارغ بلا هدف'
const okTarget = (t: string) => t.trim() === '' || (/^\d+$/.test(t.trim()) && +t >= 5 && +t <= 600)
export function TargetsSection() {
  const off = useOff()
  const targets = useRas((s) => s.targets)
  const [f, setF] = useState(targets.focusDaily)
  const [b, setB] = useState(targets.breathWeekly)
  const dirty = f !== targets.focusDaily || b !== targets.breathWeekly
  const bad = !okTarget(f) || !okTarget(b)
  const owner = useDirty('targets', dirty)
  return (
    <Section id="targets" icon="target" hue="foc" title="الأهداف الرقمية" sub="يبقى الحقل الفارغ بلا هدف، ولا يُقترح رقم">
      <div className="st-two">
        <TextField label="هدف دقائق التركيز اليومي" inputMode="numeric" dir="ltr" value={f} onChange={(e) => setF(e.target.value)} hint="من 5 إلى 600 دقيقة" error={okTarget(f) ? undefined : TARGET_ERR} />
        <TextField label="هدف دقائق التنفّس الأسبوعي" inputMode="numeric" dir="ltr" value={b} onChange={(e) => setB(e.target.value)} hint="من 5 إلى 600 دقيقة" error={okTarget(b) ? undefined : TARGET_ERR} />
      </div>
      <div className="st-acts">
        <Button variant={owner === 'targets' && !bad ? 'primary' : 'tonal'} icon="check" disabled={!dirty || bad || off} onClick={() => { setRas({ targets: { focusDaily: f, breathWeekly: b } }); actions.toast('حُفظت الأهداف') }}>حفظ الأهداف</Button>
      </div>
    </Section>
  )
}

/* ---------- التذكيرات ---------- */
export function NotificationsSection() {
  const off = useOff()
  const push = useRas((s) => s.push)
  const owner = useRas((s) => s.dirty)
  return (
    <Section id="notifications" icon="bell" hue="moo" title="الإشعارات والتذكيرات" sub="تنبيهات يومية لتسجيل العادات والمتأخرات في أوقاتها">
      {push === 'on' ? (
        <p className="st-line" role="status"><Icon name="check" size="s" />الإشعارات مفعّلة على هذا الجهاز</p>
      ) : (
        <div className="st-acts">
          <Button variant={owner ? 'tonal' : 'primary'} icon="bell" disabled={off} onClick={() => { setRas({ push: 'on' }); actions.toast('فُعّلت الإشعارات على هذا الجهاز') }}>تفعيل الإشعارات</Button>
          <span className="t-small">يطلب المتصفح الإذن مرة واحدة.</span>
        </div>
      )}
    </Section>
  )
}

const timeOk = (t: string) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(t.trim())
function ReminderRow({ index }: { index: number }) {
  const off = useOff()
  const r = useRas((s) => s.reminders[index])
  const [time, setTime] = useState(r.time)
  const [days, setDays] = useState(r.days)
  const dirty = time !== r.time || days.join() !== r.days.join()
  const owner = useDirty(`rem-${r.key}`, dirty)
  const daysWord = days.length === 7 ? 'كل يوم' : days.length === 0 ? 'لا أيام' : days.map((d) => DAY_SHORT[d]).join('، ')
  const save = (patch: Partial<typeof r>) => setRas((s) => ({ reminders: s.reminders.map((x, i) => (i === index ? { ...x, ...patch } : x)) }))
  return (
    <div className={cx('st-rem', !r.on && 'off')}>
      <div className="st-rem-h">
        <b>{`تذكير ${r.label}`}</b>
        <span className="t-small">{r.on ? `${r.time} · ${daysWord}` : 'متوقف'}</span>
      </div>
      <TextField label={`وقت تذكير ${r.label}`} dir="ltr" inputMode="numeric" value={time} onChange={(e) => setTime(e.target.value)} hint="بصيغة 24 ساعة، مثل 21:00" error={timeOk(time) ? undefined : 'الوقت بصيغة ساعة:دقيقة، مثل 07:30'} />
      <Disclosure summary={`الأيام: ${daysWord}`}>
        <Chips label={`أيام تذكير ${r.label}`}>
          {DAY_SHORT.map((n, d) => (
            <Chip key={n} on={days.includes(d)} disabled={off} onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort())}>{n}</Chip>
          ))}
        </Chips>
      </Disclosure>
      <div className="st-acts">
        <Button variant={owner === `rem-${r.key}` && timeOk(time) ? 'primary' : 'tonal'} size="m" disabled={!dirty || !timeOk(time) || off} onClick={() => { save({ time, days, on: true }); actions.toast(`حُفظ تذكير ${r.label}`) }}>{`حفظ تذكير ${r.label}`}</Button>
        {r.on ? (
          <Button variant="quiet" size="m" disabled={off} onClick={() => { save({ on: false }); actions.toast(`أُوقف تذكير ${r.label}`, { undo: () => save({ on: true }) }) }}>{`إيقاف تذكير ${r.label}`}</Button>
        ) : (
          <Button variant="quiet" size="m" disabled={off} onClick={() => save({ on: true })}>{`تشغيل تذكير ${r.label}`}</Button>
        )}
      </div>
    </div>
  )
}
export function DayRemindersSection() {
  const off = useOff()
  const late = useRas((s) => s.late)
  const push = useRas((s) => s.push)
  const [saved, flash] = useSaved()
  const [lt, setLt] = useState(late.time)
  return (
    <Section id="reminders" icon="clock" hue="moo" title="تذكيرات اليوم والمتأخرات" sub="الصباح والمساء والمراجعة، وإشعار المتأخرات" saved={saved}>
      <div className="st-rems">{[0, 1, 2].map((i) => <ReminderRow key={i} index={i} />)}</div>
      <div className="st-rem">
        <Switch label="إشعار يومي بالمتأخرات" note={push === 'on' ? 'إشعار واحد في اليوم يلخّص ما تأخر، ما دام فيه متأخر.' : 'يعمل بعد تفعيل الإشعارات.'} checked={late.on} disabled={off} onChange={(on) => { setRas({ late: { ...late, on } }); flash() }} />
        <div className="st-inline">
          <TextField label="وقت إشعار المتأخرات" dir="ltr" inputMode="numeric" value={lt} onChange={(e) => setLt(e.target.value)} disabled={!late.on} error={timeOk(lt) ? undefined : 'الوقت بصيغة ساعة:دقيقة'} />
          <Button variant="tonal" size="m" disabled={off || !late.on || lt === late.time || !timeOk(lt)} onClick={() => { setRas({ late: { ...late, time: lt } }); flash() }}>حفظ وقت الإشعار</Button>
        </div>
      </div>
    </Section>
  )
}

/* ---------- الذكاء ---------- */
export function AiSection() {
  const off = useOff()
  const consent = useRas((s) => s.consent)
  const personal = useRas((s) => s.personal)
  const [asking, setAsking] = useState(false)
  const [saved, flash] = useSaved()
  return (
    <Section id="ai" icon="sparkle" hue="foc" title="الذكاء الاصطناعي" sub="المزوّد، والموافقة، وما يُرسل" saved={saved}>
      <dl className="st-kv">
        <div><dt>المزوّد الحالي</dt><dd>{ASK_CONSENT.provider}</dd></div>
        <div><dt>المفتاح</dt><dd>محفوظ على الخادم، ولا يظهر في التطبيق</dd></div>
        <div><dt>الموافقة</dt><dd className={consent ? 'st-on' : ''}><span className={cx('as-dot', consent && 'on')} aria-hidden="true" />{consent ? 'قائمة' : 'متوقفة'}</dd></div>
      </dl>
      {consent ? (
        <>
          <p className="t-label">الأرقام والعناوين وكلمات اليومية تُرسل إلى المزوّد عند كل طلب، لا قبله.</p>
          <Switch label="إرسال «رسالتي» و«رؤيتي» أيضاً" note="مغلق افتراضاً. لا يكتب الذكاء الاصطناعي بدلاً عنهما." checked={personal} disabled={off} onChange={(p) => { setRas({ personal: p }); flash() }} />
          <div className="st-acts"><Button variant="tonal" icon="x" disabled={off} onClick={ras.withdraw}>سحب الموافقة</Button></div>
        </>
      ) : (
        <ConsentNotice primary disabled={off} onEnable={() => setAsking(true)} />
      )}
      <ConsentDialog open={asking} onOpenChange={setAsking} onConsent={(p) => { ras.grant(p); actions.toast('فُعّل الذكاء الاصطناعي') }} />
    </Section>
  )
}

export function AiStyleSection() {
  const off = useOff()
  const lines = useRas((s) => s.lines)
  const tone = useRas((s) => s.tone)
  const checkin = useRas((s) => s.checkin)
  const [saved, flash] = useSaved()
  const set = (p: Parameters<typeof setRas>[0]) => { setRas(p); flash() }
  return (
    <Section id="ai-style" icon="chat" hue="foc" title="أسلوب الرد" sub="يُحفظ كل اختيار لحظة اختياره" saved={saved}>
      <div className="st-seg"><span className="field-l">عدد السطور</span>
        <Segmented label="عدد السطور" layout="fit" value={String(lines)} onChange={(v) => set({ lines: Number(v) as 1 | 2 })} options={[{ id: '1', label: 'سطر واحد', disabled: off }, { id: '2', label: 'سطران', disabled: off }]} /></div>
      <div className="st-seg"><span className="field-l">نبرة الرد</span>
        <Segmented label="نبرة الرد" layout="fit" value={tone} onChange={(v) => set({ tone: v as 'direct' | 'explained' })} options={[{ id: 'direct', label: 'مباشر', disabled: off }, { id: 'explained', label: 'مع الشرح', disabled: off }]} /></div>
      <div className="st-seg"><span className="field-l">موضع ملخص اليوم</span>
        <Segmented label="موضع ملخص اليوم" layout="fit" value={checkin} onChange={(v) => set({ checkin: v as 'morning' | 'evening' })} options={[{ id: 'morning', label: 'في الصباح', disabled: off }, { id: 'evening', label: 'بعد إغلاق اليوم', disabled: off }]} /></div>
      <p className="t-small">الرد تقدير من أرقام الأيام وكلماتها، وليس علاجاً ولا تشخيصاً ولا نصيحة مالية.</p>
    </Section>
  )
}

function MemRow({ kind, item }: { kind: 'notes' | 'lenses'; item: MemItem }) {
  const off = useOff()
  return (
    <li className={cx('st-mem', !item.active && 'off')}>
      <span className="grow">{item.text}{item.since && <span className="t-small"> · منذ {item.since}</span>}</span>
      <button type="button" role="switch" aria-checked={item.active} className="as-switch" aria-label={`${item.active ? 'مفعّلة' : 'معطّلة'}: ${item.text}`} disabled={off} onClick={() => ras.toggle(kind, item.id)}><i aria-hidden="true" /></button>
      <button type="button" className="icbtn" aria-label={`حذف «${item.text}»`} disabled={off} onClick={() => ras.remove(kind, item.id)}><Icon name="x" size="s" /></button>
    </li>
  )
}

export function LensesSection() {
  const off = useOff()
  const empty = useEmpty()
  const lenses = useRas((s) => s.lenses)
  const [text, setText] = useState('')
  const list = empty ? [] : lenses
  const consent = useRas((s) => s.consent)
  return (
    <Section id="lenses" icon="eye" hue="bre" title="العدسات" sub="قاعدة دائمة لقراءة البيانات، تُرفق بكل طلب ما دامت مفعّلة">
      {list.length === 0 ? <p className="t-label">لا عدسات بعد. تُكتب العدسة أدناه بجملة واحدة.</p> : (
        <ul className="st-mems" aria-label="العدسات">{list.map((l) => <MemRow key={l.id} kind="lenses" item={l} />)}</ul>
      )}
      <p className="t-small">عدسة تطلب تشخيصاً أو علاجاً تجعل كل رد «خارج النطاق» ما دامت مفعّلة.</p>
      <div className="st-inline">
        <TextField label="عدسة جديدة" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} />
        <Button variant={consent || text.trim() ? 'primary' : 'tonal'} size="m" icon="plus" disabled={off || !text.trim()} onClick={() => { ras.addLens(text.trim()); setText('') }}>إضافة عدسة</Button>
      </div>
    </Section>
  )
}

export function MemorySection() {
  const off = useOff()
  const empty = useEmpty()
  const notes = useRas((s) => s.notes)
  const lenses = useRas((s) => s.lenses)
  const consent = useRas((s) => s.consent)
  const personal = useRas((s) => s.personal)
  const mission = useRas((s) => s.mission)
  const [confirm, setConfirm] = useState(false)
  const list = empty ? [] : notes
  const count = list.length + (empty ? 0 : lenses.length)
  return (
    <Section id="memory" icon="layers" hue="moo" title="الذاكرة" sub="كل ما يُرفق بكل طلب، مكتوباً">
      <ul className="st-attached">
        <li><Icon name={consent ? 'check' : 'pause'} size="xs" />{consent ? 'أرقام العادات والأهداف وكلمات اليومية، بعد الموافقة' : 'لا شيء يُرسل قبل الموافقة'}</li>
        <li><Icon name="eye" size="xs" />{`العدسات المفعّلة: ${empty ? 0 : lenses.filter((l) => l.active).length}`}</li>
        <li><Icon name="layers" size="xs" />{`الملاحظات المحفوظة المفعّلة: ${list.filter((n) => n.active).length}، وتُرسل بيانات لا تعليمات`}</li>
        <li><Icon name="user" size="xs" />{personal && mission ? 'رسالتي ورؤيتي: تُرفقان بكل طلب' : 'رسالتي ورؤيتي: لا تُرفقان، فالنص الشخصي غير مشمول بالموافقة'}</li>
      </ul>
      <h4 className="st-sub">الملاحظات المحفوظة</h4>
      {list.length === 0 ? (
        <p className="t-label">لا ملاحظات محفوظة. «حفظ في الذاكرة» تحت جواب <a className="st-link" href={hrefOf('ask')}>«اسأل»</a> يضيف واحدة.</p>
      ) : (
        <ul className="st-mems" aria-label="الملاحظات المحفوظة">{list.map((n) => <MemRow key={n.id} kind="notes" item={n} />)}</ul>
      )}
      <div className="st-acts">
        <Button variant="danger" icon="refresh" disabled={off || count === 0} onClick={() => setConfirm(true)}>إعادة ضبط كاملة</Button>
        {count === 0 && !off && <Why>لا بنود في الذاكرة.</Why>}
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="إعادة ضبط الذاكرة؟"
        consequence={`يُحذف كل ما في الذاكرة: ${count} بنود من العدسات والملاحظات. لا يمكن التراجع.`}
        confirmLabel="حذف كل البنود"
        onConfirm={ras.resetMemory}
      />
    </Section>
  )
}

/* ---------- الجهاز والعرض ---------- */
export function DisplaySection() {
  const off = useOff()
  const digits = useRas((s) => s.digits)
  const [saved, flash] = useSaved()
  return (
    <Section id="display" icon="lang" hue="ink" title="العرض" sub="شكل الأرقام في التطبيق كله" saved={saved}>
      <Segmented label="شكل الأرقام" layout="fit" value={digits} onChange={(v) => { setRas({ digits: v as 'latn' | 'arab' }); flash() }} options={[{ id: 'latn', label: 'أرقام غربية', disabled: off }, { id: 'arab', label: 'أرقام هندية', disabled: off }]} />
      <p className="t-label">مثال: <span className="st-sample">{digits === 'latn' ? '12 من 16' : '١٢ من ١٦'}</span></p>
    </Section>
  )
}

export function DeviceSection() {
  const off = useOff()
  const { update } = useMock()
  return (
    <Section id="device" icon="phone" hue="ink" title="هذا الجهاز" sub="الجلسة على هذا المتصفح">
      <dl className="st-kv">
        <div><dt>الاسم</dt><dd>{SETTINGS.device.name}</dd></div>
        <div><dt>مقترن منذ</dt><dd>{SETTINGS.device.paired}</dd></div>
        <div><dt>الإصدار</dt><dd><span className="n ltr">{SETTINGS.device.version}</span>{update ? ' · نسخة جديدة متاحة' : ' · أحدث نسخة'}</dd></div>
      </dl>
      {update && (
        <p className="st-update" role="status">
          <Icon name="refresh" size="s" />
          <span className="grow">نسخة جديدة متاحة. لا شيء يتبدّل تحت جلسة مفتوحة حتى «تحديث الآن» في الشريط أسفل الشاشة.</span>
        </p>
      )}
      <div className="st-acts">
        <Button variant="tonal" icon="back" disabled={off} onClick={() => { actions.toast('خرج هذا الجهاز. الإقران يعيده.'); navigate('pair') }}>خروج من هذا الجهاز</Button>
      </div>
    </Section>
  )
}

export function ShortcutsSection() {
  return (
    <Section id="shortcuts" icon="grid" hue="ink" title="الاختصارات" sub="لوحة المفاتيح، على الحاسوب">
      <ul className="st-keys">
        {SHORTCUTS_ALL.map((s) => (
          <li key={s.does + s.keys.join()}><span className="grow">{s.does}</span><span className="st-kk">{s.keys.map((k, i) => <span key={k}>{i > 0 && <span className="t-small"> ثم </span>}<Kbd>{k}</Kbd></span>)}</span></li>
        ))}
      </ul>
    </Section>
  )
}
