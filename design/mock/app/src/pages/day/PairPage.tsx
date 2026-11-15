/* إقران هذا الجهاز: the bare shell (name and connection only, no «اسأل», no tab bar: 02-ia §2.2, ع29).
   One card: where the code comes from, the eight-character code, and «إقران هذا الجهاز». The code is
   one real input (typed, pasted, read by a screen reader) drawn as eight cells.
   States: offline keeps the field and disables the button with its reason; error is «تعذّر الاتصال»
   with «إعادة المحاولة»; loading is the pairing in progress; an expired code is said on the field.
   Mock: ZZZZ9999 is an expired code; any other eight characters pair. */
import { useEffect, useId, useRef, useState } from 'react'
import { PAIRING } from '@/data/mock'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { PageHeader } from '@/shell'
import { Banner, Button, Card, CardHeader, Icon, Why, cx } from '@/ui'
import { PAIRING_DEMO } from './mock-extra'
import './day.css'

type Phase = 'idle' | 'busy' | 'net' | 'expired' | 'paired'
const clean = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, PAIRING.codeLength)

export default function PairPage() {
  const { pageState } = useMock()
  const layout = useLayout()
  const id = useId()
  const [code, setCode] = useState('')
  const [phase, setPhase] = useState<Phase>(pageState === 'loading' ? 'busy' : 'idle')
  const [focused, setFocused] = useState(false)
  const timer = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  useEffect(() => {
    setPhase(pageState === 'loading' ? 'busy' : 'idle')
    if (pageState === 'loading') setCode(PAIRING_DEMO.valid)
  }, [pageState])

  const offline = pageState === 'offline'
  const full = code.length === PAIRING.codeLength
  const submit = () => {
    if (!full || offline || phase === 'busy') return
    setPhase('busy')
    timer.current = window.setTimeout(() => {
      if (pageState === 'error') return setPhase('net')
      if (code === PAIRING_DEMO.expired) return setPhase('expired')
      setPhase('paired')
    }, 900)
  }

  if (phase === 'paired') {
    return (
      <>
        <PageHeader title="إقران هذا الجهاز" />
        <Card className="dy-pair">
          <div className="state-msg">
            <span className="tile t-hab"><Icon name="check" /></span>
            <h2>اقترن هذا الجهاز</h2>
            <p>التسجيل من هذا الجهاز يُحفظ ويُرسل مثل الجهاز الأول. الإقران يُلغى من الإعدادات ← هذا الجهاز.</p>
            <Button variant="primary" icon="home" to="home">الانتقال إلى الرئيسية</Button>
          </div>
        </Card>
      </>
    )
  }

  const err = phase === 'expired' ? 'الكود غير صحيح أو انتهت مدته. يُطلب كود جديد من الجهاز المقترن.' : undefined
  const cells = Array.from({ length: PAIRING.codeLength }, (_, i) => code[i] ?? '')
  const caret = focused ? Math.min(code.length, PAIRING.codeLength - 1) : -1

  return (
    <>
      <PageHeader title="إقران هذا الجهاز" meta="خطوة واحدة قبل التسجيل من هذا الجهاز" />
      <Card className="dy-pair" as="section" aria-labelledby="pair-h">
        <CardHeader icon="link" hue="foc" id="pair-h" title="كود الإقران" sub="ثماني خانات، حروف لاتينية وأرقام" level={2} />
        <p className="dy-pair-where">{PAIRING.where}</p>
        {offline && <Banner tone="off">الإقران يحتاج اتصالاً. الكود يبقى مكتوباً حتى يعود الاتصال.</Banner>}
        {phase === 'net' && <Banner tone="err" action={<Button variant="quiet" icon="refresh" onClick={submit}>إعادة المحاولة</Button>}>تعذّر الاتصال. الكود لم يُرسل.</Banner>}
        <form
          className="dy-pair-form"
          onSubmit={(ev) => { ev.preventDefault(); submit() }}
        >
          <label className="field-l" htmlFor={id}>الكود</label>
          <div className={cx('dy-code', err && 'bad', phase === 'busy' && 'busy')} onClick={() => input.current?.focus()}>
            <input
              ref={input}
              id={id}
              className="dy-code-in"
              value={code}
              inputMode="text"
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              disabled={phase === 'busy'}
              aria-invalid={err ? true : undefined}
              aria-describedby={err ? `${id}-e` : `${id}-h`}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onChange={(ev) => { setCode(clean(ev.currentTarget.value)); if (phase !== 'busy') setPhase('idle') }}
            />
            <div className="dy-cells" aria-hidden="true">
              {cells.map((c, i) => (
                <span key={i} className={cx('dy-cell', c && 'on', i === caret && 'caret', i === 3 && 'gap')}>{c}</span>
              ))}
            </div>
          </div>
          {err ? (
            <span className="field-err" id={`${id}-e`}><Icon name="alert" size="xs" />{err}</span>
          ) : (
            <span className="field-hint" id={`${id}-h`}>{`${code.length} من ${PAIRING.codeLength}${layout === 'phone' ? '' : ' · يُلصق الكود كاملاً أيضاً'}`}</span>
          )}
          <Button type="submit" variant="primary" icon="link" wide={layout === 'phone'} loading={phase === 'busy'} disabled={!full || offline || phase === 'busy'}>
            {phase === 'busy' ? 'جارٍ الإقران' : 'إقران هذا الجهاز'}
          </Button>
          {!full && !offline && phase !== 'busy' && <Why>الإقران يتاح بعد كتابة الخانات الثماني.</Why>}
          {offline && <Why>الزر معطّل حتى يعود الاتصال.</Why>}
        </form>
      </Card>
    </>
  )
}
