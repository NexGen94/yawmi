import source from '../../legal/privacy.ar.md?raw';
import { LegalPage } from './LegalPage';

/** /privacy: the privacy policy (a draft until W21's legal gate). Public. */
export default function PrivacyPage() {
  return <LegalPage source={source} other={{ href: '/terms', label: 'شروط الاستخدام' }} />;
}
