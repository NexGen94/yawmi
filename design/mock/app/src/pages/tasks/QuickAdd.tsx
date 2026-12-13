/* The inline quick add, with a sentence in it (glass sample; the quick add of task apps, in «يومي»'s words).
   One field: «مراجعة الملخص الخميس 30 دقيقة عاجل». What the sentence says shows as chips under the field,
   each one removable (a removed chip goes back into the title as the words typed), and the title that
   will be added is spelled out, so nothing is guessed in silence:
   - a day understood from the text replaces the date chips (one source of the date at a time); remove
     it and the chips are back,
   - a time of day (4م · 10:30) is kept in the task's note, a duration becomes its estimate, a priority its flag.
   Enter adds. The date still starts from the page's scope (اليوم → today, القادمة → tomorrow, بلا موعد →
   none) and the goal from ?goal=. Offline the task is kept on the device («بانتظار الإرسال»). */
import { useId, useMemo, useState, type FormEvent } from 'react'
import { DUE_CHIPS, TASK_TITLE_MAX, taskActions, type TaskScope } from '@/data/tasks'
import { Button, Chip, Chips, Icon, TextField } from '@/ui'
import { timeLabelOf } from '@/ui/clock'
import { PRIORITY_WORD, setPriority } from './tk-extra'
import { parseQuick, type ParsedKind } from './tk-parse'
import { DEFAULT_CHIP, estimateLong, longDay, scopeWordOf } from './tk-format'

const EXAMPLE = 'مراجعة الملخص الخميس 30 دقيقة عاجل'

export function QuickAdd({ scope, goalRef, offline }: { scope: TaskScope; goalRef?: string; offline: boolean }) {
  const [text, setText] = useState('')
  const [chip, setChip] = useState(DEFAULT_CHIP[scope])
  const [ignored, setIgnored] = useState<ParsedKind[]>([])
  const [err, setErr] = useState<string | undefined>()
  const hintId = useId()
  const p = useMemo(() => parseQuick(text, ignored), [text, ignored])

  const chipDue = DUE_CHIPS.find((c) => c.id === chip)!.due
  const due = p.dateKnown ? p.due : chipDue
  const ignore = (k: ParsedKind) => setIgnored((l) => (l.includes(k) ? l : [...l, k]))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const title = p.title.trim()
    if (!title) { setErr('العنوان فارغ: كلمة أو كلمتان تكفيان.'); return }
    const id = taskActions.add(
      { title, due, estimateMin: p.estimateMin, goalRef, note: p.time ? `الساعة ${timeLabelOf(p.time)}` : undefined, pending: offline || undefined },
      { text: offline ? `حُفظت على هذا الجهاز: ${title}` : `أُضيفت مهمة إلى «${scopeWordOf(due)}»: ${title}` },
    )
    if (id && p.priority) setPriority(id, p.priority)
    setText('')
    setIgnored([])
  }

  // what was understood, as chips: the day, the duration, the priority
  const chips: { kind: ParsedKind; icon: 'cal' | 'clock' | 'flag'; label: string; words: string }[] = p.found.map((f) => {
    if (f.kind === 'due') return { kind: f.kind, icon: 'cal', label: p.due ? longDayWord(p.due) : 'بلا موعد', words: f.words }
    if (f.kind === 'time') return { kind: f.kind, icon: 'clock', label: timeLabelOf(p.time!), words: f.words }
    if (f.kind === 'est') return { kind: f.kind, icon: 'clock', label: estimateLong(p.estimateMin!), words: f.words }
    return { kind: f.kind, icon: 'flag', label: PRIORITY_WORD[p.priority!], words: f.words }
  })

  return (
    <form className="tk-quick" onSubmit={submit}>
      <div className="tk-quick-row">
        <TextField
          label="إضافة سريعة"
          placeholder="مهمة جديدة بجملة واحدة"
          value={text}
          maxLength={TASK_TITLE_MAX}
          autoComplete="off"
          enterKeyHint="done"
          error={err}
          {...(err ? {} : { 'aria-describedby': hintId })}
          onChange={(e) => { setText(e.target.value); if (err) setErr(undefined) }}
        />
        <Button variant="tonal" icon="plus" type="submit">إضافة</Button>
      </div>
      <p className="t-small tk-hint" id={hintId}>{`يُفهم الموعد والوقت والمدة والأولوية من النص، مثل «${EXAMPLE}».`}</p>
      <div className="tk-parsed" aria-live="polite">
        {chips.length > 0 && (
          <>
            <Chips label="ما فُهم من النص">
              {chips.map((c) => (
                <Chip key={c.kind} on onClick={() => ignore(c.kind)} label={`${c.label}، إزالة: تبقى الكلمات «${c.words}» في العنوان`}>
                  <Icon name={c.icon} size="s" />
                  <span className="tk-pchip-t">{c.label}</span>
                  <Icon name="x" size="xs" />
                </Chip>
              ))}
            </Chips>
            <p className="t-small tk-ptitle">{`ستُضاف باسم: «${p.title}»`}</p>
          </>
        )}
      </div>
      {!p.dateKnown && (
        <Chips label="موعد المهمة المضافة">
          {DUE_CHIPS.map((c) => <Chip key={c.id} on={chip === c.id} onClick={() => setChip(c.id)} label={`${c.label}، موعد المهمة المضافة`}>{c.label}</Chip>)}
        </Chips>
      )}
    </form>
  )
}

/** «اليوم»، «غداً»، «الخميس 19 نوفمبر» */
function longDayWord(due: string): string {
  const t = DUE_CHIPS.find((c) => c.id === 'today')!.due
  const tm = DUE_CHIPS.find((c) => c.id === 'tomorrow')!.due
  return due === t ? 'اليوم' : due === tm ? 'غداً' : longDay(due)
}
