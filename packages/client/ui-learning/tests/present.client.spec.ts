// @vitest-environment jsdom
/** How a learning surface reads what a model wrote: one line without marks, the points of a list, and a time for a list row. */
import { describe, expect, it } from 'vitest'
import type { LearningAction, LearningPathItem, LearningStepOffer } from '@deepseek-ai/dsh-learning/types'
import { ACTION, BRANCH, IN_BRANCH, OTHER_SIZES, SIZED, TIME, pathItem } from './bench.client.ts'
import {
  choicesOf, firstSentence, isRich, item, lastDoneToName, line, points, says, summaryOf, suitsOf, when,
} from '../src/client/present.ts'

describe('a line the model wrote', () => {
  it('keeps plain words as they are, on one line', () => {
    expect(line('来一道练习')).toBe('来一道练习')
    expect(line('  用   Python\n处理记录\t ')).toBe('用 Python 处理记录')
    expect(line('中间\u200B有零宽\uFEFF字符')).toBe('中间有零宽字符')
  })

  it('loses the Markdown marks around words, and keeps the words and the code', () => {
    expect(line('**感知**、**记忆**和*行动*')).toBe('感知、记忆和行动')
    // A fenced block keeps its code and loses its fence and its language.
    expect(line('用 `print` 打印，```python\nprint("hi")\n``` 就行')).toBe('用 print 打印，print("hi") 就行')
    expect(line('``````空栅栏')).toBe('空栅栏')
    expect(line('~~旧说法~~ 和 [链接](https://example.com)、![图](a.png)、[注][1]')).toBe('旧说法 和 链接、图、注')
    expect(line('前面[^1]后面 ~~删掉~~')).toBe('前面后面 删掉')
    expect(line('第一行<br>第二行<br/>第三行')).toBe('第一行 第二行 第三行')
    // Emphasis that lost its marks on one side still loses those it has.
    expect(line('**粗体 **说了什么')).toBe('粗体 说了什么')
    expect(line('**没闭合的粗体')).toBe('没闭合的粗体')
  })

  it('keeps a star that is arithmetic or part of a name', () => {
    expect(line('算 2*3*4 和 a*b*c，再算 5 * 3')).toBe('算 2*3*4 和 a*b*c，再算 5 * 3')
    expect(line('带 __init__ 和 a_b 的名字')).toBe('带 __init__ 和 a_b 的名字')
  })

  it('keeps the code the model wrote between backticks, marks and all', () => {
    // A power operator and the marks of Python's arguments are code, not emphasis that lost its other half.
    expect(line('用 `**` 做幂运算，`2**10` 是 1024')).toBe('用 ** 做幂运算，2**10 是 1024')
    expect(line('能解释 `**kwargs` 和 `*args` 吗')).toBe('能解释 **kwargs 和 *args 吗')
    expect(line('算 2**10 和 x**2')).toBe('算 2**10 和 x**2')
    // An emphasis that lost its other half still loses the half it has.
    expect(line('**没闭合的粗体')).toBe('没闭合的粗体')
    expect(line('加粗 **没闭合的话')).toBe('加粗 没闭合的话')
    expect(line('一句没闭合的话**')).toBe('一句没闭合的话')
    // Code parked while the marks come off takes no part in them, and comes back as it was written.
    expect(line('先运行 `a * b ** c`，再看 [链接](https://example.com)')).toBe('先运行 a * b ** c，再看 链接')
    expect(line('```python\nprint(2 ** 8)\nprint("**")\n```')).toBe('print(2 ** 8) print("**")')
  })

  it('drops the list marker, the ordinal, or the heading mark in front', () => {
    const markedLines: readonly (readonly [string, string])[] = [
      ['- 第一项', '第一项'], ['* 第二项', '第二项'], ['+ 第三项', '第三项'], ['> 引用的一句话', '引用的一句话'],
      ['### 小标题', '小标题'], ['•圆点', '圆点'], ['·间隔号', '间隔号'], ['①圆圈一', '圆圈一'], ['⑳圆圈二十', '圆圈二十'],
      ['（1）全角括号', '全角括号'], ['(1)半角括号', '半角括号'], ['1、顿号', '顿号'], ['2）全角右括号', '全角右括号'], ['3. 点', '点'],
      ['1.5 小时的课', '1.5 小时的课'],
    ]
    for (const [marked, plain] of markedLines) {
      expect(line(marked)).toBe(plain)
    }
    // A number that is a number stays: a decimal, a temperature.
    expect(line('3.14 是圆周率')).toBe('3.14 是圆周率')
    expect(line('-5 度以下怎么办')).toBe('-5 度以下怎么办')
    // Marks nest: a numbered item of a bold label.
    expect(line('1. **要点**：先看这里')).toBe('要点：先看这里')
    expect(line('- - - 分隔线之后')).toBe('分隔线之后')
  })
})

