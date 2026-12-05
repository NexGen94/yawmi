// The account requests of the settings (W15): the data export and the account deletion. Both go
// through `authedFetchAs`, pinned to the person captured first (the bearer token, one refresh on a 401,
// never a send under another person's token: SEC-7). Every message here is Arabic,
// neutral, and says what happened to the person's data.

import { authedFetchAs, UserChanged } from '../api/auth';
import type { components } from '../api/schema';
import { captureScope, type DeletedScope } from './wipe';

const EXPORT_URL = '/v1/export';
const DELETE_URL = '/v1/account/delete';
const FALLBACK_NAME = 'yawmi-export.json';
/** A file name the server sends is used only when it is plain: letters, digits, dot, dash, underscore. */
const PLAIN_NAME = /filename="([A-Za-z0-9._-]{1,80})"/;

export const NEEDS_CONNECTION = 'يحتاج اتصالاً';

/** The export could not be made. `offline` says there was no answer at all. */
export class ExportError extends Error {
  readonly offline: boolean;
  constructor(message: string, offline = false) {
    super(message);
    this.name = 'ExportError';
    this.offline = offline;
  }
}

export const UNKNOWN_OUTCOME =
  'تعذّر التأكد من نتيجة الحذف، وقد يكون بدأ. إن لم يعد الدخول بهذا الحساب ممكناً فقد بدأ حذفه فعلاً، وتكتمل بقية الخطوات دون حاجة إلى إجراء آخر. إعادة المحاولة متاحة.';

/** The deletion was refused before anything happened (the owner's account, a request the server
 *  turned down): the message says so, and nothing was deleted. */
export class DeletionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeletionError';
  }
}

/** The outcome of the request is not known. The server commits the deletion before it answers, so a
 *  lost reply, a 5xx or a 401 (the session died because the account did) may mean the account is already
 *  being deleted: the message never says that nothing was deleted. The reason says what was seen:
 *  - `network` and `server`: the request went out and the reply was lost or was a 5xx. A later retry that
 *    finds the session refused means the account is gone, since the same person was signed in a moment ago.
 *  - `session`: the server refused the session (a refused refresh, or a 401 after a refresh). It says
 *    nothing about whether anything was deleted.
 *  - `refresh`: the refresh itself failed without condemning the session (a 503 or 429, no answer in time,
 *    another tab holding the lock), so the request may never have been sent. It proves nothing either way. */
export class DeletionUnknown extends DeletionError {
  readonly reason: 'network' | 'server' | 'session' | 'refresh';
  constructor(reason: 'network' | 'server' | 'session' | 'refresh') {
    super(UNKNOWN_OUTCOME);
    this.name = 'DeletionUnknown';
    this.reason = reason;
  }
}

export interface ExportFile {
  filename: string;
  blob: Blob;
}

/** GET /v1/export: the person's data as one JSON file. */
export async function downloadExport(scope: DeletedScope = captureScope()): Promise<ExportFile> {
  let res: Response;
  try {
    res = await authedFetchAs(scope.user, EXPORT_URL);
  } catch (cause) {
    if (cause instanceof UserChanged) throw new ExportError('تعذّر تصدير البيانات الآن. إعادة المحاولة متاحة.');
    if (cause instanceof Error && cause.name === 'Unauthorized') {
      throw new ExportError('انتهت الجلسة. الدخول من جديد يتيح التصدير.');
    }
    if (cause instanceof Error && cause.name === 'RefreshError') {
      throw new ExportError('تعذّر تصدير البيانات الآن. إعادة المحاولة متاحة.');
    }
    throw new ExportError('تعذّر الاتصال بالخادم، فلم يُنشأ الملف. إعادة المحاولة متاحة.', true);
  }
  if (res.status === 401) throw new ExportError('انتهت الجلسة. الدخول من جديد يتيح التصدير.');
  if (!res.ok) throw new ExportError('تعذّر تصدير البيانات الآن. إعادة المحاولة متاحة.');
  const name = PLAIN_NAME.exec(res.headers.get('Content-Disposition') ?? '')?.[1];
  const blob = new Blob([await res.text()], { type: 'application/json' });
  return { filename: name ?? FALLBACK_NAME, blob };
}

/** Hand the file to the browser as a download. */
export function saveFile(file: ExportFile): void {
  const url = URL.createObjectURL(file.blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.filename;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export type DeletionOutcome = components['schemas']['DeleteAccountResult'];

/** POST /v1/account/delete with the confirmation. A 200 or 202 is the outcome. A refusal before anything
 *  happened (a 4xx other than 401) says that nothing was deleted. Anything after the request went out
 *  that does not tell (a lost reply, a 5xx, a 401) is `DeletionUnknown`: the account may be deleted. */
export async function requestDeletion(scope: DeletedScope = captureScope()): Promise<DeletionOutcome> {
  let res: Response;
  try {
    res = await authedFetchAs(scope.user, DELETE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
  } catch (cause) {
    // The refresh brought another person's token: the replay was not sent, and the first request was
    // refused with a 401, so nothing was deleted (SEC-7).
    if (cause instanceof UserChanged) throw new DeletionError('تعذّر حذف الحساب الآن، ولم يُحذف شيء. إعادة المحاولة متاحة.');
    // Only a refused session is `session`. A refresh that failed for a reason that does not condemn the
    // session (RefreshError) is its own reason: it is never read as "the account is gone".
    if (cause instanceof Error && cause.name === 'Unauthorized') throw new DeletionUnknown('session');
    if (cause instanceof Error && cause.name === 'RefreshError') throw new DeletionUnknown('refresh');
    throw new DeletionUnknown('network');
  }
  if (res.status === 200 || res.status === 202) {
    return (await res.json()) as DeletionOutcome;
  }
  if (res.status === 401) throw new DeletionUnknown('session');
  if (res.status >= 500) throw new DeletionUnknown('server');
  let detail: unknown;
  try {
    detail = ((await res.json()) as { detail?: unknown }).detail;
  } catch {
    detail = undefined;
  }
  if (res.status === 409 && typeof detail === 'string') throw new DeletionError(detail);
  throw new DeletionError('تعذّر حذف الحساب الآن، ولم يُحذف شيء. إعادة المحاولة متاحة.');
}
