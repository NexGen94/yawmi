// @vitest-environment happy-dom
// V3-10A fix round 1, item 5: `useAskState` reads the store while it renders and subscribes in an effect that runs
// later (after paint). A change that lands between the two (a reply settling, a key typed) must still be drawn: the
// hook looks at the store again once it has subscribed.
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { resetConversation, setDraft, useAskState } from '../../src/ai/conversation';

function Probe() {
  const s = useAskState();
  return <p data-testid="draft">{s.draft === '' ? 'empty' : s.draft}</p>;
}

afterEach(() => {
  resetConversation();
  document.body.innerHTML = '';
});

describe('useAskState', () => {
  it('draws a change that lands after the first render and before the subscription', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    // rendered without act: the effects (the subscription) wait for the next frame
    render(<Probe />, root);
    expect(root.textContent).toBe('empty');
    // the store changes now, before any effect has run
    setDraft('بين الرسم والاشتراك');
    await vi.waitFor(() => expect(root.textContent).toBe('بين الرسم والاشتراك'), { timeout: 1000 });
    render(null, root);
  });

  it('control: a change after the subscription is drawn too', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    render(<Probe />, root);
    await new Promise((resolve) => setTimeout(resolve, 50));
    setDraft('بعد الاشتراك');
    await vi.waitFor(() => expect(root.textContent).toBe('بعد الاشتراك'), { timeout: 1000 });
    render(null, root);
  });
});