describe('a title or a list item', () => {
  it('does not end with the punctuation a sentence ends with, and keeps a question and an exclamation', () => {
    expect(item('能说出三步。')).toBe('能说出三步')
    expect(item('练一练：')).toBe('练一练')
    expect(item('能指出某个值在哪一格；')).toBe('能指出某个值在哪一格')
    expect(item('- 读一节，然后复述。')).toBe('读一节，然后复述')
    expect(item('Done when you can print hello.')).toBe('Done when you can print hello')
    expect(item('你每周能拿出几个整段的时间？')).toBe('你每周能拿出几个整段的时间？')
    expect(item('真的吗!')).toBe('真的吗!')
    expect(item('。；：，')).toBe('')
  })
})

describe('the points of a list', () => {
  it('are one a line, each without its marker', () => {
    expect(points('- 读写表格\n* 整理成想要的格式\n\n- 不做网页。')).toEqual(['读写表格', '整理成想要的格式', '不做网页'])
    expect(points('')).toEqual([])
    expect(points('\n  \n')).toEqual([])
  })

  it('come from a list the model wrote on one line, split where it enumerated', () => {
    expect(points('读写表格；整理成想要的格式；不做网页')).toEqual(['读写表格', '整理成想要的格式', '不做网页'])
    expect(points('范围包括读写表格。不做网页。也不做图表')).toEqual(['范围包括读写表格', '不做网页', '也不做图表'])
    expect(points('① 变量；② 列表；③ 循环')).toEqual(['变量', '列表', '循环'])
    expect(points('范围包括：读写表格；不做网页')).toEqual(['范围包括：读写表格', '不做网页'])
    // One sentence with nothing to split on stays one point.
    expect(points('用 Python 处理每天的记录')).toEqual(['用 Python 处理每天的记录'])
  })
})

describe('a text of more than plain words', () => {
  it('is laid out as Markdown when it has several lines, emphasis, code, a list, or a link', () => {
    expect(isRich('读一节，然后复述')).toBe(false)
    for (const rich of [
      '第一行\n第二行', '先**感知**再行动', '用 `print` 打印', '- 第一项\n- 第二项', '1. 第一项\n2) 第二项', '见 [链接](https://example.com)',
      '删除~~旧说法~~', '[1]: https://example.com', '正文[^1]',
    ]) {
      expect(isRich(rich)).toBe(true)
    }
    // A decimal, an ordinal a Markdown layout would not lay out, and a hash inside a word are plain.
    expect(isRich('1.5 小时能学完')).toBe(false)
    expect(isRich('1、先看这里')).toBe(false)
    expect(isRich('话题#不是标题')).toBe(false)
  })
})

describe('a text that already says another', () => {
  it('is a title that carries its own question, marks and final punctuation apart', () => {
    expect(says('数一下：★ 在第几线上', '★ 在第几线上？')).toBe(true)
    expect(says('**读表**：一张表有几行', '- 一张表有几行？')).toBe(true)
    expect(says('它「看到你在写文档」属于哪一步', '它「看到你在写文档」属于哪一步？')).toBe(true)
    // Another question, or one the title only touches on, is still said apart.
    expect(says('数一下：★ 在第几线上', '★ 在第几间？')).toBe(false)
    expect(says('读一张表', '一张表有几行几列？')).toBe(false)
    // A short question is known by its own words; a lone letter is not a question to recognize.
    expect(says('标题里先问一句：为什么', '为什么？')).toBe(true)
    expect(says('Why bother', 'Why?')).toBe(true)
    expect(says('练一练：A 和 B', 'A？')).toBe(false)
    expect(says('', '问什么？')).toBe(false)
  })
})

