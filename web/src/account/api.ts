// The account requests of the settings (W15): the data export and the account deletion. Both go
// through `authedFetch` (the bearer token, one refresh on a 401). Every message here is Arabic,
// neutral, and says what happened to the person's data.

import { authedFetch } from '../api/auth';
import type { components } from '../api/schema';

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

/** The deletion did not happen (or its outcome is unknown); the message says which. */
export class DeletionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeletionError';
  }
}

export interface ExportFile {
  filename: string;
  blob: Blob;
}

/** GET /v1/export: the person's data as one JSON file. */
export async function downloadExport(): Promise<ExportFile> {
  let res: Response;
  try {
    res = await authedFetch(EXPORT_URL);
  } catch (cause) {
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

/** POST /v1/account/delete with the confirmation. A 200 or 202 is the outcome; anything else leaves
 *  the account as it was and says so. */
export async function requestDeletion(): Promise<DeletionOutcome> {
  let res: Response;
  try {
    res = await authedFetch(DELETE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
  } catch {
    throw new DeletionError('تعذّر الاتصال بالخادم، ولم يُحذف شيء. إعادة المحاولة متاحة.');
  }
  if (res.status === 200 || res.status === 202) {
    return (await res.json()) as DeletionOutcome;
  }
  let detail: unknown;
  try {
    detail = ((await res.json()) as { detail?: unknown }).detail;
  } catch {
    detail = undefined;
  }
  if (res.status === 409 && typeof detail === 'string') throw new DeletionError(detail);
  throw new DeletionError('تعذّر حذف الحساب الآن، ولم يُحذف شيء. إعادة المحاولة متاحة.');
}
