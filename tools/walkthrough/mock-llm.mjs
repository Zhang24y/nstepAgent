// Scripted local model for the nstepAgent walkthrough: an OpenAI-compatible chat-completions
// endpoint that answers by what the conversation asks for, so the learning product can be walked
// through end to end without a provider key. Not part of the product.
//
//   node mock-llm.mjs [port]        # default 8055; serves POST /v1/chat/completions
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'

const PORT = Number(process.argv[2] ?? 8055)

/** Text of one message's content, whatever shape the client sent. */
function textOf(message) {
  const { content } = message
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(part => (typeof part === 'string' ? part : part?.text ?? '')).join('')
  return ''
}

/** Names of the tool calls the conversation already made. */
function callsMade(messages) {
  const names = []
  for (const message of messages) {
    for (const call of message.tool_calls ?? []) names.push(call.function?.name)
  }
  return names
}

const GOAL_PROPOSAL = {
  kind: 'create',
  title: '训练一个能理解我个人工作习惯的 AI 助手',
  description: '从零做出一个能观察、总结并顺应我个人工作习惯的 AI 助手。',
  understanding: '你想亲手做一个 AI 助手，它慢慢学会你平时怎么安排工作，并按你的习惯来帮你。',
  baseline: '会写一点 Python，没做过 AI 应用。',
  expectations: '能独立做出第一版助手，并说得出它为什么会这样建议。',
  timeConstraint: '每周大约五个小时。',
}

const GOAL_REVISION = { ...GOAL_PROPOSAL, kind: 'revise', changeReason: '用户想把范围缩小到桌面助手。', title: GOAL_PROPOSAL.title + '（先做桌面版）' }

const nextSteps = [
  {
    actionType: 'learn', title: '弄懂 AI 助手的基本循环：感知、记忆、行动',
    description: '读一节材料，然后用自己的话把这三步讲一遍。', estimatedMinutes: 25,
    successCriteria: ['能用自己的话说出感知、记忆、行动各做什么', '能举一个你工作里的例子，对应到这三步'], relatedKnowledge: ['Agent 基本循环'],
    toolTier: 'none', rationale: '整个目标的地基：后面的一切都建立在这个循环上。',
  },
  {
    actionType: 'practice', title: '写一个记录每天工作时段的小脚本',
    description: '用 Python 记下你每段工作的时间，按天汇总。', estimatedMinutes: 40,
    successCriteria: ['脚本能记录一条工作时段并保存', '能按天汇总出总时长'], relatedKnowledge: ['Python 基础', '数据记录'],
    toolTier: 'code', rationale: '先拿到你自己习惯的原始数据，助手才有东西可以学。',
  },
  {
    actionType: 'read', title: '读一篇「从行为数据到习惯模型」的入门文章',
    description: '读完列出三种常见建模思路。', estimatedMinutes: 30,
    successCriteria: ['能列出三种建模思路', '能说出哪一种最适合你的数据'], relatedKnowledge: ['习惯建模'],
    toolTier: 'none', rationale: '有了数据，下一步是知道怎么从数据里看出习惯。',
  },
]

/**
 * The decision for one trigger.
 * @param trigger - the reason the product gives for deciding.
 * @param state - the learning state the request carries.
 * @param request - the whole request text, where the learner's own words appear.
 */
