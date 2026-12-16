// Scripted local model for the nstepAgent walkthrough: an OpenAI-compatible chat-completions
// endpoint that answers by what the conversation asks for, so the learning product can be walked
// through end to end without a provider key. Like the product's prompts ask a model to, the goal
// dialogue asks with a card of replies, and the tutoring ends each of its turns with a card: an
// explanation to read, or a question the learner answers on the page. Not part of the product.
//
//   node mock-llm.mjs [port]        # default 8055; serves POST /v1/chat/completions
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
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

// ── the cards the tutoring shows ──────────────────────────────────────────────
// Every explanation comes with replies to click; every question has its right answer first.

/** The first point of a step, as an explanation. */
const INTRO = {
  kind: 'explain', title: '一个助手的三步循环',
  body: '想象一个懂你习惯的助手。它每一轮只做三件事：\n\n- **感知**：先看到发生了什么，比如你上午一直在写文档。\n- **记忆**：把这件事记下来，和你过去几周的做法放在一起看。\n- **行动**：据此替你做一件小事，比如把下午的会议提醒提前十分钟。\n\n三步转一圈，助手就多懂你一点。',
  chips: ['继续', '给个例子', '来一道练习'],
}

/** The same point through one example. */
const EXAMPLE = {
  kind: 'explain', title: '一个例子',
  body: '你每天上午十点都会回邮件。助手**感知**到你打开了邮箱，**记忆**里记着你连续三周都这样，于是**行动**上是把当天的邮件先按联系人分好组。',
  chips: ['继续', '来一道练习'],
}

/** What a wrong answer gets: the point said another way, and the way back to the question. */
const AGAIN = {
  kind: 'explain', title: '换个说法',
  body: '这样想：**感知**是「我看到了」，**记忆**是「我想起来了」，**行动**是「我来做」。\n\n题目里助手只是「看到你在写文档」，还没有翻过去的记录，也没有动手。',
  chips: ['再试一次'],
}

/** The second point: the loop in the learner's own work. */
const SECOND = {
  kind: 'explain', title: '第二个要点：放到你自己的工作里',
  body: '放到你自己的工作上，比如「让助手看我每天的日程，记下我开会最多的时段，周五提醒我留出安静时间」：看日程是感知，记时段是记忆，提醒是行动。',
  chips: ['继续', '来一道练习', '写一段代码'],
}

/** A code card: the learner writes, runs, and hands in on the page. */
const CODE_TASK = {
  kind: 'code', title: '练一练：让程序说一句话',
  body: '写一行 Python 代码，用 `print` 打印出「第一步」。点「运行」看输出；对了就点「交给智能体」。',
  starter: 'print("第一步")\n', chips: ['不知道从哪开始'],
}

/** The card a step ends on once every standard has evidence; later turns end on it too. What the step taught, in one sentence, and no replies: the page itself says that the step is done and what comes next. */
const allEvidenced = (count) => ({
  kind: 'explain', title: '',
  body: `${count === 1 ? '这一条' : '这两条'}你都能凭自己的话讲出来了，这就是这一步学到的。`,
  chips: [],
})

/** One question per success standard, in order. */
const QUESTIONS = [
  {
    question: '助手看到你上午在写文档，于是把下午的会议提醒提前了。它「看到你在写文档」属于哪一步？',
    options: ['感知', '记忆', '行动'], explanation: '「看到发生了什么」就是感知。',
  },
  {
    question: '下面哪一个更像你工作里可以用上这个循环的例子？',
    options: ['让助手看我每天的日程，记下我开会最多的时段，周五提醒我留出安静时间', '让助手每天早上给我读一遍新闻', '让助手把我的桌面壁纸换成蓝色'],
    explanation: '三步都在：看日程是感知，记下时段是记忆，周五提醒是行动。',
  },
]

/** A choice card for one question; its first option is the right one. */
const choiceFor = (question) => ({
  kind: 'choice', title: '练一练', question: question.question, explanation: question.explanation,
  options: question.options.map((text, index) => ({ text, correct: index === 0 })), chips: ['没听懂，再讲一遍'],
})

const GOAL_PROPOSAL = {
  kind: 'create',
  title: '训练一个能理解我个人工作习惯的 AI 助手',
  description: '从零做出一个能观察、总结并顺应我个人工作习惯的 AI 助手。',
  understanding: '你想亲手做一个 AI 助手，它慢慢学会你平时怎么安排工作，并按你的习惯来帮你。',
  scope: ['观察并总结你的工作习惯', '按习惯给出建议'],
  limits: ['先不做手机端'],
  baseline: '会写一点 Python，没做过 AI 应用。',
  expectations: '能独立做出第一版助手，并说得出它为什么会这样建议。',
  timeConstraint: '每周大约五个小时。',
}

