// @vitest-environment jsdom
/** The learning model: one state per browser that follows the backend's stream and carries every write. */
import type { LearningGoalProposal } from '@deepseek-ai/dsh-learning/types'
import { SessionId } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { LearningInjected } from '../src/client/face.ts'
import {
  DIALOGUE, EMPTY_EXPORT, FLAG, Feed, GOAL, PAST, PROPOSAL, STARTED, baseline, bench, ok, refused, settle, snapshot,
} from './bench.client.ts'
import type { LearningRemote } from './bench.client.ts'

afterEach(() => {
  vi.restoreAllMocks()
  // A code draft an earlier test left in the browser would open the next test's card.
  localStorage.clear()
})

/** Every write that returns nothing: the page's callback, the Remote method it calls, and its arguments. */
const WRITES: readonly (readonly [keyof LearningInjected, keyof LearningRemote, readonly unknown[]])[] = [
  ['declineGoal', 'declineGoal', ['再具体一点']], ['adjust', 'adjustAction', ['太难了']], ['returnToMainline', 'returnToMainline', []],
  ['acceptGap', 'acceptGap', [FLAG]], ['dismissGap', 'dismissGap', [FLAG]],
  ['pauseGoal', 'pauseGoal', []], ['resumeGoal', 'resumeGoal', []], ['completeGoal', 'completeGoal', []], ['retryDecision', 'retryDecision', []],
  ['restoreData', 'restoreData', [EMPTY_EXPORT]], ['clearData', 'clearData', []],
]

/** The goal's own snapshot, to read the followed state by. */
const WITH_GOAL = { connection: 'live', snapshot: { goal: { id: GOAL.id } } }