function decisionFor(trigger, state, request) {
  const done = (state?.actionHistory ?? []).filter(action => action.status === 'completed').length
  if (trigger === 'gap_flag') {
    return {
      decision: 'start_branch',
      rationale: '不补上循环，后面的脚本写不出来。',
      confidence: 0.8, sessionSummary: '', knowledgeUpdates: [{ concept: 'Python 基础', description: '', mastery: 'introduced' }],
      branchProposal: {
        knowledgeGap: 'Python 的循环', whyRequired: '记录工作时段的脚本要用循环遍历每一段记录',
        minimumScope: '会写最基本的 for 循环', successCriteria: ['能写出一个遍历列表的 for 循环'],
        exitCondition: '独立写出一个遍历列表的循环', returnPoint: '回到「写一个记录每天工作时段的小脚本」',
      },
      nextAction: { actionType: 'practice', title: '练习：用 for 循环遍历一周的工作记录', description: '写三遍，每一遍都不看例子。', estimatedMinutes: 20, successCriteria: ['能独立写出遍历列表的 for 循环'], relatedKnowledge: ['Python 的循环'], toolTier: 'code' },
    }
  }
  if (trigger === 'adjust') {
    // A learner who says the week is busy is offered a pause instead of another step.
    if (request.includes('原因：这周很忙')) {
      return { decision: 'pause', rationale: '用户说这一周很忙，建议先停一停，下周再接着学。', confidence: 0.7, sessionSummary: '', knowledgeUpdates: [], nextAction: null, branchProposal: null }
    }
    return {
      decision: 'read', rationale: '你说过这部分已经会了，那就换一种方式快速过一遍。', confidence: 0.6, sessionSummary: '', knowledgeUpdates: [],
      branchProposal: null,
      nextAction: { actionType: 'read', title: '换一步：速览 Agent 循环的一页总结', description: '读一页总结，确认没有盲点。', estimatedMinutes: 10, successCriteria: ['能指出总结里你原本不知道的一点'], relatedKnowledge: ['Agent 基本循环'], toolTier: 'none' },
    }
  }
  if (trigger === 'resume') {
    return {
      decision: 'review', rationale: '隔了几天，先把第一步复习一遍再往前走。', confidence: 0.7, sessionSummary: '', knowledgeUpdates: [],
      branchProposal: null,
      nextAction: { actionType: 'review', title: '复习：Agent 的基本循环', description: '不看资料，把三步讲一遍。', estimatedMinutes: 15, successCriteria: ['能不看资料讲出三步'], relatedKnowledge: ['Agent 基本循环'], toolTier: 'none' },
    }
  }
  if (trigger === 'action_completed' && done >= nextSteps.length) {
    return { decision: 'pause', rationale: '连续学了几步，建议先停一停，把学到的东西用起来。', confidence: 0.5, sessionSummary: '', knowledgeUpdates: [], nextAction: null, branchProposal: null }
  }
  const step = nextSteps[Math.min(done, nextSteps.length - 1)]
  const { rationale, ...nextAction } = step
  return {
    decision: step.actionType === 'practice' ? 'practice' : step.actionType === 'read' ? 'read' : 'start_learning',
    rationale, confidence: 0.8, sessionSummary: '', branchProposal: null,
    knowledgeUpdates: done === 0 ? [] : [{ concept: 'Agent 基本循环', description: '助手的基本工作方式', mastery: 'developing' }],
    nextAction,
  }
}

