// The time zones the person can choose from (W4): the browser's own list of IANA names, with an
// Arabic name where the browser has one. The names are searched as typed, by the identifier
// (`Los Angeles`, `Asia/Riyadh`) and by the Arabic name.

import { DEFAULT_TZ, isKnownZone } from '../domain/days';

/** The zone this browser is in, if it names one the app knows: offered to the person, never saved by itself. */
export function detectedZone(): string | undefined {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && isKnownZone(zone) ? zone : undefined;
  } catch {
    return undefined;
  }
}

/** Every zone name the browser lists, with `UTC` and the default (a list may leave either out). */
export function allZones(): string[] {
  let listed: string[] = [];
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
    listed = supported ? supported('timeZone') : [];
  } catch {
    listed = [];
  }
  return [...new Set([DEFAULT_TZ, 'UTC', ...listed])].filter(isKnownZone).sort((a, b) => a.localeCompare(b));
}

const names = new Map<string, string>();

/** The Arabic name of a zone («توقيت السعودية»), or the identifier when the browser has no Arabic name.
 *  Western digits in both cases. */
export function zoneName(zone: string): string {
  const known = names.get(zone);
  if (known !== undefined) return known;
  let name = zone;
  try {
    const parts = new Intl.DateTimeFormat('ar-u-nu-latn', { timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts(
      new Date(Date.UTC(2026, 0, 15)),
    );
    name = parts.find((p) => p.type === 'timeZoneName')?.value ?? zone;
  } catch {
    name = zone;
  }
  names.set(zone, name);
  return name;
}

const normal = (text: string): string => text.toLowerCase().replace(/[_/]+/g, ' ').trim();

/** The zones that match what was typed, at most `limit`: every word of the text appears in the
 *  identifier or in the Arabic name. Nothing typed matches nothing. */
export function searchZones(zones: readonly string[], text: string, limit = 8): string[] {
  const words = normal(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const found: string[] = [];
  for (const zone of zones) {
    const hay = `${normal(zone)} ${zoneName(zone)}`.toLowerCase();
    if (words.every((word) => hay.includes(word))) found.push(zone);
    if (found.length >= limit) break;
  }
  return found;
}
