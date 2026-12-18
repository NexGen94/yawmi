import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { api } from '../../api/client';
import { kvGet } from '../../data/cache';
import type { QueryState } from '../../data/query';
import { useConsent, useMemory } from '../../settings/aiData';
import { useDigits } from '../../settings/digits';
import { useSettings } from '../../settings/data';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { AiSection } from './AiSection';
import { AiStyleSection } from './AiStyleSection';
import { CalendarSection } from './CalendarSection';
import { DayRemindersSection } from './DayRemindersSection';
import { RestDaySection } from './RestDaySection';
import { WeeklyReviewSection } from './WeeklyReviewSection';
import { DisplaySection } from './DisplaySection';
import { LensesList } from './LensesList';
import { MemoryList } from './MemoryList';
import { NotificationsSection } from './NotificationsSection';
import { PrivacySection } from './PrivacySection';
import { ProfileSection } from './ProfileSection';
import { type AccountInfo, SessionSection } from './SessionSection';
import { type SectionId, sectionAnchor, sectionFromQuery } from './sections';
import { motionReduced } from '../../settings/motion-choice';
import { TargetsSection } from './TargetsSection';
import './settings.css';

export interface SettingsPageProps {
  state?: QueryState;
  stale?: boolean;
  deviceName?: string;
  onRetry?(): void;
}

/** The account of the session (GET /v1/me), or undefined while it is not known: offline, or a
 *  device from before accounts whose token names nobody. */
