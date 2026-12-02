import { useId, useState } from 'preact/hooks';

import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { useInstall } from './install';

/** The invitation to put «يومي» on the home screen: after the first tick, never on entry. «كيف أثبّت؟» unfolds
 *  the three steps in place; «ليس الآن» has the same weight (declining costs nothing and it does not come back);
 *  «تثبيت» shows only when the browser offered its own prompt. The three buttons weigh the same (none is primary:
 *  the page's one primary button is its next step, and accepting is not nudged over declining). It says what the person gets, no promise and no rush. */
export function InstallCard() {
  const install = useInstall();
  const [how, setHow] = useState(false);
  const stepsId = useId();
  if (install.state !== 'offered' || install.standalone) return null;
  return (
    <Card title="«يومي» على الشاشة الرئيسية" class="install-card">
      <p class="install-sub">سُجّلت أول عادة على هذا الجهاز</p>
      <p class="install-text">يُفتح بلمسة من الشاشة الرئيسية، ويعمل بلا اتصال أيضاً. لا شيء آخر يتغيّر.</p>
      {how && (
        <ol id={stepsId} class="install-steps">
          <li>فتح قائمة المتصفح.</li>
          <li>اختيار «تثبيت التطبيق»، أو «إضافة إلى الشاشة الرئيسية» في Safari.</li>
          <li>يظهر «يومي» بين التطبيقات، ويُفتح بلا شريط المتصفح.</li>
        </ol>
      )}
      <div class="install-acts">
        {install.canPrompt && (
          <Button onClick={() => void install.prompt()}>
            تثبيت
          </Button>
        )}
        <Button aria-expanded={how ? 'true' : 'false'} aria-controls={how ? stepsId : undefined} onClick={() => setHow(!how)}>
          كيف أثبّت؟
        </Button>
        <Button onClick={install.dismiss}>ليس الآن</Button>
      </div>
    </Card>
  );
}
