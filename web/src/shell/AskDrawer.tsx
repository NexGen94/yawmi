import { useEffect, useState } from 'preact/hooks';

import { endAsk, onAskOpen } from '../ask/controller';
import { navigate } from '../lib/navigate';
import { onPersonChange } from '../sync/scope';
import { Button } from '../ui/Button';
import { Drawer } from '../ui/Drawer';
import { Skeleton } from '../ui/Skeleton';

type AskModule = typeof import('../pages/ask/AskPanel');

/** The field of the question inside the page `/ask`. */
function askPageField(): HTMLElement | null {
  return document.querySelector<HTMLElement>('#main .ask-page .field-input');
}

/** The side panel «مساعد يومي» (V3-10A, D-171 #4 #6): it opens over the page from the header's «سؤال» (and the
 *  capsule's, on a phone), on every page, and the page under it stays where it was; no key opens it (D-171). The
 *  conversation and the composer are a lazy chunk, loaded the first time it opens, so they stay out of the first
 *  load. On the /ask page opening it only moves the focus to the field that is there. */
export function AskDrawer() {
  const [open, setOpen] = useState(false);
  const [mod, setMod] = useState<AskModule | null>(null);
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(
    () =>
      onAskOpen(() => {
        if (location.pathname === '/ask') {
          askPageField()?.focus();
          return;
        }
        setOpen(true);
      }),
    [],
  );

  // The question and the answer are one person's. On every change of person (this tab's sign-out, another tab's, a
  // pairing over a session) the drawer closes and the panel is dropped; the conversation empties itself on the same
  // change (ai/conversation), so the next person opens an empty one and nothing of the first stays on screen or in
  // memory (SEC-5 round 4). Every such change leaves through an in-app route change with no reload.
  useEffect(
    () =>
      onPersonChange(() => {
        setOpen(false);
        setMod(null);
        setFailed(false);
      }),
    [],
  );

  // On /ask the page holds the assistant: a route there (Back, a link) closes the panel, so it is never on screen twice.
  useEffect(() => {
    const onRoute = (): void => {
      if (location.pathname === '/ask') setOpen(false);
    };
    addEventListener('popstate', onRoute);
    return () => removeEventListener('popstate', onRoute);
  }, []);

  // The shell is gone: the conversation of this mount goes with it.
  useEffect(() => endAsk, []);

  useEffect(() => {
    if (!open || mod !== null) return;
    let alive = true;
    setFailed(false);
    import('../pages/ask/AskPanel').then(
      (module) => alive && setMod(module),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [open, mod, nonce]);

  // The panel arrives after the drawer opened (the first time): the focus goes to its field then.
  useEffect(() => {
    if (!open || mod === null) return;
    const field = document.querySelector<HTMLElement>('.drawer .field-input');
    // Unless the person already moved into the panel's own content.
    const inBody = document.activeElement?.closest('.drawer [data-layer-body]') ?? null;
    if (field && inBody === null) field.focus();
  }, [open, mod]);

  /** «توسيع إلى صفحة كاملة»: the same conversation on /ask, which keeps where it came from for «تصغير». */
  const expand = (module: AskModule): void => {
    module.expandFrom(location.pathname + location.search);
    setOpen(false);
    navigate('/ask');
  };

  return (
    <Drawer open={open} title="مساعد يومي" onClose={() => setOpen(false)} actions={mod !== null ? <mod.AskFoot place="drawer" /> : undefined}>
      {mod !== null ? (
        <mod.AskBody onExpand={() => expand(mod)} />
      ) : failed ? (
        <div class="state-message" role="alert">
          <p class="state-text">تعذّر التحميل</p>
          <Button onClick={() => setNonce(nonce + 1)}>إعادة المحاولة</Button>
        </div>
      ) : (
        <div class="state-frame" aria-busy="true">
          <span class="visually-hidden" role="status">
            جارٍ التحميل
          </span>
          <Skeleton blockSize="var(--fs-num)" inlineSize="40%" />
          <Skeleton inlineSize="90%" />
        </div>
      )}
    </Drawer>
  );
}