/** What the scripted model answers to one request. */
function respond(body) {
  const messages = body.messages ?? []
  const tools = new Set((body.tools ?? []).map(tool => tool.function?.name))
  const made = callsMade(messages)
  // The harness adds context as user-role reminders; only the learner's own turns are turns.
  const userMessages = messages.filter(message => message.role === 'user' && !textOf(message).startsWith('<system-reminder>'))
  const lastUser = textOf(userMessages.at(-1) ?? {})
  const everything = messages.map(textOf).join('\n')

  // The private next-step decision.
  if (tools.has('submit_next_step')) {
    const trigger = /触发原因：(\w+)/.exec(everything)?.[1] ?? 'goal_confirmed'
    const start = everything.indexOf('学习状态（JSON）：')
    const end = everything.indexOf('刚刚结束的对话的结尾')
    let state = null
    try { state = JSON.parse(everything.slice(start + '学习状态（JSON）：'.length, end === -1 ? undefined : end)) } catch { state = null }
    // Like a model that follows the tool description: a field that does not apply is left out, not nulled.
    const { nextAction, branchProposal, ...rest } = decisionFor(trigger, state, everything)
    return { tool: { name: 'submit_next_step', arguments: { ...rest, ...(nextAction === null ? {} : { nextAction }), ...(branchProposal === null ? {} : { branchProposal }) } } }
  }

  // The goal dialogue: one question, then the proposal.
  if (tools.has('submit_goal_proposal')) {
    if (made.includes('submit_goal_proposal')) return { text: '我把对这个目标的理解整理在右边了，请确认；哪里不对就告诉我。' }
    if (userMessages.length < 2) return { text: '好，这个目标很有意思。先问一个事：你现在写代码的基础大概什么样？平时主要用什么语言？' }
    return { tool: { name: 'submit_goal_proposal', arguments: everything.includes('修订目标') ? GOAL_REVISION : GOAL_PROPOSAL } }
  }

  // Tutoring.
  if (tools.has('submit_verification') && everything.includes('【验证】')) {
    if (made.includes('submit_verification')) return { text: '验证通过，这一步完成了。下一步会在今天页等你。' }
    const pending = [...everything.slice(everything.indexOf('【验证】')).matchAll(/第 (\d+) 条：([^\n]*)/g)].map(match => ({ index: Number(match[1]), criterion: match[2] }))
    if (lastUser === '我想把这一步标记为完成。') return { text: `好，先验证一下。不看资料，用自己的话说说：${pending.map(item => item.criterion).join('；')}？` }
    return {
      tool: {
        name: 'submit_verification',
        arguments: {
          userAnswer: lastUser,
          verdicts: pending.map(item => ({ index: item.index, concept: 'Agent 基本循环', passed: true, feedback: `说对了：${item.criterion}` })),
        },
      },
    }
  }
  if (tools.has('flag_gap') && lastUser.includes('循环我不懂') && !made.includes('flag_gap')) {
    return { tool: { name: 'flag_gap', arguments: { gap: 'Python 的循环', whyItBlocks: '记录工作时段的脚本要用循环遍历每一段记录', minimumNeeded: '会写最基本的 for 循环' } } }
  }
  if (tools.has('propose_goal_change') && lastUser.includes('把目标缩小') && !made.includes('propose_goal_change')) {
    return { tool: { name: 'propose_goal_change', arguments: { title: '训练一个能理解我个人工作习惯的 AI 助手（先做桌面版）', description: '先只处理桌面上的工作记录。', reason: '用户觉得范围太大', reuseAnalysis: '已经学过的 Agent 循环照样用得上' } } }
  }
  if (tools.has('record_evidence') && !tools.has('submit_verification')) {
    const evidence = made.filter(name => name === 'record_evidence').length
    // The standards are numbered in the tutoring prompt; the practice steps carry one, the others two.
    const standards = everything.split('完成标准：')[1]?.split('相关知识点的掌握情况：')[0] ?? ''
    let criteriaCount = Math.max(1, (standards.match(/^\d+\. /gm) ?? []).length)
    // A practice step leaves its second standard uncovered, so completing it goes through a verification.
    if (everything.includes('（练一练，')) criteriaCount = 1
    if (evidence < criteriaCount && (lastUser === '开始这一步。' || lastUser === '继续这一步。' || messages.at(-1)?.role === 'tool' || lastUser.includes('我的理解是'))) {
      return {
        tool: {
          name: 'record_evidence',
          arguments: { concept: 'Agent 基本循环', evidenceType: 'recall', content: `用户复述（第 ${evidence + 1} 条）：${lastUser.slice(0, 120) || '（模拟作答）'}`, outcome: 'pass', criteria: [evidence] },
        },
      }
    }
    // Once every standard has evidence, say so once; later turns are ordinary tutoring.
    if (evidence >= criteriaCount && !everything.includes('想收尾的话')) {
      return { text: `很好，${criteriaCount === 1 ? '这条' : '两条'}完成标准都有你的原话作证据了。想收尾的话，点右边的「完成这一步」。` }
    }
  }
  return { text: '好。我们接着来：先说说，你对这一步里最没把握的地方是哪里？' }
}

