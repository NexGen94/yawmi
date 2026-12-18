// A consent put by this tab (the dialog of a question, the AI settings): whoever shows what the consent sends hears it
// at once, and it outranks any reading of the consent that started before it (an older answer arriving later).

import type { components } from '../api/schema';

type ConsentOut = components['schemas']['ConsentOut'];

const listeners = new Set<(consent: ConsentOut) => void>();

export function onConsentChange(listener: (consent: ConsentOut) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The consent as the server just stored it. Called only while the person who put it is still the one in force. */
export function consentChanged(consent: ConsentOut): void {
  for (const listener of [...listeners]) listener(consent);
}
