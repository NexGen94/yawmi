import { useEffect, useId, useRef, useState } from 'preact/hooks';

import type { components } from '../../api/schema';
import { api } from '../../api/client';
import { unwrap } from '../../api/unwrap';
import { mayAct, scopeFetch, type ScopeTicket, scopeTicket, ticketHolds } from '../../data/cache';
import { useQuery } from '../../data/query';
import { WEEKDAYS } from '../../habits/days';
import { fmt } from '../../lib/format';
import { userToday } from '../../lib/today';
import { OFFLINE_NOTE, SaveNote, useSaving } from '../../settings/saving';
import { onPersonChange } from '../../sync/scope';
import { uuidv7 } from '../../sync/uuidv7';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Skeleton } from '../../ui/Skeleton';
import { sectionAnchor } from './sections';

type RestOut = components['schemas']['RestOut'];

export const restDaysKey = 'rest-days';
const NONE = 'none';

async function loadRest(signal: AbortSignal): Promise<RestOut> {
  return api.GET('/v1/rest-days', { signal }).then(unwrap);
}

/** The change, saved straight to the server (a setting, not an event): in force from today, never before.
 *  It is the change of the person `ticket` was taken for (SEC-5): nothing goes out once the scope has
 *  changed or the page may not act, the request is tied to that person (`scopeFetch`), and an answer that
 *  comes back after a change of person is not returned. */
export async function saveRest(weekday: number | null, ticket: ScopeTicket): Promise<RestOut | undefined> {
  if (!ticketHolds(ticket) || !mayAct()) return undefined;
  const fetch = scopeFetch();
  try {
    const out = await api.PUT('/v1/rest-days', { body: { id: uuidv7(), weekday }, fetch }).then(unwrap);
    return ticketHolds(ticket) ? out : undefined;
  } catch {
    return undefined;
  }
}

const valueOf = (weekday: number | null | undefined): string => (weekday == null ? NONE : String(weekday));

const nameOf = (weekday: number | null): string => (weekday == null ? '«بلا يوم راحة»' : `يوم ${WEEKDAYS[weekday] ?? ''}`);

/** «يوم الراحة» (V2-P9): the weekly day that neither breaks the streak of an every-day habit nor counts as
 *  missed. Friday unless changed. A change is in force from today, or a week after the last change if that
 *  was less than a week ago: the days already passed keep their judgement. The select shows the latest
 *  change (the one chosen), and a change that waits says when it takes effect; choosing the day in force
 *  again cancels it. */
export function RestDaySection({ online }: { online: boolean }) {
  const id = useId();
  const query = useQuery(restDaysKey, loadRest);
  const [current, setCurrent] = useState<RestOut | undefined>(undefined);
  // What the person picked and has not saved yet; until then the select shows the latest change.
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const saving = useSaving();
  const reload = useRef(query.reload);
  reload.current = query.reload;
  const resetSaving = useRef(saving.reset);
  resetSaving.current = saving.reset;
  // The choice is the person's: a change of person in this tab forgets it and reads the new person's.
  useEffect(
    () =>
      onPersonChange(() => {
        setCurrent(undefined);
        setPicked(undefined);
        resetSaving.current(); // the last person's «تم الحفظ» is not this one's
        reload.current();
      }),
    [],
  );
  const rest = current ?? query.data;
  const latest = rest?.changes[rest.changes.length - 1];
  const chosen = latest ? latest.weekday : rest?.weekday;
  const choice = picked ?? valueOf(chosen);
  const ahead = latest !== undefined && latest.effective_from > userToday();
  // a change that waits says when it takes effect; one that changes nothing (a cancel) says nothing
  const waiting = ahead && latest.weekday !== rest?.weekday ? latest : undefined;
  const noted = ahead ? undefined : latest;

  const save = async (): Promise<boolean> => {
    const ticket = scopeTicket(); // before the await: the change and its answer are the person's who asked
    const next = await saveRest(choice === NONE ? null : Number(choice), ticket);
    if (next) {
      setCurrent(next);
      setPicked(undefined);
    }
    return next !== undefined;
  };

  return (
    <Card title="يوم الراحة" class="settings-card" id={sectionAnchor('rest-day')}>
      {rest === undefined ? (
        query.state === 'loading' ? (
          <Skeleton blockSize="64px" />
        ) : (
          <>
            <p class="settings-note" role="alert">
              تعذّرت قراءة يوم الراحة.
            </p>
            <Button onClick={query.reload}>إعادة المحاولة</Button>
          </>
        )
      ) : (
        <>
          <p class="settings-note">
            يوم في الأسبوع لا يكسر سلسلة عادة كل يوم ولا يُحسب يوماً فائتاً. والتغيير يسري من اليوم، ولا يتبدّل حكم يوم
            مضى. وتغيير قبل مرور أسبوع على سابقه يسري بعد أسبوع منه.
          </p>
          <div class="field">
            <label class="field-label" for={id}>
              يوم الراحة الأسبوعي
            </label>
            <select
              id={id}
              class="field-input"
              value={choice}
              onChange={(event) => {
                saving.reset();
                setPicked(event.currentTarget.value);
              }}
            >
              {WEEKDAYS.map((name, weekday) => (
                <option key={name} value={String(weekday)}>
                  {name}
                </option>
              ))}
              <option value={NONE}>بلا يوم راحة</option>
            </select>
          </div>
          <div class="settings-actions">
            <Button disabled={!online || saving.busy || choice === valueOf(chosen)} onClick={() => void saving.run(save)}>
              حفظ يوم الراحة
            </Button>
          </div>
          {waiting ? (
            <p class="settings-note">
              {`يوم الراحة الآن ${rest.weekday == null ? '«بلا يوم راحة»' : WEEKDAYS[rest.weekday]}، ويسري ${nameOf(waiting.weekday)} من ${fmt.day(waiting.effective_from)}`}
            </p>
          ) : (
            noted && <p class="settings-note">{`آخر تغيير يسري من ${fmt.day(noted.effective_from)}`}</p>
          )}
          {!online && <p class="settings-hint">{OFFLINE_NOTE}</p>}
          <SaveNote status={saving.status} />
        </>
      )}
    </Card>
  );
}
