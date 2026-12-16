/** Running Turn clock isolated from the transcript's render cycle. */
import { memo, useEffect, useRef, useState } from 'react'
import { TextShimmer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import { DEFAULT_CHAT_WORDING, type ChatWording } from '../../chat-settings.ts'
import { formatRunDuration, LIVE_RUN_CLOCK_INTERVAL_MS, SLOW_TURN_MS } from './message-chrome.ts'
import { RunningWhaleTail } from './RunningWhaleTail.tsx'
import a11yCss from './accessibility.module.css'
import css from './ChatView.module.css'

/** Live-label dictionary keys; the learner wording has a third one for a slow Turn. */
type RunningLabelKey = 'chat.deepDiving' | 'chat.deepDivingFor' | 'chat.thinking' | 'chat.thinkingFor' | 'chat.thinkingSlow'

/**
 * Select the live label's key for one copy set.
 * @param wording - upstream or learner-facing copy set.
 * @param elapsed - milliseconds since the Turn opened; undefined until a Turn starts.
 * @returns the key of the label to show.
 */
function runningLabelKey(wording: ChatWording, elapsed: number | undefined): RunningLabelKey {
  if (elapsed === undefined) return wording === 'learner' ? 'chat.thinking' : 'chat.deepDiving'
  if (wording !== 'learner') return 'chat.deepDivingFor'
  return elapsed >= SLOW_TURN_MS ? 'chat.thinkingSlow' : 'chat.thinkingFor'
}

interface RunningStatusProps {
  readonly startTime: number | undefined
  /** Freeze the shown duration while the Client cannot observe the Session. */
  readonly paused: boolean
  /** Keep the slot without showing or announcing the status: the Session stopped before its Turn closed. */
  readonly holding?: boolean
  /** An approval of the Turn waits for the learner: the line says so, and the time it waits is not counted. */
  readonly waiting?: boolean
  /** Copy set of the label: the upstream wording, or the learner-facing one. */
  readonly wording?: ChatWording
  readonly t: ChatViewSlotProps['t']
}

/**
 * Show live elapsed time after the current Turn's content without announcing ticks. While an approval waits for the
 * learner the line says that in place of the time.
 * @param props - Current Turn start time, pause state, whether an approval is waited for, copy set, and localized copy.
 * @returns the blue running indicator; mount while the Session is running, or holding its slot hidden until the
 * Turn's actions row replaces it.
 */
export const RunningStatus = memo(function RunningStatus({
  startTime, paused, holding = false, waiting = false, wording = DEFAULT_CHAT_WORDING, t,
}: RunningStatusProps) {
  const [now, setNow] = useState(Date.now)
  // Time an approval waited for the learner is not time the Turn took. It is counted for one Turn.
  const waited = useRef(0)
  useEffect(() => { waited.current = 0 }, [startTime])
  useEffect(() => {
    if (!waiting || startTime === undefined) return
    const since = Date.now()
    return () => { waited.current += Date.now() - since }
  }, [waiting, startTime])
  useEffect(() => {
    if (startTime === undefined || paused || holding || waiting) return
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, LIVE_RUN_CLOCK_INTERVAL_MS)
    return () => { clearInterval(timer) }
  }, [startTime, paused, holding, waiting])
  const elapsed = startTime === undefined ? undefined : now - startTime - waited.current
  const key = runningLabelKey(wording, elapsed)
  const label = waiting ? t('chat.waitingApproval') : elapsed === undefined ? t(key) : t(key, {
    duration: formatRunDuration(Math.max(1000, elapsed), t).map(part => part.text).join(''),
  })
  const said = waiting ? t('chat.waitingApproval') : t(wording === 'learner' ? 'chat.thinking' : 'chat.deepDiving')
  return (
    <div className={css.running} data-chat-running data-holding={holding ? '' : undefined} data-waiting={waiting ? '' : undefined} aria-hidden={holding || undefined}>
      {holding ? null : (
        <span className={a11yCss.visuallyHidden} role="status" aria-live="polite" aria-atomic="true">
          {said}
        </span>
      )}
      <span className={css.runningDivider} aria-hidden="true" />
      <span className={css.runningContent}>
        <RunningWhaleTail />
        <TextShimmer active={!holding && !waiting} className={css.runningText}>{label}</TextShimmer>
      </span>
    </div>
  )
})
