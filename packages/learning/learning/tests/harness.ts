/**
 * The learning service over a real AgentLoop with a scripted model. Every conversation the product opens
 * runs the production loop, the production tool runtime, and the product's own tool plugins; the model
 * behind them answers from a script. The preset registry is a stand-in that mounts the product's tool
 * plugins directly, because the real one resolves its rows through a Loader.
 */
import { realpathSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Fiber } from '@deepseek-ai/cordis'
// Type-only: declares the `agentPresets` service key the stand-in provides.
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
import { DSH_HOME_ENV, resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage, LlmAdapter, LlmError, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmDiscoveredModel, LlmModelDiscoveryOperation, LlmModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionTitle from '@deepseek-ai/dsh-session-title'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { Config } from '../src/index.ts'
import LearningService from '../src/index.ts'
import { openLearningDatabase } from '../src/schema.ts'
import * as GoalTools from '../src/tools-goal.ts'
import * as TeachTools from '../src/tools-teach.ts'

/** The provider route the scripted model answers on. */
export const PROVIDER = 'learn'
/** The model the route lists by default. */
export const MODEL = 'learn-model'
/** Preset ids the product's conversations are created with. */
export const PRESET_FULL = 'nstep-full'
export const PRESET_GOAL = 'nstep-goal'
export const PRESET_LEARN = 'nstep-learn'

/** The three conversation worlds, as the tools a request offers tell them apart. */
type World = 'goal' | 'teach' | 'decide'

/** What the scripted model answers to one request: chunks, or an iterable of them. */
export type Reply = (request: GenerateOptions) => StreamChunk[] | AsyncIterable<StreamChunk>

function worldOf(request: GenerateOptions): World {
  const names = new Set((request.tools ?? []).map(tool => tool.name))
  if (names.has('submit_goal_proposal')) return 'goal'
  if (names.has('submit_next_step')) return 'decide'
  return 'teach'
}

/** A finished text answer. */
export function says(text: string): StreamChunk[] {
  return [{ type: 'block-end', index: 0, block: { type: 'text', text } }, { type: 'finish', reason: { kind: 'stop' } }]
}

/**
 * A submission as the model sends it on the wire: the tool schemas take plain objects, so a field that
 * does not apply is left out rather than sent as null.
 * @param value - a parsed submission, or any value with nulls to drop.
 * @returns the value without null properties, at every depth.
 */
export function wire<T>(value: T): T {
  return pruned(value) as T
}

function pruned(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(pruned)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== null).map(([key, item]) => [key, pruned(item)]),
  )
}

let callCount = 0

/** One tool call; the loop runs the tool and asks the model again. */
export function callsTool(name: string, args: unknown): StreamChunk[] {
  callCount += 1
  return [
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`call-${callCount}`), name, arguments: JSON.stringify(args) } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

/** A request that fails before any chunk, as a provider outage does. */
export function fails(error: Error): Reply {
  return () => {
    throw error
  }
}

/**
 * Hold a reply back until the test lets it go: the model is still answering.
 * @param reply - what the model answers once it may.
 * @returns the held reply and the function that lets it go.
 */
export function held(reply: Reply): { reply: Reply; release(): void } {
  const gate = Promise.withResolvers<undefined>()
  return {
    reply: async function* (request) {
      await gate.promise
      yield* reply(request)
    },
    release: () => { gate.resolve(undefined) },
  }
}

/** The learner's words, as the product submits them. */
export function learnerSays(text: string): ReturnType<typeof createUserMessage> {
  return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
}

/** The model behind every conversation; each request consumes the next scripted reply of its world. */
export class ScriptedModel extends LlmAdapter {
  /** Scripted replies per conversation world. */
  readonly replies: Record<World, Reply[]> = { goal: [], teach: [], decide: [] }
  /** Every request the conversations made, in order. */
  readonly requests: GenerateOptions[] = []
  /** Model ids the route lists; tests change it to edit the route. */
  catalog: readonly string[]
  /** While set, the route answers no question about its models until the promise resolves. */
  holdCatalog: Promise<void> | null = null

  constructor(catalog: readonly string[] = [MODEL]) {
    super()
    this.catalog = catalog
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    await this.holdCatalog
    return this.catalog.map(id => ({ provider, id, name: id, inputModalities: [] }))
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    options.signal?.throwIfAborted()
    this.requests.push(options)
    const world = worldOf(options)
    // Without a scripted reply the model answers with one line and ends its turn.
    const reply = this.replies[world].shift() ?? (() => says(world === 'decide' ? '我先不提交下一步。' : '好。'))
    yield* reply(options)
  }
}

/** How the gateway behind the route answers the next probe of its model listing. */
export type GatewayAnswer = 'lists' | 'down' | 'unsupported'

/**
 * The gateway behind the scripted route, as its model listing: what the service's connectivity probe asks. It
 * settles like pi-ai's discovery does — a listing, a refusal that names the endpoint, or a protocol it cannot
 * list — and honors the caller's signal, so a probe the service times out fails the way a real one would.
 */