/** Stream one answer as OpenAI chat-completion chunks. */
function stream(res, answer) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  const chunk = (delta, finish = null) => `data: ${JSON.stringify({ id: 'chatcmpl-mock', object: 'chat.completion.chunk', created: 0, model: 'nstep-mock', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
  if (answer.tool !== undefined) {
    res.write(chunk({ role: 'assistant', content: '', tool_calls: [{ index: 0, id: `call_${Date.now()}`, type: 'function', function: { name: answer.tool.name, arguments: '' } }] }))
    res.write(chunk({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(answer.tool.arguments) } }] }))
    res.write(chunk({}, 'tool_calls'))
  } else {
    res.write(chunk({ role: 'assistant', content: '' }))
    for (const piece of answer.text.match(/.{1,12}/gu) ?? []) res.write(chunk({ content: piece }))
    res.write(chunk({}, 'stop'))
  }
  res.write(`data: ${JSON.stringify({ id: 'chatcmpl-mock', object: 'chat.completion.chunk', created: 0, model: 'nstep-mock', choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}\n\n`)
  res.end('data: [DONE]\n\n')
}

let dumpSeq = 0
const server = createServer((request, response) => {
  const chunks = []
  request.on('data', (chunk) => { chunks.push(chunk) })
  request.on('end', () => {
    const url = new URL(request.url, 'http://127.0.0.1')
    if (request.method === 'GET' && url.pathname === '/v1/models') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ object: 'list', data: [{ id: 'nstep-mock-model', object: 'model', owned_by: 'nstep' }, { id: 'nstep-mock-model-lite', object: 'model', owned_by: 'nstep' }] }))
      return
    }
    if (request.method !== 'POST' || !url.pathname.endsWith('/chat/completions')) {
      response.writeHead(404, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: `mock: no route for ${request.method} ${url.pathname}` } }))
      return
    }
    let body
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch (error) {
      response.writeHead(400, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: `mock: bad JSON:${error.message}` } }))
      return
    }
    const tools = (body.tools ?? []).map(tool => tool.function?.name)
    // Keep each request's shape for debugging: roles, sizes, and short excerpts, never full contents.
    try {
      const dir = `${process.env.NSTEP_MOCK_DUMP ?? '/tmp/nstep-mock'}`
      mkdirSync(dir, { recursive: true })
      // With NSTEP_MOCK_FULL set, keep the whole request too, for reading a prompt in full.
      if (process.env.NSTEP_MOCK_FULL) writeFileSync(`${dir}/full-${String(dumpSeq).padStart(3, '0')}.json`, JSON.stringify(body))
      const roles = {}
      const shapes = (body.messages ?? []).map((message, index) => {
        const key = `${message.role}:${Array.isArray(message.content) ? message.content.map(part => part.type).join('+') : typeof message.content}`
        roles[key] = (roles[key] ?? 0) + 1
        return { index, role: message.role, chars: JSON.stringify(message.content ?? '').length, head: message.role === 'tool' ? textOf(message).slice(0, 500) : textOf(message).slice(0, 60), name: message.tool_calls?.[0]?.function?.name, args: message.role === 'assistant' ? message.tool_calls?.[0]?.function?.arguments?.slice(0, 700) : undefined }
      })
      writeFileSync(`${dir}/req-${String(dumpSeq++).padStart(3, '0')}.json`, JSON.stringify({ model: body.model, stream: body.stream, roles, shapes, top: Object.keys(body) }, null, 1))
    } catch { /* debugging only */ }
    process.stdout.write(`mock: request tools=${JSON.stringify(tools)} messages=${(body.messages ?? []).length}\n`)
    stream(response, respond(body))
  })
})

server.listen(PORT, '127.0.0.1', () => {
  process.stdout.write(`mock model: http://127.0.0.1:${PORT}/v1\n`)
})
