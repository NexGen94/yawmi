/* «رسالتي ورؤيتي»: the two texts exactly as they were written in the settings (nothing generated,
   suggested or reworded), large and quiet, the plan's twelve outcomes under them as what serves the
   vision. Empty: the brackets «(رسالتي)» «(رؤيتي)» and the way to write them. The ONE primary is the
   way to edit them, in the settings (the only place they are written). */
import { OUTCOMES, SETTINGS } from '@/data/mock'
import { useDomainGroups, useDomains } from '@/data/domains'
import { useLayout } from '@/mock/layout'
import { hrefOf } from '@/router/router'
import { PageHeader } from '@/shell'
import { Button, Card, CardHeader, Code, Icon, Skeleton, StateFrame, Tile, usePageState } from '@/ui'
import './goals.css'

function Words({ name, text }: { name: string; text: string }) {
  return (
    <Card className="gl-words">
      <h2>{name}</h2>
      <p className="gl-words-t">{text}</p>
    </Card>
  )
}

export default function MissionPage() {
  const layout = useLayout()
  const page = usePageState()
  const empty = page === 'empty'
  const show = useDomains((s) => s.show)
  const groups = useDomainGroups()
  const act = <Button variant="primary" icon="edit" to="settings?section=profile" size={layout === 'phone' ? 'm' : undefined}>{empty ? 'كتابتهما في الإعدادات' : 'تعديل في الإعدادات'}</Button>
  return (
    <>
      <PageHeader title="رسالتي ورؤيتي" meta="بكلماتي كما كُتبت، بلا تعديل ولا اقتراح" back="goals" crumbs={[{ label: 'الأهداف', to: 'goals' }, { label: 'رسالتي ورؤيتي' }]} actions={layout === 'tablet' ? undefined : act} />
      {layout === 'tablet' && <div className="gl-acts">{act}</div>}
      <StateFrame
        skeleton={<div className="gl-mission"><Skeleton card h={160} shape="card" /><Skeleton card h={160} shape="card" /></div>}
        errorText="تعذّرت قراءة الإعدادات الآن. هذه آخر نسخة محفوظة."
        offlineText="العرض من آخر نسخة محفوظة على هذا الجهاز. التعديل يحتاج اتصالاً."
      >
        {empty ? (
          <Card><div className="state-msg"><span className="tile t-foc"><Icon name="pen" /></span><h2>لم تُكتب رسالتي ورؤيتي بعد</h2><p>«(رسالتي)» و«(رؤيتي)» تُكتبان مرة في الإعدادات، وتظهران هنا وفي الرئيسية كما هما.</p></div></Card>
        ) : (
          <div className="gl-mission">
            <Words name="رسالتي" text={SETTINGS.mission} />
            <Words name="رؤيتي" text={SETTINGS.vision} />
          </div>
        )}
        <Card>
          <CardHeader icon="flag" hue="foc" title="ما يخدم الرؤية" sub={show ? 'المخرجات الاثنا عشر بمجالاتها' : 'المخرجات الاثنا عشر'} level={2} end={<a className="btn quiet" href={hrefOf('goals')}>الأهداف</a>} />
          <div className="gl-mis-doms">
            {(show ? groups : [{ key: 'all', title: '', icon: 'flag' as const, hue: 'foc' as const, outcomes: OUTCOMES }]).map((d) => (
              <div key={d.key} className="gl-mis-dom">
                {show && <span className="gl-mis-dh"><Tile icon={d.icon} hue={d.hue} /><b>{d.title}</b></span>}
                {d.outcomes.length === 0 && <p className="t-small">لا مخرجات</p>}
                <ul>
                  {d.outcomes.map((o) => (
                    <li key={o.code}>
                      <a href={hrefOf(`goals/${o.code}`)}>
                        <Code>{o.code}</Code>
                        <span className="grow">{o.title}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Card>
      </StateFrame>
    </>
  )
}
