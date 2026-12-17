import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import {
  DECISION_NUDGE, DECISION_PROMPT, GOAL_CHANGE_DECLINED_NOTE, GOAL_CHANGE_PROPOSED_NOTE, GOAL_PROMPT, GOAL_SUBMITTED_NOTE,
  STANDARDS_MET_NOTE,
  STEP_ASIDE_NOTE, STEP_ENDED_NOTE, STEP_RETURNED_NOTE,
  VERIFICATION_PASSED_NOTE, cardVerdictNote, renderDecisionInput, stepWordOf, teachContext,
  teachPrompt, verificationInstruction,
} from '../src/prompts.ts'
import type { DecisionContext, LearningAction, LearningKnowledgeItem } from '../src/types.ts'

const action = (patch: Partial<LearningAction> = {}): LearningAction => ({
  id: 'action-1' as LearningAction['id'], goalId: 'goal-1' as LearningAction['goalId'], branchId: null, sequence: 1,
  actionType: 'learn', title: '弄懂基本循环', summary: '', tasks: [], description: '读一节，然后复述', rationale: '', successCriteria: ['能说出三步'],
  size: null, difficulty: null, alternatives: [],
  relatedKnowledge: ['基本循环'], toolTier: 'none', status: 'in_progress', sessionId: null,
  createdAt: '2026-12-04T00:00:00.000Z', startedAt: null, completedAt: null, ...patch,
}) as LearningAction

const knowledge = (mastery: LearningKnowledgeItem['mastery']): LearningKnowledgeItem => ({
  id: 'knowledge-1' as LearningKnowledgeItem['id'], goalId: 'goal-1' as LearningKnowledgeItem['goalId'], concept: '基本循环',
  description: '', mastery, confidence: null, lastAssessedAt: null, updatedAt: '',
}) as LearningKnowledgeItem

const context = (patch: Partial<DecisionContext> = {}): DecisionContext => ({
  trigger: 'action_completed',
  triggerDetail: '',
  goal: { title: '学会编程', description: '从零开始', understanding: '能写小程序', status: 'active' },
  profile: { baseline: '没学过', expectations: '', timeConstraint: '' },
  preferences: null,
  knowledge: [],
  recentEvidence: [],
  actionHistory: [],
  branchStack: [],
  openGapFlags: [],
  dialogueTail: '',
  ...patch,
})