const GOAL_REVISION = { ...GOAL_PROPOSAL, kind: 'revise', changeReason: '用户想把范围缩小到桌面助手。', title: GOAL_PROPOSAL.title + '（先做桌面版）' }

const nextSteps = [
  {
    actionType: 'learn', title: '弄懂 AI 助手的基本循环',
    summary: '用自己的话讲清感知、记忆、行动各做什么',
    tasks: ['读一节材料', '把三步各讲一遍', '举一个你工作里的例子'],
    description: '读一节材料，然后用自己的话把这三步讲一遍。', estimatedMinutes: 25,
    successCriteria: ['能说出感知、记忆、行动各做什么', '能举一个你工作里的例子'],
    size: 'standard', difficulty: 'moderate',
    relatedKnowledge: ['Agent 基本循环'],
    toolTier: 'none', rationale: '整个目标的地基：后面的一切都建立在这个循环上。',
  },
  {
    actionType: 'practice', title: '写一个记录工作时段的小脚本',
    summary: '用 Python 记下每段工作的时间，按天汇总',
    tasks: ['记下一段工作时间并保存', '按天算出总时长'],
    description: '用 Python 记下你每段工作的时间，按天汇总。', estimatedMinutes: 40,
    successCriteria: ['脚本能记录一段工作时间并保存', '能按天算出总时长'],
    size: 'standard', difficulty: 'moderate',
    relatedKnowledge: ['Python 基础', '数据记录'],
    // The one step of the walkthrough whose conversation has the shell: a command of it can be asked about.
    toolTier: 'full', rationale: '先拿到你自己习惯的原始数据，助手才有东西可以学。',
  },
  {
    actionType: 'read', title: '读一篇从行为数据到习惯模型的入门文章',
    summary: '读完列出三种常见的建模思路',
    tasks: ['读完文章', '列出三种建模思路', '说出哪种适合你的数据'],
    description: '读完列出三种常见建模思路。', estimatedMinutes: 30,
    successCriteria: ['能列出三种建模思路', '能说出哪种最适合你的数据'],
    size: 'standard', difficulty: 'moderate',
    relatedKnowledge: ['习惯建模'],
    toolTier: 'none', rationale: '有了数据，下一步是知道怎么从数据里看出习惯。',
  },
]

/**
 * The other two sizes of a step the decision recommends at the standard size: the same end, a smaller
 * and a larger bite. Each keeps two standards, so the scripted tutoring walks through either the same way.
 * @param step - the recommended size, without its rationale.
 */
const otherSizes = (step) => [
  {
    ...step, summary: `先只做最小的一件事：${step.tasks[0]}`, tasks: [step.tasks[0]],
    description: `${step.description} 只做第一件事，带着做，做完就停。`, estimatedMinutes: 15,
    successCriteria: [step.successCriteria[0], `能说出${step.tasks[0]}之后停在哪里`], size: 'small', difficulty: 'gentle',
    rationale: '今天时间零碎，或想先找回手感的时候。',
  },
  {
    ...step, summary: `${step.summary}，再多走一步`,
    tasks: [...step.tasks, '把结果讲给别人听'],
    description: `${step.description} 做完再多走一步：把结果讲一遍。`, estimatedMinutes: 60,
    successCriteria: [...step.successCriteria.slice(0, 1), `能讲清${step.tasks.at(-1)}`], size: 'large', difficulty: 'stretch',
    rationale: '今天状态好、有一整块时间的时候。',
  },
]