function useAccount(): AccountInfo | undefined {
  const [account, setAccount] = useState<AccountInfo | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    api
      .GET('/v1/me')
      .then(({ data }) => {
        if (!cancelled && data) setAccount({ email: data.email, isOwner: data.is_owner });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return account;
}

export default function SettingsPage(props: SettingsPageProps) {
  // The numbers on this page are drawn again when the digits setting changes.
  useDigits();
  const account = useAccount();
  const settings = useSettings();
  const consent = useConsent();
  const memory = useMemory();
  const [loading, setLoading] = useState<boolean>(props.state === undefined);
  const [error, setError] = useState<boolean>(false);
  const [deviceInfo, setDeviceInfo] = useState<{ id?: string; name?: string } | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (props.state !== undefined) return;
    let cancelled = false;
    setLoading(true);
    setError(false);

    Promise.all([kvGet<string>('device_id'), kvGet<string>('device_name')])
      .then(([id, name]) => {
        if (cancelled) return;
        if (id) {
          setDeviceInfo({ id, name: name ?? 'متصفح الحاسوب' });
        } else {
          setDeviceInfo(null);
        }
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError(true);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [props.state, nonce]);

  let computedState: QueryState;
  if (props.state !== undefined) {
    computedState = props.state;
  } else if (error) {
    computedState = 'error';
  } else if (!isOnline) {
    computedState = 'offline';
  } else if (loading) {
    computedState = 'loading';
  } else {
    computedState = 'ready';
  }

  const isOffline = computedState === 'offline';
  const stale = props.stale ?? (isOffline && !loading && !error);
  const deviceName = props.deviceName ?? deviceInfo?.name;
  // A device without a session (no device record) has nothing to sign out of.
  const paired = props.deviceName !== undefined || deviceInfo !== null;
  // The badge says «نسخة محفوظة» only when the page shows a reply of the server. With the device
  // record alone (read from this device, not from the server) it says «بلا اتصال».
  const staleLabel = props.stale === undefined && settings.data === undefined ? 'بلا اتصال' : undefined;

  // `/settings?section=…`: once the settings are read (the sections keep their places before and
  // after), the page goes to that section once, and its heading takes the focus. An unknown section
  // leaves the page at the top.
  const linked = useRef(false);
  // A saved copy shown offline has its sections too.
  const ready = (computedState === 'ready' || (computedState === 'offline' && stale)) && settings.query.state !== 'loading';
  useEffect(() => {
    if (linked.current || !ready) return;
    linked.current = true;
    const section = sectionFromQuery(window.location.search);
    if (section === null) return;
    const card = document.getElementById(sectionAnchor(section));
    if (card === null) return;
    const calm = motionReduced();
    card.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
    // `&field=…` names a field of the section (`/mission`'s edit link: «رسالتي»): the focus goes into it; else the
    // heading takes it
    const field = new URLSearchParams(window.location.search).get('field');
    const input = field === null || !/^[a-z]+$/.test(field) ? null : card.querySelector<HTMLElement>(`[name="${field}"]`);
    if (input !== null) {
      input.focus({ preventScroll: true });
      return;
    }
    const heading = card.querySelector<HTMLElement>('.card-title');
    heading?.setAttribute('tabindex', '-1');
    heading?.focus({ preventScroll: true });
  }, [ready]);

  const handleRetry = () => {
    if (props.onRetry) {
      props.onRetry();
    } else {
      setNonce((n) => n + 1);
    }
  };

  const skeleton = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <Skeleton blockSize="100px" inlineSize="100%" />
      <Skeleton blockSize="140px" inlineSize="100%" />
    </div>
  );

  return (
    <div class="settings-page">
      <h1>الإعدادات</h1>

      <StateFrame
        state={computedState}
        stale={stale}
        staleLabel={staleLabel}
        emptyText=""
        empty={false}
        onRetry={handleRetry}
        skeleton={skeleton}
      >
        <div class="settings-layout">
          <GroupIndex groups={settings.data === undefined ? GROUPS.filter((g) => g.id !== 'ai') : GROUPS} initial={groupOfLink()} />
          <div class="settings-groups">
            <SettingsGroup id="me" title="أنا">
              {settings.data !== undefined ? (
                <ProfileSection key="profile" settings={settings.data} online={!isOffline} onSave={settings.save} />
              ) : (
                <SettingsUnread loading={settings.query.state === 'loading'} onRetry={settings.query.reload} />
              )}
              {settings.data !== undefined && (
                <>
                  <CalendarSection settings={settings.data} online={!isOffline} onSave={settings.save} />
                  <TargetsSection settings={settings.data} online={!isOffline} onSave={settings.save} />
                </>
              )}
            </SettingsGroup>
            <SettingsGroup id="remind" title="التذكيرات والراحة">
              <NotificationsSection disabled={isOffline} />
              {settings.data !== undefined && (
                <>
                  <DayRemindersSection settings={settings.data} online={!isOffline} onSave={settings.save} />
                  <RestDaySection online={!isOffline} />
                  <WeeklyReviewSection settings={settings.data} online={!isOffline} onSave={settings.save} />
                </>
              )}
            </SettingsGroup>
            {settings.data !== undefined && (
              <SettingsGroup id="ai" title="الذكاء">
                <AiSection consent={consent} online={!isOffline} />
                <AiStyleSection settings={settings.data} online={!isOffline} onSave={settings.save} />
                <LensesList memory={memory} online={!isOffline} />
                <MemoryList memory={memory} online={!isOffline} mission={settings.data.mission} vision={settings.data.vision} />
              </SettingsGroup>
            )}
            <SettingsGroup id="device" title="الجهاز والعرض والخصوصية">
              {settings.data !== undefined && <DisplaySection settings={settings.data} online={!isOffline} onSave={settings.save} />}
              <SessionSection deviceName={deviceName} paired={paired} disabled={isOffline} account={account} />
              <PrivacySection online={!isOffline} aiCard={settings.data !== undefined} />
            </SettingsGroup>
          </div>
        </div>
      </StateFrame>
    </div>
  );
}

// The four groups of the page (V3-09, the prototype's index): the cards keep their own ids and `?section=` links.
type GroupId = 'me' | 'remind' | 'ai' | 'device';
const GROUP_OF: Record<SectionId, GroupId> = {
  profile: 'me',
  calendar: 'me',
  targets: 'me',
  notifications: 'remind',
  nudges: 'remind',
  'day-reminders': 'remind',
  'rest-day': 'remind',
  'weekly-review': 'remind',
  ai: 'ai',
  'ai-style': 'ai',
  display: 'device',
  session: 'device',
  privacy: 'device',
};
/** The group of the section a `?section=` link names: the index shows it as the current one. */
const groupOfLink = (): GroupId => {
  const section = typeof window === 'undefined' ? null : sectionFromQuery(window.location.search);
  return section === null ? 'me' : GROUP_OF[section];
};
const GROUPS: readonly { id: GroupId; title: string }[] = [
  { id: 'me', title: 'أنا' },
  { id: 'remind', title: 'التذكيرات والراحة' },
  { id: 'ai', title: 'الذكاء' },
  { id: 'device', title: 'الجهاز والعرض والخصوصية' },
];
const groupAnchor = (id: GroupId): string => `settings-group-${id}`;

/** One group: a region named by its heading, which takes the focus when the index brings it into view. */
function SettingsGroup({ id, title, children }: { id: GroupId; title: string; children: ComponentChildren }) {
  const headingId = `${groupAnchor(id)}-title`;
  return (
    <section class="settings-group" id={groupAnchor(id)} aria-labelledby={headingId}>
      <h2 class="settings-group-title" id={headingId} tabIndex={-1}>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** The index of the four groups: a sticky column of 240px beside the cards on a desktop, a row of tabs above them on
 *  a phone (settings.css). A group chosen is brought into view and its heading takes the focus. */
function GroupIndex({ groups, initial }: { groups: readonly { id: GroupId; title: string }[]; initial: GroupId }) {
  const [current, setCurrent] = useState<GroupId>(initial);
  const go = (id: GroupId): void => {
    setCurrent(id);
    const group = document.getElementById(groupAnchor(id));
    if (group === null) return;
    group.scrollIntoView({ block: 'start' });
    document.getElementById(`${groupAnchor(id)}-title`)?.focus({ preventScroll: true });
  };
  return (
    <nav class="settings-nav" aria-label="أقسام الإعدادات">
      {groups.map((g) => (
        <button key={g.id} type="button" class="settings-nav-item" aria-current={current === g.id ? 'true' : undefined} onClick={() => go(g.id)}>
          {g.title}
        </button>
      ))}
    </nav>
  );
}

/** The settings of the person could not be read (or are being read): the sections that need them wait. */
function SettingsUnread({ loading, onRetry }: { loading: boolean; onRetry(): void }) {
  if (loading) return <Skeleton blockSize="140px" inlineSize="100%" />;
  return (
    <Card title="رسالتي ورؤيتي والتذكيرات والعرض" class="settings-card">
      <p class="settings-note">تعذّرت قراءة هذه الإعدادات الآن.</p>
      <Button onClick={onRetry}>إعادة قراءة الإعدادات</Button>
    </Card>
  );
}