describe('what the prompts say to the model', () => {
  it('names a mastery state and an action kind in words the model reads, not in stored enumerations', () => {
    const text = teachContext({
      goalTitle: '学会编程', goalDescription: '从零开始', baseline: '没学过', preferences: null,
      action: action({ actionType: 'practice', estimatedMinutes: 20 }),
      knowledge: [knowledge('needs_review')],
      branch: null,
    })
    expect(text).toContain('这一步：弄懂基本循环（练一练，预计 20 分钟）')
    expect(text).toContain('基本循环：该复习了')
    expect(text).not.toMatch(/needs_review|practice/)
  })

  it('says how long a step takes only when the decision that made it could say', () => {
    const text = teachContext({
      goalTitle: '学会编程', goalDescription: '', baseline: '', preferences: null, action: action({ estimatedMinutes: null }), knowledge: [], branch: null,
    })
    expect(text).toContain('这一步：弄懂基本循环（学一学）')
    expect(text).not.toContain('预计')
  })

  it('tells the tutor how big a bite the step takes, what it has the learner do, and when it is meant to stretch', () => {
    const sized = teachContext({
      goalTitle: '学会编程', goalDescription: '', baseline: '', preferences: null, knowledge: [], branch: null,
      action: action({
        size: 'small', difficulty: 'stretch', tasks: ['说出三步', '在自己的工作里找出三步'],
        summary: '先弄懂助手的三步循环', alternatives: [],
      }),
    })
    expect(sized).toContain('步子：小步——只推进一个最小的点，带着做，做完就停。')
    expect(sized).toContain('难度：有挑战。题目照出，不替用户降低难度；卡住了给提示，不直接给答案。')
    expect(sized).toContain('要让用户做的事：\n- 说出三步\n- 在自己的工作里找出三步')
    // The summary is shown to the learner by the page; what the tutor reads is the description.
    expect(sized).not.toContain('先弄懂助手的三步循环')
    // A step decided before steps came in sizes says nothing about its size.
    const plain = teachContext({
      goalTitle: '学会编程', goalDescription: '', baseline: '', preferences: null, knowledge: [], branch: null,
      action: action({ size: 'large', difficulty: 'moderate', tasks: [], alternatives: [] }),
    })
    expect(plain).toContain('步子：整段——一次推进一个阶段，让用户自己做的部分多，卡住了才给提示。')
    expect(plain).not.toContain('难度：')
    expect(plain).not.toContain('要让用户做的事')
    expect(teachPrompt(action(), '学习上下文')).toContain('按「学习上下文」里写的步子带：小步就带着做')
  })

  it('tells the tutor of the full tier that a command leaving the working directory, the network, or what can be told of it waits for the learner', () => {
    const full = teachPrompt(action({ toolTier: 'full', alternatives: [] }), '学习上下文')
    // A real model had read a file outside the directory with a snippet of the shell: what it hands run_snippet asks too.
    expect(full).toContain('读或写当前工作目录以外的地方、联网的命令、看不出来要做什么的命令，以及 run_snippet 里的 Python、JavaScript 代码，页面会先请用户批准，用户点了允许才执行')
    // A refusal is the learner's word on that command, not a puzzle to get around.
    expect(full).toContain('用户没有批准的，不要换一种写法再试，照常带学')
    // Practice lives in the working directory: a real model had looked for it in the parent and in the home directory.
    expect(full).toContain('练习用的文件都在当前工作目录里；工作目录以外是用户电脑上真实的地方，不要自己去找、去翻')
    expect(teachPrompt(action({ toolTier: 'code', alternatives: [] }), '学习上下文')).not.toContain('页面会先请用户批准')
  })

  it('tells the tutor what a request to be told more deeply, or told the mechanism itself, asks for', () => {
    const text = teachPrompt(action(), '学习上下文')
    // The page adds the two replies under every explanation; the tutor knows them without writing them itself.
    expect(text).toContain('讲解卡下面页面自己带着「讲深一点」「讲核心机制」两个快捷回应，chips 里不要再写这两句')
    expect(text).toContain('「讲深一点」讲这一层下面是什么：内部怎么运作、为什么这样设计、什么情况下不成立')
    expect(text).toContain('「讲核心机制」讲机制本身：完整的流程、关键的数据怎么存、怎么变，各部分怎么衔接')
    // Going deeper is the learner asking for it: it may leave what the step set out to do.
    expect(text).toContain('可以超出这一步「要做的事」的范围')
    expect(text).toContain('不要换个比喻把同一层再讲一遍')
  })

  it('asks the decision for one next step in three sizes, written to be read at a glance', () => {
    expect(DECISION_PROMPT).toContain('把它写成三种步子')
    // A turn that ends without the tool called is told to call it; the words the model reads are pinned.
    expect(DECISION_NUDGE).toBe('上一轮结束时你没有调用 submit_next_step，这一步还没有定下来。不要只写想法：现在调用 submit_next_step，把下一步提交上来。')
    expect(DECISION_PROMPT).toContain('三者的 size 必须是 small、standard、large 各一个')
    expect(DECISION_PROMPT).toContain('clarify_goal 只定一个问题')
    expect(DECISION_PROMPT).toContain('title：这一步的题目，不超过 20 个字')
    expect(DECISION_PROMPT).toContain('summary：一句话说这一步让用户做什么，不超过 40 个字')
    expect(DECISION_PROMPT).toContain('全部是纯文字：不带 Markdown 记号')
    // The three sizes are one thing by how much each takes on; each reason says what its size adds and leaves
    // out; no size outlasts the time the learner has; a larger size is no easier.
    expect(DECISION_PROMPT).toContain('小步只做标准这件事的第一部分，不换成另一道题')
    expect(DECISION_PROMPT).toContain('小步不高于标准，标准不高于整段')
    expect(DECISION_PROMPT).toContain('不要超过用户一次能投入的时间')
    expect(DECISION_PROMPT).toContain('和另外两种各比一处')
    // The largest size is the whole of the standard one and more: written so that the standard part still shows.
    expect(DECISION_PROMPT).toContain('整段是标准的全部再加上一块，不是只写多出来的那一块')
    // A standard is judged from what the learner writes or picks. The knowledge of the step that finished is
    // reported again; knowledge nothing was recorded against is not.
    expect(DECISION_PROMPT).toContain('要能凭他在对话里写下或选出的内容来判')
    expect(DECISION_PROMPT).toContain('刚刚完成的那一步练到的知识点都要报一次')
    expect(DECISION_PROMPT).toContain('还没开始学的那一步的知识点不报')
  })

  it('has the verification keep the evidence of each answer, and end the step on a summary', () => {
    const text = verificationInstruction([{ index: 0, criterion: '能说出三步' }])
    expect(text).toContain('它会把这次回答记成证据，验证期间不用再为同一条回答调用 record_evidence')
    // The learner hears how each answer was judged before the next question, and a question offers no answer of the agent's.
    expect(text).toContain('先用一两句话告诉用户这一题答得怎么样')
    expect(text).toContain('验证题的填空卡片不放带答案的快捷回应')
    expect(text).toContain('清单之外的标准已经有了证据，不用再出题、也不用再判')
    expect(text).toContain('不要说「这一步完成了」，不提下一步')
    expect(VERIFICATION_PASSED_NOTE).toContain('不要再调用 submit_verification 和 record_evidence')
    // Evidence recorded outside a verification ends the teaching the same way.
    expect(STANDARDS_MET_NOTE).toContain('不要再出题，也不要接着讲新的内容')
  })

  it('numbers the completion standards from zero, as the evidence tool indexes them', () => {
    const text = teachContext({
      goalTitle: '学会编程', goalDescription: '', baseline: '', preferences: null, action: action(), knowledge: [], branch: null,
    })
    expect(text).toContain('完成标准：\n0. 能说出三步')
  })

  it('carries a detail only when it says more than the trigger', () => {
    const repeated = renderDecisionInput(context({ trigger: 'goal_confirmed', triggerDetail: '用户刚确认了目标，这是第一步。' }))
    expect(repeated).not.toContain('本次附带的说明')
    const own = renderDecisionInput(context({ trigger: 'adjust', triggerDetail: '这部分我已经会了' }))
    expect(own).toContain('触发原因：adjust')
    expect(own).toContain('本次附带的说明：这部分我已经会了')
  })

  it('tells the decision why it runs after a branch ended or was left', () => {
    const ended = renderDecisionInput(context({ trigger: 'branch_ended' }))
    expect(ended).toContain('触发原因：branch_ended —— 补课支线达到了最低要求，已经结束，主线没有留着待续的行动。')
    expect(renderDecisionInput(context({ trigger: 'branch_abandoned' }))).toContain('用户主动放弃了当前的补课支线。')
  })

  it('has every step inside a branch carry the branch’s minimum criteria word for word', () => {
    // Evidence of a step counts toward a branch minimum only through a criterion that carries it.
    expect(DECISION_PROMPT).toContain(
      '所以支线里每定一步，三种步子的 successCriteria 都逐字照抄支线里还没有通过证据的最低要求（学习状态里 branchStack 的 minimumSuccessCriteria），可以再各加一条这一步自己的标准；换了说法会被拒。一步做完，支线也就达到了最低要求。',
    )
    // The three sizes otherwise differ in what they ask of the learner: a step inside a branch is the exception.
    expect(DECISION_PROMPT).toContain('不要三种写成一样（补课支线里的步骤例外：它的 successCriteria 照抄支线的最低要求，见第 5 条）')
    // A real session's decision left the branch without its minimum criteria: the six fields are named.
    expect(DECISION_PROMPT).toContain(
      '开补课支线时，branchProposal 六样都要写：knowledgeGap 缺什么、whyRequired 为什么必须补、minimumScope 最低补到什么程度、successCriteria 最低掌握要求（1 到 4 条，每条一句话、不超过 60 个字，写成不看资料时能做到的事）、exitCondition 什么时候结束支线、returnPoint 回主线之后从哪里继续。',
    )
  })

  it('reads the word a learning note says about the step of its conversation, and nothing else', () => {
    const note = (text: string): UserMessage => createUserMessage({
      content: [{ type: 'text', text }], source: { kind: 'nstep-learning', form: 'instructions' },
    })
    expect(stepWordOf(note(STEP_ASIDE_NOTE))).toBe('away')
    expect(stepWordOf(note(STEP_ENDED_NOTE))).toBe('away')
    expect(stepWordOf(note(STEP_RETURNED_NOTE))).toBe('back')
    // A note on another subject, one that only quotes the name of the word, and a word of the learner say nothing.
    expect(stepWordOf(note(STANDARDS_MET_NOTE))).toBeUndefined()
    expect(stepWordOf(note(`刚才说的是：${STEP_ASIDE_NOTE}`))).toBeUndefined()
    const learner = createUserMessage({ content: [{ type: 'text', text: STEP_ASIDE_NOTE }], source: { kind: 'user' } })
    expect(stepWordOf(learner)).toBeUndefined()
  })

  it('ends with the dialogue it is deciding from', () => {
    const text = renderDecisionInput(context({ dialogueTail: 'user: 第二条还说不清' }))
    expect(text).toContain('学习状态（JSON）：')
    expect(text.trimEnd().endsWith('user: 第二条还说不清')).toBe(true)
  })

  it('keeps a step inside the conversation, where the learner only clicks cards and types', () => {
    const tutor = teachPrompt(action(), '学习上下文')
    // The rule outranks the step's own description, which may send the learner to a terminal or an installer.
    expect(tutor).toContain('这一条优先于下面「学习上下文」里这一步的说明')
    // Code is written and run on a code card; the agent hears of it when the learner hands it in.
    expect(tutor).toContain('需要用户写代码时，出 code 卡片')
    expect(tutor).toContain('不要让他把代码贴到对话框里，也不要替他运行')
    // A reply is a whole message of its own: nothing follows it.
    expect(tutor).toContain('后面不会再跟别的内容')
    expect(tutor).toContain('不要给「写好了」「画完了」「数好了」「我有一个问题」这类还要再说一轮的话')
    // The standards stand in the status column; the opening and the closing card do not say them again.
    expect(tutor).toContain('完成标准今天页和目标页上写着，不要再念一遍')
    expect(tutor).toContain('你不要说「这一步完成了」，不提下一步')
    // What the learner reports in the conversation is evidence as it is given, not when the step is finished.
    expect(tutor).toContain('要报出了具体的内容才算（「十条画完了，最后一笔到底了」），只说「画完了」不算')
    expect(tutor).toContain('对得上哪条完成标准就当场记在哪条上，不要攒到他点完成时再补')
    // An answer right in meaning and off in wording is answered on its meaning: how the page compared it is not
    // the learner's to hear.
    expect(tutor).toContain('回应里直接接着他说的往下讲（用词要纠正就说「这叫……」），不要向他解释页面是怎么比的')
    // The agent has words, tables, and code: nothing to show, and no earlier message to point back at.
    expect(tutor).toContain('不要说「看我做」「看示范」')
    expect(tutor).toContain('不用「上一条」「刚才说的」来指代')
    // What the learner must write goes into a card with a field to write it in, not into a reply the agent cannot use.
    expect(tutor).toContain('要用户写下什么（一个答案、几个数、一段话），出 fill 卡片')
    // An answer typed on the card is the learner's own; a reply on a question card is not.
    expect(tutor).toContain('fill 卡片的快捷回应只放求助的话（「没看懂题」「想不起来了」），不放答案')
    // A drawing made of characters does not line up on the page, and the step's own subject is no gap.
    expect(tutor).toContain('不要用字符拼示意图')
    // Circled numerals read as they are: points are numbered the ordinary way.
    expect(tutor).toContain('不要用圈序号（①②③）')
    expect(tutor).toContain('这一步本身要教的东西不是缺口')
    expect(DECISION_PROMPT).toContain('用户在页面上只能点卡片和打字，不能在产品外面开终端、装软件、建文件')
    expect(DECISION_PROMPT).toContain('练习需要的文件和依赖由带学的智能体准备')
    expect(DECISION_PROMPT).toContain('用户写代码的练习不需要档位，代码由用户在卡片里自己运行')
    // A tier that cannot prepare what a step needs hands the learner back to the page, not to a terminal.
    expect(tutor).toContain('不要让用户离开页面去做，也不要教他在终端里一步步操作')
    // A step ends when its standards have evidence; the next step is not started in the same conversation.
    expect(tutor).toContain('不要在这段对话里接着讲下一步的内容，也不要替下一步准备环境，也不要写「接下来要练的」这类预告')
  })

  it('has the goal dialogue ask at most twice, each question on a card', () => {
    expect(GOAL_PROMPT).toContain('最多问两轮')
    expect(GOAL_PROMPT).toContain('每一轮都用 show_card 问：kind 写 replies')
    // The page shows the proposal as it is written: its short fields are asked for short and plain.
    expect(GOAL_PROMPT).toContain('title：一句话的目标，不超过 25 个字')
    expect(GOAL_PROMPT).toContain('scope：这个目标包含哪几块，2 到 5 条，每条一句、不超过 20 个字')
    expect(GOAL_PROMPT).toContain('limits：不做的部分和硬性的截止日期，每条不超过 20 个字')
    expect(GOAL_PROMPT).toContain('不带 Markdown 记号（星号、井号、反引线），列表项前面不写编号或短横线')
    // Each fact is said once: the understanding adds what its own lines cannot hold, and a field nothing
    // was asked about carries an estimate in so many words, not a placeholder.
    expect(GOAL_PROMPT).toContain('这里不要再复述，开头和结尾都不要是「你想……」「你现在……」这样的重述')
    expect(GOAL_PROMPT).toContain('没问到就按目标估一个，并写明是估计，不写「暂不了解」')
  })

  it('keeps the turn after a goal change is proposed short, in the tutoring and in the goal dialogue', () => {
    // A proposed change is the page's to settle: the tutoring says what would change and why, and speaks of no
    // goal already changed.
    const tutor = teachPrompt(action(), '学习上下文')
    expect(tutor).toContain('如果你觉得目标本身该调整，调用 propose_goal_change 提出；用户确认之后才生效。不要擅自改目标。')
    expect(tutor).toContain(
      '提出之后的那一轮只用两三句说清你想改什么、为什么，不念出 description 里的内容，不说「目标换了」「按新目标来」这类像是已经生效的话：'
      + '用户确认之前目标没有变。这一轮结尾的卡片 chips 留空。确认还是不同意由用户在页面上决定，不要在对话里问他。',
    )
    // The notes that reach the tutoring conversation in its own turn say the same.
    expect(GOAL_CHANGE_PROPOSED_NOTE).toBe(
      '【目标】你刚提议的调整在等用户确认，确认之前目标没有变。这一轮只用两三句说清改什么、为什么：不要念出 description，'
      + '不要说「目标换了」「按新目标来」，卡片的 chips 留空。确认还是不同意由用户在页面上决定，不用问他，也不用在这里出确认的卡片。',
    )
    expect(GOAL_CHANGE_DECLINED_NOTE).toBe('【目标】你提议的调整用户没有同意，目标没有变。照原来的目标继续带这一步，不要说「目标换了」。')
    // A revision the goal dialogue submits is followed by the one sentence a first submission is.
    expect(GOAL_PROMPT).toContain('修订提交之后的那一轮，按上面「提交之后的那一轮」那一条来说：只说一句话，不要把修订后的目标和描述再念一遍，不出卡片。')
  })
  it('tells the tutor how this learner wants to be taught, and stays silent before the questionnaire is answered', () => {
    const answered = teachContext({
      goalTitle: '学会编程', goalDescription: '', baseline: '', knowledge: [], branch: null,
      preferences: {
        timeBudget: 'fragments', goalShape: 'concrete', stuckStyle: 'example', guidance: 'choice', feedback: 'blunt',
      },
      action: action(),
    })
    expect(answered).toContain('教法偏好（来自开始前的问卷；只影响怎么教，不影响学什么）')
    expect(answered).toContain('每次只给一个 5 到 10 分钟能做完的小动作')
    expect(answered).toContain('先给 worked example，再逐步撤掉支架')
    expect(answered).toContain('每一步给 2 到 3 条路径')
    expect(answered).toContain('先说他哪里不对')

    // Before the questionnaire, no preference lines claim an answer the learner never gave.
    const unanswered = teachContext({
      goalTitle: '学会编程', goalDescription: '', baseline: '', knowledge: [], branch: null, preferences: null, action: action(),
    })
    expect(unanswered).not.toContain('教法偏好')
  })
})