/** One step as the decision submits it: the recommended size, and the same step at its two other sizes. */
const inThreeSizes = (step) => {
  const { rationale, ...nextAction } = step
  return { nextAction, alternativeActions: otherSizes(step) }
}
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
        exitCondition: '独立写出一个遍历列表的循环', returnPoint: '回到「写一个记录工作时段的小脚本」',
      },
      // A branch's first step comes in three sizes, and every size carries the branch's minimum word for word: the product
      // refuses a step inside a branch that carries none of its minimums.
      nextAction: { actionType: 'practice', title: '练习：用 for 循环遍历一周的工作记录', summary: '独立写出一个遍历列表的 for 循环', tasks: ['照例子写一遍', '不看例子写一遍'], description: '写三遍，每一遍都不看例子。', estimatedMinutes: 20, successCriteria: ['能写出一个遍历列表的 for 循环', '能说出循环每一轮在做什么'], size: 'standard', difficulty: 'moderate', relatedKnowledge: ['Python 的循环'], toolTier: 'code' },
      alternativeActions: [
        { actionType: 'practice', title: '练习：用 for 循环遍历一周的工作记录', summary: '先照着例子写一遍', tasks: ['照例子写一遍'], description: '只照例子写一遍，带着做。', estimatedMinutes: 10, successCriteria: ['能写出一个遍历列表的 for 循环（照着例子）', '能说出循环每一轮在做什么'], size: 'small', difficulty: 'gentle', relatedKnowledge: ['Python 的循环'], toolTier: 'code', rationale: '第一次写循环的时候。' },
        { actionType: 'practice', title: '练习：用 for 循环遍历一周的工作记录', summary: '不看例子写三遍', tasks: ['不看例子写一遍', '再写两遍', '改一改遍历的东西'], description: '不看例子写三遍，每遍遍历不一样的东西。', estimatedMinutes: 45, successCriteria: ['能写出一个遍历列表的 for 循环', '能把循环改成遍历另一种东西'], size: 'large', difficulty: 'stretch', relatedKnowledge: ['Python 的循环'], toolTier: 'code', rationale: '写过别的语言的循环的时候。' },
      ],
    }
  }
  if (trigger === 'adjust') {
    // A learner who says the week is busy is offered a pause instead of another step.
    if (request.includes('原因：这周很忙')) {
      return { decision: 'pause', rationale: '你这一周很忙，建议先停一停，下周再接着学。', confidence: 0.7, sessionSummary: '', knowledgeUpdates: [], nextAction: null, branchProposal: null }
    }
    return {
      decision: 'read', rationale: '你说过这部分已经会了，那就换一种方式快速过一遍。', confidence: 0.6, sessionSummary: '', knowledgeUpdates: [],
      branchProposal: null,
      ...inThreeSizes({
        actionType: 'read', title: '换一步：速览 Agent 循环的一页总结', summary: '读一页总结，确认没有盲点', tasks: ['读一页总结', '找出一点你原本不知道的'],
        description: '读一页总结，确认没有盲点。', estimatedMinutes: 25, successCriteria: ['能说出总结里的三步', '能指出总结里你原本不知道的一点'],
        size: 'standard', difficulty: 'gentle', relatedKnowledge: ['Agent 基本循环'], toolTier: 'none',
      }),
    }
  }
  if (trigger === 'resume') {
    return {
      decision: 'review', rationale: '隔了几天，先把第一步复习一遍再往前走。', confidence: 0.7, sessionSummary: '', knowledgeUpdates: [],
      branchProposal: null,
      ...inThreeSizes({
        actionType: 'review', title: '复习：Agent 的基本循环', summary: '不看资料，把三步讲一遍', tasks: ['合上资料', '把三步各讲一遍'],
        description: '不看资料，把三步讲一遍。', estimatedMinutes: 15, successCriteria: ['能不看资料讲出三步', '能各举一个例子'],
        size: 'standard', difficulty: 'gentle', relatedKnowledge: ['Agent 基本循环'], toolTier: 'none',
      }),
    }
  }
  if (trigger === 'action_completed' && done >= nextSteps.length) {
    return { decision: 'pause', rationale: '连续学了几步，建议先停一停，把学到的东西用起来。', confidence: 0.5, sessionSummary: '', knowledgeUpdates: [], nextAction: null, branchProposal: null }
  }
  const step = nextSteps[Math.min(done, nextSteps.length - 1)]
  return {
    decision: step.actionType === 'practice' ? 'practice' : step.actionType === 'read' ? 'read' : 'start_learning',
    rationale: step.rationale, confidence: 0.8, sessionSummary: '', branchProposal: null,
    knowledgeUpdates: done === 0 ? [] : [{ concept: 'Agent 基本循环', description: '助手的基本工作方式', mastery: 'developing' }],
    ...inThreeSizes(step),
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
  const lastTool = messages.findLast(message => message.role === 'assistant' && message.tool_calls?.length)?.tool_calls?.[0]?.function?.name

  // The private next-step decision.
  if (tools.has('submit_next_step')) {
    const trigger = /触发原因：(\w+)/.exec(everything)?.[1] ?? 'goal_confirmed'
    const start = everything.indexOf('学习状态（JSON）：')
    const end = everything.indexOf('刚刚结束的对话的结尾')
    let state = null
    try { state = JSON.parse(everything.slice(start + '学习状态（JSON）：'.length, end === -1 ? undefined : end)) } catch { state = null }
    // Like a model that follows the tool description: a field that does not apply is left out, not nulled.
    const { nextAction, alternativeActions, branchProposal, ...rest } = decisionFor(trigger, state, everything)
    return { tool: { name: 'submit_next_step', arguments: { ...rest, ...(nextAction === null ? {} : { nextAction }), ...(alternativeActions ?? []).length === 0 ? {} : { alternativeActions }, ...(branchProposal === null ? {} : { branchProposal }) } } }
  }

  // The goal dialogue: one question as a card of replies, then the proposal.
  if (tools.has('submit_goal_proposal')) {
    if (made.includes('submit_goal_proposal')) return { text: '我对这个目标的理解对不对？哪里不对就告诉我。' }
    if (userMessages.length < 2) {
      return { tool: { name: 'show_card', arguments: { kind: 'replies', title: '好，这个目标很有意思。你现在写代码的基础大概什么样？', chips: ['刚入门', '会一点 Python', '写过不少脚本'] } } }
    }
    return { tool: { name: 'submit_goal_proposal', arguments: everything.includes('修订目标') ? GOAL_REVISION : GOAL_PROPOSAL } }
  }

  // Tutoring.
  if (tools.has('submit_verification') && everything.includes('【验证】')) {
    if (made.includes('submit_verification')) return { text: '验证通过。这一步学到的，就是你刚才凭记忆答出来的。' }
    const pending = [...everything.slice(everything.indexOf('【验证】')).matchAll(/第 (\d+) 条：([^\n]*)/g)].map(match => ({ index: Number(match[1]), criterion: match[2] }))
    // The question comes as a card the learner fills in; the answer reaches the next request as their own turn.
    const instructed = messages.findIndex(message => textOf(message).includes('【验证】'))
    const asked = messages.slice(instructed + 1).some(message => message.tool_calls?.some(call => call.function?.name === 'show_card'))
    if (!asked) {
      return { tool: { name: 'show_card', arguments: { kind: 'fill', question: `先验证一下。不看资料，用自己的话说说：${pending.map(item => item.criterion).join('；')}？` } } }
    }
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
    return { tool: { name: 'propose_goal_change', arguments: { title: '训练一个能理解我个人工作习惯的 AI 助手（先做桌面版）', description: '先只处理桌面上的工作记录。', reason: '你觉得范围太大', reuseAnalysis: '已经学过的 Agent 循环照样用得上' } } }
  }
  // A shell command, as a step of the `full` tier may run: only when the learner names a file to read, and only in a
  // conversation that has the shell. Each such request runs one command; its answer is the next card, whatever it was.
  const asks = userMessages.filter(message => /读一下 \S+hello\.txt/u.test(textOf(message))).length
  const runs = messages.filter(message => message.role === 'assistant' && message.tool_calls?.some(call => call.function?.name === 'bash')).length
  const named = /读一下 (\S+hello\.txt)/u.exec(lastUser)?.[1] ?? null
  // The same file through the file tool, which a step of the `full` tier has beside the shell: asked in other words,
  // so that the two ways are told apart.
  const fileAsks = userMessages.filter(message => /文件工具看一下 \S+hello\.txt/u.test(textOf(message))).length
  const fileRuns = messages.filter(message => message.role === 'assistant' && message.tool_calls?.some(call => call.function?.name === 'read')).length
  const fileNamed = /文件工具看一下 (\S+hello\.txt)/u.exec(lastUser)?.[1] ?? null
  if (tools.has('read') && messages.at(-1)?.role === 'tool' && lastTool === 'read') {
    return { tool: { name: 'show_card', arguments: { kind: 'explain', title: '读文件的结果', body: `工具的回答：\n\n${textOf(messages.at(-1))}`, chips: ['继续'] } } }
  }
  if (tools.has('read') && fileNamed !== null && fileRuns < fileAsks) {
    return { tool: { name: 'read', arguments: { file_path: fileNamed } } }
  }
  if (tools.has('bash') && messages.at(-1)?.role === 'tool' && lastTool === 'bash') {
    return { tool: { name: 'show_card', arguments: { kind: 'explain', title: '读文件的结果', body: `命令的回答：\n\n${textOf(messages.at(-1))}`, chips: ['继续'] } } }
  }
  if (tools.has('bash') && named !== null && runs < asks) {
    return { tool: { name: 'bash', arguments: { command: `cat ${named}`, description: '读学习者点名的一个文件' } } }
  }
  if (tools.has('record_evidence') && !tools.has('submit_verification')) {
    // The standards are numbered in the tutoring prompt; the practice steps carry one, the others two.
    const standards = everything.split('完成标准：')[1]?.split('相关知识点的掌握情况：')[0] ?? ''
    let criteriaCount = Math.max(1, (standards.match(/^\d+\. /gm) ?? []).length)
    // A practice step leaves its second standard uncovered, so completing it goes through a verification.
    if (everything.includes('（练一练，')) criteriaCount = 1
    const evidence = made.filter(name => name === 'record_evidence').length
    const round = Math.min(evidence, QUESTIONS.length - 1)
    const question = QUESTIONS[round]
    const card = (arguments_) => ({ tool: { name: 'show_card', arguments: arguments_ } })
    // The verification settled while the question's answer was being judged: the step is over.
    if (lastTool === 'submit_verification') return card({ kind: 'explain', title: '', body: '验证通过。这一步学到的，就是你刚才凭记忆答出来的。' })
    // The answer the learner just gave was recorded: the tutoring goes on to its next point.
    if (messages.at(-1)?.role === 'tool' && lastTool === 'record_evidence') {
      if (evidence < criteriaCount) return card(SECOND)
      // Once every standard has evidence, say so; later turns end on the same card.
      return card(allEvidenced(criteriaCount))
    }
    // Code handed in from a code card is the learner's own product: it is evidence, as a right answer is.
    if (lastUser.includes('我在卡片里写了代码')) {
      const code = lastUser.split('```')[1]?.replace(/^python\n/, '') ?? lastUser
      return { tool: { name: 'record_evidence', arguments: { concept: 'Agent 基本循环', evidenceType: 'code', content: code, outcome: 'pass', criteria: [0] } } }
    }
    // A right answer is evidence; a wrong one gets the point said another way.
    if (lastUser === question.options[0]) {
      return { tool: { name: 'record_evidence', arguments: { concept: 'Agent 基本循环', evidenceType: 'recall', content: `用户答对（第 ${round + 1} 条）：${lastUser}`, outcome: 'pass', criteria: [round] } } }
    }
    if (question.options.slice(1).includes(lastUser)) return card(AGAIN)
    if (made.includes('show_card')) {
      if (lastUser === '给个例子' && !everything.includes('你每天上午十点都会回邮件')) return card(EXAMPLE)
      if (lastUser === '写一段代码') return card(CODE_TASK)
      // The two replies the page adds under an explanation: one layer deeper, or the mechanism itself. The first card
      // repeats one of them on purpose: the walkthrough checks the page shows it once.
      if (lastUser === '讲深一点') return card({ kind: 'explain', title: '往深一层', body: '这一层下面是：每一次循环，解释器先看条件，再跑一轮里面的内容，然后回到条件。', chips: ['继续', '讲核心机制'] })
      if (lastUser === '讲核心机制') return card({ kind: 'explain', title: '核心机制', body: '机制本身是三步：取一条记录、处理、放回结果；三条记录走完，循环结束。', chips: ['继续'] })
      if (['继续', '来一道练习', '再试一次', '没听懂，再讲一遍'].includes(lastUser)) return card(choiceFor(question))
      // A step whose standards were all evidenced ends on the card that says so.
      if (evidence >= criteriaCount) return card(allEvidenced(criteriaCount))
      return card({ kind: 'explain', title: '先接着这一步', body: '这一步还在进行。点下面的按钮告诉我你想怎么继续，或者直接说你卡在哪里。', chips: ['继续', '来一道练习'] })
    }
    return card(INTRO)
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

// Keep a request's shape for debugging: roles, sizes, and short excerpts, never full contents.
function dumpRequest(body) {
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
  // Written whole under its name at the end: the walkthrough reads these files as they appear.
  const dump = `${dir}/req-${String(dumpSeq++).padStart(3, '0')}.json`
  writeFileSync(`${dump}.part`, JSON.stringify({ model: body.model, stream: body.stream, roles, shapes, top: Object.keys(body) }, null, 1))
  renameSync(`${dump}.part`, dump)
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
    // Keep each request's shape for debugging.
    try { dumpRequest(body) } catch (error) { /* debugging only: a request the dump cannot write is still answered */ }
    process.stdout.write(`mock: request tools=${JSON.stringify(tools)} messages=${(body.messages ?? []).length}\n`)
    stream(response, respond(body))
  })
})

server.listen(PORT, '127.0.0.1', () => {
  process.stdout.write(`mock model: http://127.0.0.1:${PORT}/v1\n`)
})
