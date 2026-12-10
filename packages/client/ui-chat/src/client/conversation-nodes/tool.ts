import type { Context } from '@deepseek-ai/cordis'
import type {
  ConversationMatch, ConversationNodeContext, ConversationNodeDefinition, PreparingToolCall, StartedToolCall,
  ToolCallBlock, ToolResultNode,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/surface'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import type { ChatNode, ToolChatData } from '../contract/chat-nodes.ts'
import { CHAT_SYNTHETIC_SEQ_OFFSETS, chatNode, contextLocation } from './common.ts'

declare module '../contract/chat-nodes.ts' {
  interface ChatNodeDataMap {
    /** Root Tool lifecycle. */
    'tool-call': ToolChatData
  }
}

/**
 * Fold State of one root Tool call. A delta that extends a preparing call's arguments mutates the
 * call's lazy argument view in place and returns the same object, as the
 * [Assembler update rule](../../../../../../.agents/notes/implemented/architecture/2026-08-09-client-conversation-node-assembly.md)
 * permits; every other update replaces the root.
 */
interface ToolState {
  /** Absent until a named delta or `tool/call` identifies the call. */
  root: ToolCallBlock | undefined
}

interface ProjectedRootCache {
  readonly interruptionSeq: number | undefined
  readonly interruptionTime: number | undefined
  readonly value: ToolCallBlock
}

const projectedRoots = new WeakMap<ToolCallBlock, ProjectedRootCache>()

function rootCall(match: ConversationMatch, previous?: ToolCallBlock): StartedToolCall {
  if (match.event.type !== 'tool/call') throw new Error('tool-call start requires tool/call')
  return {
    phase: 'start',
    callId: String(match.event.data.callId),
    name: match.event.data.name,
    argsRaw: match.event.data.arguments,
    args: previous === undefined
      ? PartialArguments.fromText(match.event.data.arguments)
      : previous.args.settle(match.event.data.arguments),
    turn: match.event.data.turn,
    step: match.event.data.step,
    time: match.event.time,
  }
}

/**
 * Retain argument fragments in the named call's lazy view. Root replacement
 * belongs to publication, after all pending fragments can be observed together.
 */
function applyDelta(state: ToolState, match: ConversationMatch): ToolState {
  const event = match.event
  if (event.type !== 'assistant/live-chunk') return state
  const chunk = event.data.chunk
  const root = state.root
  if (chunk.type === 'block-end' && chunk.block.type === 'tool-call') {
    if (root === undefined || 'kind' in root || root.phase !== 'preparing') return state
    return { ...state, root: { ...root, name: chunk.block.name, args: root.args.settle(chunk.block.arguments) } }
  }
  if (chunk.type !== 'tool-call-delta') return state
  if (root === undefined) {
    // An unnamed delta before the name is skipped; a view opened late sees a non-object prefix and reports nothing.
    if (!chunk.name) return state
    const args = new PartialArguments()
    args.append(chunk.argumentsDelta)
    return {
      ...state,
      root: {
        phase: 'preparing',
        callId: String(chunk.id), name: chunk.name,
        turn: event.data.turn, step: event.data.step, time: event.time,
        args,
      },
    }
  }
  if ('kind' in root || root.phase !== 'preparing' || root.args.isSealed) return state
  root.args.append(chunk.argumentsDelta)
  return state
}

function preparingBlock(root: PreparingToolCall, current: ToolCallBlock | undefined): PreparingToolCall {
  const changed = root.args.refresh()
  if (!changed && current !== undefined && !('kind' in current)
    && current.phase === 'preparing' && current.name === root.name && current.args === root.args) return current
  return changed ? { ...root } : root
}

function rootResult(match: ConversationMatch, previous?: StartedToolCall): ToolResultNode | undefined {
  if (match.event.type !== 'tool/result') return undefined
  const message = match.event.data.message
  return {
    kind: 'tool-result',
    seq: match.event.seq,
    time: match.event.time,
    callId: String(message.source.callId),
    name: previous?.name ?? '',
    args: previous?.args ?? PartialArguments.EMPTY,
    call: previous === undefined ? null : { name: previous.name, argsRaw: previous.argsRaw },
    callTime: previous?.time ?? null,
    content: message.content,
    isError: message.isError === true,
    ...match.event.data.error === undefined ? {} : { error: match.event.data.error },
    meta: match.event.data.meta,
  }
}

/**
 * The root a Node publishes. A result is published as recorded. A dispatched call whose Turn or
 * Step closed before it settled publishes the interrupted result in its place; the same call and
 * interruption yield the same object, so an unchanged Node keeps its identity.
 */
function projectRoot(
  block: ToolCallBlock,
  interruptedAt: { seq: number; time: number } | undefined,
): ToolCallBlock {
  if (!('kind' in block) && block.phase === 'preparing') return block
  const interruptionSeq = 'kind' in block ? undefined : interruptedAt?.seq
  const interruptionTime = 'kind' in block ? undefined : interruptedAt?.time
  const cached = projectedRoots.get(block)
  if (cached !== undefined
    && cached.interruptionSeq === interruptionSeq
    && cached.interruptionTime === interruptionTime) {
    return cached.value
  }
  const projected: ToolCallBlock = 'kind' in block || interruptedAt === undefined ? block : {
    kind: 'tool-result',
    seq: interruptedAt.seq + CHAT_SYNTHETIC_SEQ_OFFSETS.interruptedFollowup,
    time: interruptedAt.time,
    callId: block.callId,
    name: block.name,
    args: block.args,
    call: { name: block.name, argsRaw: block.argsRaw },
    callTime: block.time,
    content: [],
    isError: true,
    error: { name: 'Interrupted', code: 'interrupted' },
  }
  projectedRoots.set(block, { interruptionSeq, interruptionTime, value: projected })
  return projected
}

function interruption(context: ConversationNodeContext<ToolState>): { seq: number; time: number } | undefined {
  const location = context.start?.location
  if (location?.kind === 'step' && location.step.status === 'closed') return location.step.end
  if ((location?.kind === 'step' || location?.kind === 'turn') && location.turn.status === 'closed') {
    return location.turn.end
  }
  return undefined
}

function fallbackState(context: ConversationNodeContext<ToolState>): ToolState | undefined {
  const match = context.matches.find(candidate => candidate.event.type === 'tool/result')
  const root = match === undefined ? undefined : rootResult(match)
  return root === undefined ? undefined : { root }
}

/**
 * Build the Chat Node of one root Tool call.
 * @param context - the Node's context: matched events, current Node, and location.
 * @param keptInTurn - whether a tool's call card stays in the turn instead of folding with the process.
 * @returns the Node, or null while the call has nothing to show.
 */
function buildToolNode(
  context: ConversationNodeContext<ToolState>,
  keptInTurn: (toolName: string) => boolean,
): ChatNode<'tool-call'> | null {
  const current = context.current.get('chat') as ChatNode<'tool-call'> | null | undefined
  const state = context.state ?? fallbackState(context)
  if (state?.root === undefined) {
    return current == null ? null : current.visibility === 'hidden' ? current : { ...current, visibility: 'hidden' }
  }
  const interruptedAt = interruption(context)
  const root = !('kind' in state.root) && state.root.phase === 'preparing'
    ? preparingBlock(state.root, current?.data.root)
    : state.root
  const projected = projectRoot(root, interruptedAt)
  const anchor = context.start?.event.seq
    ?? ('kind' in state.root ? state.root.seq : context.matches[0]?.event.seq ?? 0)
  const preparing = !('kind' in projected) && projected.phase === 'preparing'
  const visibility = preparing && interruptedAt !== undefined ? 'hidden' : 'visible'
  const location = contextLocation(context)
  const data = current?.data.root === projected ? current.data : { root: projected } satisfies ToolChatData
  // A card a plugin kept in the turn stands outside the process disclosure, as a reply row does.
  const groupTree = keptInTurn(projected.name) ? 'turn' as const : undefined
  if (current?.data === data && current.anchorSeq === anchor && current.groupTree === groupTree
    && current.visibility === visibility && current.location === location) return current
  return chatNode(context, 'tool-call', anchor, data, { visibility, location, groupTree })
}

/** Root Tool preparation, dispatch, and result. */
export const toolDefinition: ConversationNodeDefinition<ToolState> = {
  kind: 'tool-call',
  target: 'chat',
  match: (event) => {
    if (event.type === 'assistant/live-chunk') {
      // Every delta of a call is a start candidate: the earliest opens the Context, later ones fold as updates.
      const chunk = event.data.chunk
      if (chunk.type === 'block-end' && chunk.block.type === 'tool-call') {
        return { id: String(chunk.block.id), role: 'start' }
      }
      return chunk.type === 'tool-call-delta' ? { id: String(chunk.id), role: 'start' } : null
    }
    if (event.type === 'tool/call') return { id: String(event.data.callId), role: 'start' }
    if (event.type === 'tool/result' && isAppendSurfaceEvent(event)) {
      return { id: String(event.data.message.source.callId), role: 'update' }
    }
    return null
  },
  start: (_context, match) => {
    const state: ToolState = { root: undefined }
    return match.event.type === 'tool/call' ? { ...state, root: rootCall(match) } : applyDelta(state, match)
  },
  update: (context, match) => {
    if (match.event.type === 'assistant/live-chunk') return applyDelta(context.state, match)
    if (match.event.type === 'tool/call') return { ...context.state, root: rootCall(match, context.state.root) }
    if (match.event.type === 'tool/result') {
      const root = context.state.root
      const running = root !== undefined && !('kind' in root) && root.phase === 'start' ? root : undefined
      const result = rootResult(match, running)
      return result === undefined ? context.state : { ...context.state, root: result }
    }
    // The event map is merge-extensible; an event outside the three lifecycle types changes no State.
    return context.state
  },
  publication: match => match.event.type === 'assistant/live-chunk' ? 'animation-frame' : 'immediate',
  buildViewNode: (context) => {
    return buildToolNode(context, () => false)
  },
}

/**
 * Register the root Tool lifecycle contribution.
 * @param ctx - owning UI Conversation context.
 * @param keptInTurn - whether a tool's call card stays in the turn instead of folding with the process.
 */
export function registerToolConversationNode(ctx: Context, keptInTurn: (toolName: string) => boolean = () => false): void {
  const match = toolDefinition.match.bind(toolDefinition)
  /** Build the Tool call's Node as this registration places it. */
  function buildViewNode(context: ConversationNodeContext<ToolState>): ChatNode<'tool-call'> | null {
    return buildToolNode(context, keptInTurn)
  }
  ctx.uiConversation.events.register({
    ...toolDefinition,
    buildViewNode,
    match: {
      'assistant/live-chunk': match,
      'tool/call': match,
      'tool/result': match,
    },
  })
}