export class ScriptedGateway {
  /** The provider each probe named, in order. */
  readonly asked: string[] = []
  /** How the next probe settles; tests change it to take the gateway down or bring it back. */
  answer: GatewayAnswer = 'lists'
  /** While set, a probe settles only once this promise resolves. */
  hold: Promise<void> | null = null
  /** Whether each probe's signal was aborted before it settled. */
  readonly aborted: boolean[] = []

  /**
   * Answer one probe as the registered discovery of the pi-ai adapter would.
   * @param request - the route the probe named.
   * @param signal - the probe's cancellation, which its timeout aborts.
   * @returns the route's models.
   */
  async discover(request: LlmModelDiscoveryOperation, signal?: AbortSignal): Promise<readonly LlmDiscoveredModel[]> {
    this.asked.push(request.provider ?? '')
    const outcome = await this.settle(signal)
    if (outcome === 'aborted') throw new LlmError('model discovery aborted by caller', 'ABORTED')
    if (this.answer === 'down') throw new LlmError('could not reach http://127.0.0.1:3425/v1/models', 'DISCOVERY_FAILED')
    if (this.answer === 'unsupported') {
      throw new LlmError('pi-ai protocol "azure" has no model listing this build can read', 'DISCOVERY_UNSUPPORTED')
    }
    return [{ id: MODEL, name: MODEL }]
  }

  /** Wait for the hold, or for the signal to abort first; the signal wins when both are ready. */
  private async settle(signal?: AbortSignal): Promise<'settled' | 'aborted'> {
    const hold = this.hold
    if (hold === null) return 'settled'
    const aborted = new Promise<'aborted'>((resolve) => {
      signal?.addEventListener('abort', () => { resolve('aborted') }, { once: true })
    })
    const outcome = await Promise.race([hold.then(() => 'settled' as const), aborted])
    if (outcome === 'aborted') this.aborted.push(true)
    return outcome
  }
}

/** A stand-in for the preset registry: it mounts the product's tool plugins of one conversation world. */
function presetStandIn() {
  const shell = defineTool({
    name: 'echo',
    description: 'Stand-in for the shell and file tools of a full exercise.',
    parameters: {},
    output: { schema: { type: 'string' }, render: (_args: unknown, text: string) => [{ type: 'text' as const, text }] },
    execute: () => Promise.resolve('echo'),
  })
  const mounts: Record<string, (agentCtx: Context) => PromiseLike<unknown>> = {
    [PRESET_GOAL]: agentCtx => agentCtx.plugin(GoalTools),
    [PRESET_LEARN]: agentCtx => agentCtx.plugin(TeachTools),
    [PRESET_FULL]: async (agentCtx) => {
      await agentCtx.plugin(TeachTools)
      agentCtx.effect(() => agentCtx.tools.register(shell), 'test: shell stand-in')
    },
    // The plain world contributes no tools; the learning service adds its one-sentence persona.
    'nstep-plain': async () => {},
  }
  /** Presets the next mount fails on, as a composition that cannot load does. */
  const broken = new Set<string>()
  return {
    broken,
    async mount(agentCtx: Context, id?: string): Promise<{ id: string }> {
      const mount = id === undefined ? undefined : mounts[id]
      if (id === undefined || mount === undefined) throw new Error(`no preset is registered under "${id}"`)
      if (broken.delete(id)) throw new Error(`the preset "${id}" failed to load`)
      await mount(agentCtx)
      return { id }
    },
  }
}

/** Options of one harness. */
export interface HarnessOptions {
  /** Service configuration beyond the paths the harness chooses. */
  readonly config?: Partial<Config>
  /** The service's clock; tests of review dates pass one they control. */
  readonly clock?: () => string
  /** Mount session persistence, which resuming a cold conversation reads. Default true. */
  readonly persistence?: boolean
  /** Model ids the route lists. */
  readonly catalog?: readonly string[]
  /** The route answers no question about its models until this promise resolves. */
  readonly holdCatalog?: Promise<void>
  /** Mount the session-title service, so learning conversations take their titles. Default false. */
  readonly titles?: boolean
  /** The default model selection the pages leave the product on. Defaults to the scripted route and its model. */
  readonly selection?: { provider?: string; model?: string }
  /** Reuse a directory an earlier harness wrote, as a restart does. */
  readonly root?: string
  /** Replies queued before the service mounts, for a decision its restart recovery asks for. */
  readonly script?: Partial<Record<World, Reply[]>>
  /** Leave the service's paths to its defaults under `DSH_HOME`, which must name the harness directory. */
  readonly bare?: boolean
  /**
   * The gateway behind the scripted route. Given, the route is declared as one the adapter ships no catalog
   * for and this gateway answers the service's connectivity probe; absent, the route is never probed.
   */
  readonly gateway?: ScriptedGateway
}