describe('the first sentence', () => {
  it('ends where the first sentence does, on any of its ends', () => {
    expect(firstSentence('分两小段。第一段先确认环境！')).toBe('分两小段')
    expect(firstSentence('先确认环境！后面还有')).toBe('先确认环境')
    expect(firstSentence('只学五个概念？后面还有')).toBe('只学五个概念')
    expect(firstSentence('真的吗!后面还有')).toBe('真的吗')
    expect(firstSentence('第一行\n第二行')).toBe('第一行')
    expect(firstSentence('一句话说到底')).toBe('一句话说到底')
    expect(firstSentence('**加粗**的一句话。后面')).toBe('加粗的一句话')
  })

  it('is empty for a text that says nothing', () => {
    expect(firstSentence('  \n ')).toBe('')
    expect(firstSentence('。')).toBe('')
  })
})

describe('the one sentence a step is shown by', () => {
  it('is the sentence the decision wrote, as one line', () => {
    expect(summaryOf({ summary: ' **先看懂一张表** ', description: '读表之前……' })).toBe('先看懂一张表')
  })

  it('is the first sentence of what its tutor reads, for a step decided before steps carried one', () => {
    expect(summaryOf({ summary: '', description: '读表之前，先看懂一张表有几行几列。后面的练习都要读表。' })).toBe('读表之前，先看懂一张表有几行几列')
    expect(summaryOf({ summary: '  ', description: '' })).toBe('')
    // A description that opens with how it is laid out is shown by the first sentence that says what the step does.
    expect(summaryOf({ summary: '', description: '分两小段。第一段（约 10 分钟）：确认一个能运行 Python 的环境。' })).toBe('第一段（约 10 分钟）：确认一个能运行 Python 的环境')
    // The first sentence stands when it is all the first line says.
    expect(summaryOf({ summary: '', description: '分两小段。' })).toBe('分两小段')
    expect(summaryOf({ summary: '', description: '很短。\n第二行是很长很长的一句话，不该被当作这一步的一句话。' })).toBe('很短')
  })
})

describe('a time for a list row', () => {
  const now = new Date('2026-12-07T13:30:00.000Z')

  it('is the time of day today, the date this year, and the date with its year before that', () => {
    expect(when('2026-12-07T09:05:00.000Z', now))
      .toBe(new Date('2026-12-07T09:05:00.000Z').toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }))
    expect(when('2026-12-05T09:05:00.000Z', now))
      .toBe(new Date('2026-12-05T09:05:00.000Z').toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' }))
    expect(when('2025-12-25T09:05:00.000Z', now))
      .toBe(new Date('2025-12-25T09:05:00.000Z').toLocaleDateString(undefined, { year: 'numeric', month: 'numeric', day: 'numeric' }))
    // Without a moment to compare with, it is now.
    expect(when(new Date().toISOString())).toBe(new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }))
  })

  it('is the stored text itself when it is no date', () => {
    expect(when('yesterday', now)).toBe('yesterday')
  })
})

