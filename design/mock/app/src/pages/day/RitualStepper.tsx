/* The three-step strip both rituals of «اليوم» share: a button per step with its number, a check once
   passed, a dash when the person passed over it (it stays reachable, in words: «متجاوَزة»). */
import { Icon } from '@/ui'

export function RitualStepper({ steps, stage, skipped, onGo, label }: {
  steps: { short: string }[]
  stage: number
  skipped: boolean[]
  onGo: (k: 0 | 1 | 2) => void
  label: string
}) {
  return (
    <nav className="rit-steps" aria-label={label}>
      <ol>
        {steps.map((s, k) => {
          const state = skipped[k] && k !== stage ? 'skipped' : k < stage ? 'done' : k === stage ? 'now' : 'todo'
          return (
            <li key={s.short}>
              <button type="button" className="rit-step" data-state={state} aria-current={k === stage ? 'step' : undefined} onClick={() => onGo(k as 0 | 1 | 2)}>
                <span className="rit-dot" aria-hidden="true">{state === 'done' ? <Icon name="check" size="xs" /> : state === 'skipped' ? <Icon name="dash" size="xs" /> : <b className="n">{k + 1}</b>}</span>
                <span className="rit-sl">
                  <span className="sr">{`الخطوة ${k + 1} من ${steps.length}: `}</span>{s.short}
                  {state === 'skipped' && <small> · متجاوَزة</small>}
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
