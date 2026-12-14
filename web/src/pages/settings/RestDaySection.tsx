import { useEffect, useId, useState } from 'preact/hooks';

import type { components } from '../../api/schema';
import { api } from '../../api/client';
import { unwrap } from '../../api/unwrap';
import { useQuery } from '../../data/query';
import { WEEKDAYS } from '../../habits/days';
import { fmt } from '../../lib/format';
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

/** The change, saved straight to the server (a setting, not an event): in force from today, never before. */
export async function saveRest(weekday: number | null): Promise<RestOut | undefined> {
  try {
    return await api.PUT('/v1/rest-days', { body: { id: uuidv7(), weekday } }).then(unwrap);
  } catch {
    return undefined;
  }
}

const valueOf = (weekday: number | null | undefined): string => (weekday == null ? NONE : String(weekday));

/** «يوم الراحة» (V2-P9): the weekly day that neither breaks a daily habit's streak nor counts as missed.
 *  Friday unless changed. A change is in force from today: the days already passed keep their judgement. */
export function RestDaySection({ online }: { online: boolean }) {
  const id = useId();
  const query = useQuery(restDaysKey, loadRest);
  const [current, setCurrent] = useState<RestOut | undefined>(undefined);
  // What the person picked and has not saved yet; until then the select shows the day in force.
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const saving = useSaving();
  // The choice is the person's: a change of person in this tab forgets it on screen.
  useEffect(
    () =>
      onPersonChange(() => {
        setCurrent(undefined);
        setPicked(undefined);
      }),
    [],
  );
  const rest = current ?? query.data;
  const choice = picked ?? valueOf(rest?.weekday);

  const save = async (): Promise<boolean> => {
    const next = await saveRest(choice === NONE ? null : Number(choice));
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
            يوم في الأسبوع لا يكسر سلسلة العادة اليومية ولا يُحسب يوماً فائتاً. والتغيير يسري من اليوم، ولا يتبدّل حكم
            يوم مضى.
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
            <Button disabled={!online || saving.busy || choice === valueOf(rest.weekday)} onClick={() => void saving.run(save)}>
              حفظ يوم الراحة
            </Button>
          </div>
          {rest.changes.length > 0 && (
            <p class="settings-note">
              {`آخر تغيير يسري من ${fmt.day(rest.changes[rest.changes.length - 1]?.effective_from ?? '')}`}
            </p>
          )}
          {!online && <p class="settings-hint">{OFFLINE_NOTE}</p>}
          <SaveNote status={saving.status} />
        </>
      )}
    </Card>
  );
}