describe('the sizes a waiting step comes in', () => {
  it('are the recommended size and its two others, smallest first, whichever size is recommended', () => {
    const choices = choicesOf(SIZED)
    expect(choices.map(choice => choice.step.size)).toEqual(['small', 'standard', 'large'])
    expect(choices.map(choice => choice.recommended)).toEqual([false, true, false])
    expect(choices[0]?.step).toEqual(OTHER_SIZES[0])
    expect(choices[1]?.step).toBe(SIZED)
    // A step recommended at another size takes the two it did not come recommended as.
    const recommendedSmall: LearningAction = {
      ...SIZED, size: 'small', alternatives: [
        { ...OTHER_SIZES[0]!, size: 'standard' }, { ...OTHER_SIZES[1]!, size: 'large' },
      ] satisfies LearningStepOffer[],
    }
    expect(choicesOf(recommendedSmall).map(choice => [choice.step.size, choice.recommended]))
      .toEqual([['small', true], ['standard', false], ['large', false]])
  })

  it('are the one size of a step that came without others, and none at all without a step', () => {
    expect(choicesOf(ACTION).map(choice => [choice.step, choice.recommended])).toEqual([[ACTION, true]])
    expect(choicesOf({ ...ACTION, size: null })).toHaveLength(1)
    expect(choicesOf(null)).toEqual([])
  })
})

describe('whom a size suits', () => {
  it('shows a step by its sentence without the mark the sentence ends with', () => {
    expect(summaryOf({ ...ACTION, summary: '先看懂一张表有几行几列。' })).toBe('先看懂一张表有几行几列')
    // A question keeps its mark, and a sentence the model left unmarked stays as it is.
    expect(summaryOf({ ...ACTION, summary: '这张表有几行？' })).toBe('这张表有几行？')
    expect(summaryOf({ ...ACTION, summary: '先看懂一张表' })).toBe('先看懂一张表')
  })

  it('is said without the word that says it suits, and speaking to the learner', () => {
    // Without the mark a sentence ends with, as the recommended size's reason is shown.
    expect(suitsOf('适合：适合你现在时间充裕的时候。')).toBe('你现在时间充裕的时候')
    expect(suitsOf('适合于零基础的时候')).toBe('零基础的时候')
    // The learner named in the third person is spoken to.
    expect(suitsOf('适合用户零基础、刚开始')).toBe('你零基础、刚开始')
    expect(suitsOf('您今天状态好')).toBe('你今天状态好')
    expect(suitsOf('Suits: when you have a whole afternoon')).toBe('when you have a whole afternoon')
    expect(suitsOf('It suits you if you have time')).toBe('you have time')
  })

  it('keeps a sentence that names no one it suits, and other users a term speaks of', () => {
    expect(suitsOf('今天时间零碎，或想先找回手感的时候。')).toBe('今天时间零碎，或想先找回手感的时候')
    expect(suitsOf('适合做用户调研的人')).toBe('做用户调研的人')
    expect(suitsOf('用户画像还没建立的时候')).toBe('用户画像还没建立的时候')
    expect(suitsOf('   ')).toBe('')
  })
})

describe('the step finished last', () => {
  /** A path row as the backend lists the finished step: its own id, its status, and its branch. */
  const listed = (actionId: LearningPathItem['actionId'], title: string, depth: number): LearningPathItem =>
    ({ ...pathItem(1, title, 'completed', depth), actionId })
  const inBranch = { actionId: IN_BRANCH.id, title: IN_BRANCH.title, completedAt: TIME }
  const onMainline = { actionId: ACTION.id, title: ACTION.title, completedAt: TIME }

  it('is named on the mainline, and in a branch still open', () => {
    const inOpenBranch = { lastCompleted: inBranch, path: [listed(IN_BRANCH.id, IN_BRANCH.title, 1)], branchStack: [BRANCH] }
    expect(lastDoneToName({ lastCompleted: onMainline, path: [listed(ACTION.id, ACTION.title, 0)], branchStack: [] })).toEqual(onMainline)
    expect(lastDoneToName(inOpenBranch)).toEqual(inBranch)
  })

  it('is not named once its branch has closed: the step shown was proposed before it', () => {
    expect(lastDoneToName({ lastCompleted: inBranch, path: [listed(IN_BRANCH.id, IN_BRANCH.title, 1)], branchStack: [] })).toBeNull()
  })

  it('is not named when the path no longer lists it, nor when nothing finished', () => {
    expect(lastDoneToName({ lastCompleted: inBranch, path: [], branchStack: [BRANCH] })).toBeNull()
    expect(lastDoneToName({ lastCompleted: null, path: [], branchStack: [] })).toBeNull()
  })
})
