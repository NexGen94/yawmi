import type { ComponentChildren } from 'preact';

export interface BadgeProps {
  /** neutral: an outcome code or a state (pale ground, ink text). late: behind its pace or past its date
   *  (a quiet grey ground and a hollow ring, never red: a habit behind its pace is a state, not a failure);
   *  the text always says what it is. */
  tone?: 'neutral' | 'late';
  children: ComponentChildren;
}

export function Badge({ tone = 'neutral', children }: BadgeProps) {
  return (
    <span class={tone === 'late' ? 'badge badge-late' : 'badge'}>
      {tone === 'late' && <span class="badge-ring" aria-hidden="true" />}
      {children}
    </span>
  );
}