/** A mounted learning service with its model script, its context, and cleanup. */
export interface Harness {
  readonly ctx: Context
  readonly service: LearningService
  readonly model: ScriptedModel
  /** The gateway behind the route, when the harness mounted one. */
  readonly gateway: ScriptedGateway | null
  readonly plugin: Fiber
  readonly root: string
  /** Resolves when every agent is idle. */
  idle(): Promise<void>
  /** Resolves when every agent is idle and no decision is running, nor queued behind one. */
  settled(): Promise<void>
  /** Resolves when the condition holds; fails the test when it does not in time. */
  until(condition: () => boolean, timeoutMs?: number): Promise<void>
  /** The agent of one learning conversation. */
  agent(sessionId: SessionId): ReturnType<Context['agents']['get']>
  /** Presets the next mount fails on, as a composition that cannot load does. */
  readonly presets: { broken: Set<string> }
  /**
   * Dispose the context and erase the directory, once; a later call waits for the same cleanup.
   * @param keep - true keeps the directory for a restart.
   */
  close(keep?: boolean): Promise<void>
}

/**
 * A second connection to the learning database, with its foreign keys off: for a change to the records
 * that no product path makes, as a lost or damaged row after a restore.
 * @param h - the harness whose database is opened.
 * @returns the open connection; the test closes it.
 */
export async function rawRecords(h: Harness): Promise<DatabaseSync> {
  const db = await openLearningDatabase(join(h.root, 'learning.sqlite'))
  db.exec('PRAGMA foreign_keys = OFF')
  return db
}

function clocked(clock: () => string): typeof LearningService {
  return class ClockedLearning extends LearningService {
    protected override now(): string {
      return clock()
    }
  }
}

/** Mount the learning service over a real loop in a temporary directory. */
export async function startLearning(options: HarnessOptions = {}): Promise<Harness> {
  const root = options.root ?? await mkdtemp(join(tmpdir(), 'dsh-learning-test-'))
  // The default paths live under the Harness home; a test of them must first point that home at its own directory.
  if (options.bare === true && resolveDshHome() !== realpathSync(root)) {
    throw new Error(`point ${DSH_HOME_ENV} at the harness directory before mounting the service with default paths: ${resolveDshHome()}`)
  }
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  if (options.persistence !== false) await ctx.plugin(Jsonl, { root, compression: 'none' })
  const model = new ScriptedModel(options.catalog)
  model.holdCatalog = options.holdCatalog ?? null
  for (const world of ['goal', 'teach', 'decide'] as const) model.replies[world].push(...(options.script?.[world] ?? []))
  ctx.llm.registerAdapter([PROVIDER], model)
  await ctx.plugin(DefaultModel, { provider: PROVIDER, model: MODEL, ...options.selection })
  if (options.titles === true) await ctx.plugin(SessionTitle, { fallbackMaxWords: 5, fallbackMaxBytes: 40, maxTitleBytes: 80 })
  const gateway = options.gateway ?? null
  if (gateway !== null) {
    // The route the adapter declares without a catalog, as a pi-ai provider row declares a local gateway, and
    // the discovery the adapter's own row registers for every such route.
    ctx.llm.registerConfigurableProviders([{ provider: PROVIDER, displayName: 'Scripted gateway', settingsNs: 'llm-pi-ai-learn', settingsPath: [], declared: true }])
    ctx.llm.registerModelDiscovery('llm-pi-ai', (request, signal) => gateway.discover(request, signal))
  }
  const presets = presetStandIn()
  ctx.provide('agentPresets', presets as never)
  // The loop mounts before the service, as a profile loads it: the service decides a next step as it starts.
  await mountAgentLoopTestHarness(ctx)
  const plugin = await ctx.plugin(options.clock === undefined ? LearningService : clocked(options.clock), {
    ...(options.bare === true ? {} : { databasePath: join(root, 'learning.sqlite'), workspaceDirectory: join(root, 'workspace') }),
    ...options.config,
  })
  const until = async (condition: () => boolean, timeoutMs = 20_000): Promise<void> => {
    const deadline = Date.now() + timeoutMs
    while (!condition()) {
      if (Date.now() > deadline) throw new Error('the learning state did not reach the expected condition in time')
      await new Promise<void>((resolve) => { setImmediate(resolve) })
    }
  }
  return {
    ctx,
    service: ctx.learning,
    model,
    gateway,
    plugin,
    root,
    presets,
    until,
    idle: async () => {
      for (const agent of ctx.agents.list()) await agent.whenIdle()
    },
    settled: async () => {
      // A decision's bookkeeping runs on after its conversation is idle; its queue empties last.
      const idle = () => ctx.learning['draining'] === null
      await until(idle)
      for (const agent of ctx.agents.list()) await agent.whenIdle()
      await until(idle)
    },
    agent: sessionId => ctx.agents.get(sessionId),
    close: (() => {
      let closing: Promise<void> | null = null
      return (keep = false): Promise<void> => {
        closing ??= (async () => {
          await ctx.fiber.dispose()
          if (!keep) await rm(root, { recursive: true, force: true })
        })()
        return closing
      }
    })(),
  }
}
