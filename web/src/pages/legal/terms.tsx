import source from '../../legal/terms.ar.md?raw';
import { LegalPage } from './LegalPage';

/** /terms: the terms of use (a draft until W21's legal gate). Public. */
export default function TermsPage() {
  return <LegalPage source={source} other={{ href: '/privacy', label: 'سياسة الخصوصية' }} />;
}