describe('following the learning state', () => {
  it('is connecting until the first snapshot, then follows every change', async () => {
    const b = bench()
    const heard = vi.fn()
    b.model.subscribe(heard)
    expect(b.model.getSnapshot()).toEqual({
      connection: 'connecting', snapshot: null, pending: 0, notice: null, dockable: true, overlayOpen: false,
      onConversation: false,
    })
    const [feed] = b.follow(baseline(snapshot()))
    await settle()
    expect(b.model.getSnapshot()).toMatchObject({ connection: 'live', snapshot: { state: 'onboarding', revision: 1 } })
    // Nothing is published until something changes.
    const before = b.model.getSnapshot()
    expect(b.model.getSnapshot()).toBe(before)
    feed.push({ type: 'changed', state: snapshot({ revision: 2, goal: GOAL, state: 'exploring_goal' }) })
    await settle()
    expect(b.model.getSnapshot().snapshot).toMatchObject({ revision: 2, goal: { title: GOAL.title } })
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('lets the cards of a conversation take input only while its step is on hand', async () => {
    const b = bench()
    const board = b.model.cards(STARTED.sessionId!)
    const [feed] = b.follow(baseline(snapshot({ currentAction: STARTED })))
    await settle()
    expect(board.getSnapshot().closed).toBe(false)
    // The step is over: its cards are read with it, whatever their position.
    feed.push({ type: 'changed', state: snapshot({ currentAction: null, recentActions: [{ ...STARTED, status: 'completed' }] }) })
    await settle()
    expect(board.getSnapshot().closed).toBe(true)
    // A step a branch set aside is back on hand: its cards take input again.
    feed.push({ type: 'changed', state: snapshot({ currentAction: { ...STARTED, status: 'awaiting_verification' } }) })
    await settle()
    expect(board.getSnapshot().closed).toBe(false)
    // While a verification of the step waits, a question the conversation shows is one the verification asks.
    expect(board.getSnapshot().verifying).toBe(false)
    feed.push({ type: 'changed', state: snapshot({ currentAction: { ...STARTED, status: 'awaiting_verification' }, verification: { actionId: STARTED.id, pendingCriteria: [1] } }) })
    await settle()
    expect(board.getSnapshot().verifying).toBe(true)
    feed.push({ type: 'changed', state: snapshot({ currentAction: STARTED }) })
    await settle()
    expect(board.getSnapshot().verifying).toBe(false)
  })

  it('shows no card reply in the conversations that carry a goal change while it waits for the learner', async () => {
    const b = bench()
    const revising: LearningGoalProposal = { ...PROPOSAL, id: 'change-2', kind: 'revise', changeReason: '只学读表' }
    // The change was proposed in the step's conversation, and no goal dialogue is open.
    const [feed] = b.follow(baseline(snapshot({ goal: GOAL, currentAction: STARTED, goalProposal: revising })))
    await settle()
    const step = b.model.cards(STARTED.sessionId!)
    expect(step.getSnapshot().deciding).toBe(true)
    expect(b.model.cards(DIALOGUE).getSnapshot().deciding).toBe(false)
    // A later frame that carries the same change keeps the step's conversation waiting, and waits nowhere else.
    feed.push({ type: 'changed', state: snapshot({ goal: GOAL, currentAction: STARTED, goalProposal: revising, revision: 2 }) })
    await settle()
    expect(step.getSnapshot().deciding).toBe(true)
    // The goal dialogue opens to talk the change through: its cards wait too.
    const talked = snapshot({ goal: GOAL, currentAction: STARTED, goalProposal: revising, goalDialogue: { sessionId: DIALOGUE, kind: 'revise' } })
    feed.push({ type: 'changed', state: talked })
    await settle()
    expect(b.model.cards(DIALOGUE).getSnapshot().deciding).toBe(true)
    // The step ends while the change still waits: its conversation takes replies again, the dialogue goes on waiting.
    feed.push({ type: 'changed', state: { ...talked, currentAction: null } })
    await settle()
    expect(step.getSnapshot().deciding).toBe(false)
    expect(b.model.cards(DIALOGUE).getSnapshot().deciding).toBe(true)
    // The learner settles the change: the dialogue takes replies again.
    feed.push({ type: 'changed', state: { ...talked, goalProposal: null } })
    await settle()
    expect(b.model.cards(DIALOGUE).getSnapshot().deciding).toBe(false)
  })

  it('goes offline while the carrier is lost and follows again once it is back', async () => {
    const b = bench()
    const [lost] = b.follow(baseline(snapshot()), baseline(snapshot({ goal: GOAL })))
    await settle()
    lost.end()
    await settle()
    // The stream opens a new generation by itself; the next baseline puts the pages back on the backend.
    expect(b.learning.follow).toHaveBeenCalledTimes(2)
    expect(b.model.getSnapshot()).toMatchObject(WITH_GOAL)
  })

  it('shows the state as unreachable when the stream fails for good, and follows again on retry', async () => {
    const b = bench()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    // An update with no opening snapshot before it is a protocol fault: the stream cannot go on.
    const [first] = b.follow(new Feed(), baseline(snapshot({ goal: GOAL })))
    first.push({ type: 'changed', state: snapshot({ goal: GOAL }) })
    await settle()
    expect(error).toHaveBeenCalledWith('[learning] Learning state could not be followed:', expect.anything())
    expect(b.model.getSnapshot()).toMatchObject({ connection: 'offline', snapshot: null })
    // Retrying asks for the state again; the next baseline puts the pages back on the backend.
    b.model.reconnect()
    expect(b.model.getSnapshot().connection).toBe('connecting')
    await settle()
    expect(b.learning.follow).toHaveBeenCalledTimes(2)
    expect(b.model.getSnapshot()).toMatchObject(WITH_GOAL)
    // With nothing to recover from, a retry changes nothing.
    const before = b.model.getSnapshot()
    b.model.reconnect()
    expect(b.model.getSnapshot()).toBe(before)
  })

  it('restarts the stream in place when the learner retries a lost carrier', async () => {
    const b = bench()
    const [lost, waiting] = b.follow(baseline(snapshot()), new Feed(), baseline(snapshot({ goal: GOAL })))
    await settle()
    lost.end()
    await settle()
    // The carrier is still gone: the new generation brought nothing, so the pages stay offline.
    expect(b.model.getSnapshot().connection).toBe('offline')
    b.face.reconnect()
    expect(b.model.getSnapshot().connection).toBe('connecting')
    expect(b.learning.follow).toHaveBeenCalledTimes(2)
    await settle()
    expect(waiting).toBeDefined()
    expect(b.model.getSnapshot()).toMatchObject(WITH_GOAL)
  })

  it('goes offline when the carrier fails before any frame arrives', async () => {
    const b = bench()
    const lost = Object.assign(new Error('carrier lost'), { code: 'gateway/carrier-lost' })
    const [first] = b.follow(new Feed(), baseline(snapshot()))
    first.fail(lost)
    await settle()
    expect(b.learning.follow).toHaveBeenCalledTimes(2)
    expect(b.model.getSnapshot().connection).toBe('live')
  })
})

describe('the writes the pages make', () => {
  it('open the goal dialogue’s conversation after the learner’s words', async () => {
    const b = bench()
    await b.model.say('我想学会用 Python 自动处理每天的记录。')
    expect(b.learning.sayToGoal).toHaveBeenCalledWith('我想学会用 Python 自动处理每天的记录。')
    expect(b.navigation.openSession).toHaveBeenCalledWith('session-goal')
    // Confirming the goal shows the Today page, where the first step is decided.
    await b.model.confirmGoal()
    expect(b.navigation.selectPanel).toHaveBeenCalledWith('today')
  })

  it('open the step’s conversation after starting it, or the one a verification waits in', async () => {
    const b = bench()
    await b.model.start()
    expect(b.navigation.openSession).toHaveBeenCalledWith('session-step')
    b.learning.requestComplete.mockResolvedValueOnce(ok({ kind: 'verify', pendingCriteria: [1], sessionId: SessionId('session-step') }))
    await expect(b.model.complete()).resolves.toEqual({ kind: 'verify', pendingCriteria: [1], sessionId: 'session-step' })
    expect(b.navigation.openSession).toHaveBeenLastCalledWith('session-step')
    // A request that fails opens nothing and reads as nothing.
    b.learning.requestComplete.mockResolvedValueOnce(refused('learning/no-goal', 'There is no goal to work on.'))
    await expect(b.model.complete()).resolves.toBeNull()
    expect(b.model.getSnapshot().notice).toEqual({ message: 'There is no goal to work on.' })
  })

  it('open the conversation of a step started at one of its other sizes', async () => {
    const b = bench()
    await b.face.chooseStep('small')
    expect(b.learning.chooseStep).toHaveBeenCalledExactlyOnceWith('small')
    expect(b.navigation.openSession).toHaveBeenCalledWith('session-step-chosen')
    // A size the backend does not hold opens nothing, and says why.
    b.learning.chooseStep.mockResolvedValueOnce(refused('learning/no-offer', 'The waiting next step does not come in that size.'))
    await b.face.chooseStep('large')
    expect(b.navigation.openSession).toHaveBeenCalledOnce()
    expect(b.model.getSnapshot().notice).toEqual({ message: 'The waiting next step does not come in that size.' })
  })

  it('send a card’s reply as the learner read it, without the marks the model wrote around it', async () => {
    const b = bench()
    const session = SessionId('session-cards')
    await b.model.replyCard(session, 'call-1', ' **继续**\n- 先讲讲 ')
    expect(b.navigation.send).toHaveBeenCalledExactlyOnceWith(session, '继续 - 先讲讲')
    expect(b.model.cards(session).getSnapshot().sent.get('call-1')).toBe('继续 - 先讲讲')
  })

  it.each(WRITES)('%s reports whether the backend took it', async (page, remote, args) => {
    const b = bench()
    const call = b.learning[remote] as Mock<(...args: unknown[]) => Promise<unknown>>
    const write = b.face[page] as (...args: unknown[]) => Promise<boolean>
    call.mockResolvedValueOnce(refused('learning/refused', 'The backend refused.'))
    await expect(write(...args)).resolves.toBe(false)
    expect(call).toHaveBeenLastCalledWith(...args)
    expect(b.model.getSnapshot()).toMatchObject({ notice: { message: 'The backend refused.' }, pending: 0 })
    call.mockResolvedValueOnce(ok(undefined))
    await expect(write(...args)).resolves.toBe(true)
    expect(b.model.getSnapshot()).toMatchObject({ notice: null, pending: 0 })
  })

  it('carry the decisions the pages make in a conversation', async () => {
    const b = bench()
    await b.face.complete()
    b.learning.requestComplete.mockResolvedValueOnce(ok({ kind: 'verify', pendingCriteria: [0], sessionId: SessionId('session-step') }))
    await b.face.complete()
    expect(b.learning.requestComplete).toHaveBeenCalledTimes(2)
    expect(b.navigation.openSession).toHaveBeenCalledExactlyOnceWith('session-step')
    await expect(b.face.acceptGap(FLAG)).resolves.toBe(true)
    expect(b.learning.acceptGap).toHaveBeenCalledExactlyOnceWith(FLAG)
    await expect(b.face.completeGoal()).resolves.toBe(true)
    await expect(b.face.retryDecision()).resolves.toBe(true)
    expect(b.learning.completeGoal).toHaveBeenCalledOnce()
    expect(b.learning.retryDecision).toHaveBeenCalledOnce()
  })

  it('move the learner nowhere when the backend refuses', async () => {
    const b = bench()
    b.learning.sayToGoal.mockResolvedValueOnce(refused('learning/blank-input', 'Say what you want to learn first.'))
    b.learning.confirmGoal.mockResolvedValueOnce(refused('learning/no-proposal', 'Nothing waits for the learner.'))
    b.learning.startAction.mockResolvedValueOnce(refused('learning/no-action', 'There is no action to start.'))
    b.learning.declineGoal.mockResolvedValueOnce(refused('learning/no-proposal', 'Nothing waits for the learner.'))
    await b.model.say('   ')
    await b.model.confirmGoal()
    await b.model.start()
    // A refused decline resolves false, the same as the other writes, so the page navigates nowhere on it.
    await expect(b.model.declineGoal('再想想')).resolves.toBe(false)
    expect(b.navigation.openSession).not.toHaveBeenCalled()
    expect(b.navigation.selectPanel).not.toHaveBeenCalled()
  })

  it('count the requests in flight and word a failure the backend did not send', async () => {
    const b = bench()
    const entered = Promise.withResolvers<undefined>()
    const held = Promise.withResolvers<undefined>()
    b.learning.pauseGoal.mockImplementationOnce(async () => { entered.resolve(undefined); await held.promise; return ok(undefined) })
    const pausing = b.model.pauseGoal()
    await entered.promise
    expect(b.model.getSnapshot().pending).toBe(1)
    b.learning.resumeGoal.mockRejectedValueOnce(new Error('网关连不上'))
    await expect(b.model.resumeGoal()).resolves.toBe(false)
    expect(b.model.getSnapshot()).toMatchObject({ pending: 1, notice: { message: '网关连不上' } })
    b.learning.resumeGoal.mockRejectedValueOnce('断开了')
    await expect(b.model.resumeGoal()).resolves.toBe(false)
    expect(b.model.getSnapshot().notice).toEqual({ message: '断开了' })
    b.model.dismissNotice()
    expect(b.model.getSnapshot().notice).toBeNull()
    held.resolve(undefined)
    await pausing
    expect(b.model.getSnapshot().pending).toBe(0)
  })

  it('take every record out, and put a backup’s records back', async () => {
    const b = bench()
    const data = await b.model.exportData()
    expect(data).toMatchObject({ format: 'nstep-learning-backup', version: 1 })
    if (data === null) throw new Error('the export was not read')
    await expect(b.model.restoreData(data)).resolves.toBe(true)
    expect(b.learning.restoreData).toHaveBeenCalledWith(data)
    // A read that fails reads as nothing.
    b.learning.exportData.mockRejectedValueOnce(new Error('读不出来'))
    await expect(b.model.exportData()).resolves.toBeNull()
    expect(b.model.getSnapshot().notice).toEqual({ message: '读不出来' })
  })

  it('read the goals finished before the current one, and as none when the backend does not answer them', async () => {
    const b = bench()
    b.learning.pastGoals.mockResolvedValueOnce(ok([PAST]))
    await expect(b.face.pastGoals()).resolves.toEqual([PAST])
    expect(b.learning.pastGoals).toHaveBeenCalledOnce()
    // A refusal, a read that fails, and a Host without the method read as none, and raise no notice.
    b.learning.pastGoals.mockResolvedValueOnce(refused('learning/unavailable', 'The goals cannot be read.'))
    await expect(b.face.pastGoals()).resolves.toEqual([])
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    b.learning.pastGoals.mockRejectedValueOnce(new Error('网关连不上'))
    await expect(b.face.pastGoals()).resolves.toEqual([])
    expect(error).toHaveBeenCalledOnce()
    expect(error.mock.calls[0]?.[0]).toContain('could not be read')
    error.mockRestore()
    Reflect.deleteProperty(b.learning, 'pastGoals')
    await expect(b.face.pastGoals()).resolves.toEqual([])
    expect(b.model.getSnapshot().notice).toBeNull()
    expect(b.model.getSnapshot().pending).toBe(0)
  })

  it('forget every code draft the browser kept once the records are replaced or cleared, and none when the backend refuses', async () => {
    const b = bench()
    const draft = `nstep.learning.code-draft.v1.${String(STARTED.sessionId)}.call-1`
    b.model.cards(STARTED.sessionId!).keep('call-1', 'print(1)')
    b.model.cards(DIALOGUE).keep('call-1', 'print(2)')
    expect(localStorage.getItem(draft)).toBe('print(1)')
    b.learning.restoreData.mockResolvedValueOnce(refused('learning/bad-backup', 'Not a backup.'))
    await expect(b.model.restoreData(EMPTY_EXPORT)).resolves.toBe(false)
    expect(localStorage.getItem(draft)).toBe('print(1)')
    await expect(b.model.clearData()).resolves.toBe(true)
    expect(localStorage.length).toBe(0)
  })
})

describe('moving the learner', () => {
  it('shows the learning pages and one conversation', () => {
    const b = bench()
    b.model.showToday()
    b.model.showGoal()
    b.model.open(SessionId('session-42'))
    expect(b.navigation.selectPanel.mock.calls).toEqual([['today'], ['goal']])
    expect(b.navigation.openSession).toHaveBeenCalledWith('session-42')
    // Settings open where the settings shell says, once it has said so.
    b.model.settings('models')
    const open = vi.fn()
    b.model.reportOpenSettings(open)
    b.model.settings('models')
    expect(open).toHaveBeenCalledExactlyOnceWith('models')
  })

  it('report how the frame shows the status column', () => {
    const b = bench()
    b.model.reportDockable(false)
    expect(b.model.getSnapshot().dockable).toBe(false)
    b.model.setOverlay(true)
    expect(b.model.getSnapshot().overlayOpen).toBe(true)
    b.model.presentColumn({ shown: true, track: false, fullscreen: true })
    b.model.presentColumn({ shown: false, track: false, fullscreen: false })
    expect(b.navigation.showColumn).toHaveBeenCalledWith(false, true)
    expect(b.navigation.hideColumn).toHaveBeenCalled()
    // A report of what is already so changes nothing.
    const before = b.model.getSnapshot()
    b.model.reportDockable(false)
    b.model.setOverlay(true)
    expect(b.model.getSnapshot()).toBe(before)
  })
})

describe('the model in use', () => {
  it('reads the live catalog, and hears whenever it may have changed', async () => {
    const b = bench()
    const catalog = { default: { provider: 'learn', model: 'learn-model' }, groups: [] }
    b.modelCatalog.mockResolvedValueOnce(ok(catalog))
    await expect(b.face.modelCatalog()).resolves.toEqual(catalog)
    b.modelCatalog.mockResolvedValueOnce(refused('session/catalog', '目录读不到'))
    await expect(b.model.modelCatalog()).resolves.toBeNull()
    const heard = vi.fn()
    const stop = b.model.watchCatalog(heard)
    const events = ['llm/adapters-updated', 'llm/models-updated', 'settings/document-updated', 'credentials/record-updated', 'credentials/reference-updated']
    for (const event of events) b.remote.emit(event, [])
    expect(heard).toHaveBeenCalledTimes(events.length)
    stop()
    b.remote.emit('llm/models-updated', [])
    expect(heard).toHaveBeenCalledTimes(events.length)
  })

  it('saves the chosen model for every later conversation', async () => {
    const b = bench()
    await expect(b.face.chooseModel('learn', 'learn-model-2')).resolves.toBe(true)
    expect(b.learning.selectModel).toHaveBeenCalledWith({ provider: 'learn', model: 'learn-model-2' })
    b.learning.selectModel.mockResolvedValueOnce(refused('learning/unknown-model', '"learn-model-2" is not a model that "learn" offers.'))
    await expect(b.model.chooseModel('learn', 'learn-model-2')).resolves.toBe(false)
  })
})