describe('what the tutor is told of the answers the learner gives, and of a proposal it stored', () => {
  it('says of a judged answer whether it may pass a standard, and what to record of it', () => {
    // A wrong option passes no standard; a fill that only reads differently may still be right.
    expect(cardVerdictNote(true, false)).toBe('【判定】用户刚才的答案，页面按你标的正确选项，判为「没答对」。他选的是错的，这一题不能记 pass：先调用 record_evidence 记一条 outcome 为 fail 的证据，content 逐字引用他选的这一项；记完换一种讲法，再出一道类似的题。')
    expect(cardVerdictNote(false, false)).toBe('【判定】用户刚才的答案，页面拿它和你给的 accepted 做字面比对，判为「没答对」。意思对、只是字面不同的，你判答对，记一条 outcome 为 pass 的证据；确实没答对的，记一条 outcome 为 fail 的证据。')
    expect(cardVerdictNote(true, true)).toContain('判为「答对」。这一题证明了哪条完成标准，就先调用 record_evidence 记一条 outcome 为 pass 的证据')
    expect(cardVerdictNote(false, true)).toContain('拿它和你给的 accepted 做字面比对，判为「答对」。')
  })

  it('has the goal dialogue take a changed subject\'s base from what the learner says of it', () => {
    expect(GOAL_PROMPT).toContain('修订把题目换了')
    expect(GOAL_PROMPT).toContain('baseline、expectations、timeConstraint 写用户对新的题目说过的话')
  })

  it('points the goal dialogue at its stored proposal instead of at words of its own', () => {
    expect(GOAL_SUBMITTED_NOTE.startsWith('【已提交】')).toBe(true)
    expect(GOAL_SUBMITTED_NOTE).toContain('不要把里面的内容再念一遍，不要出卡片，也不要再问已经问过的事。')
  })
})
