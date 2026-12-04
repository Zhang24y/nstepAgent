# 技术与接口规格

## 1. 目录建议

```text
personal-learning-agent/
  apps/
    web/                 # React + Vite
    server/              # Node API
  packages/
    shared/              # Zod schemas + TS types
    ai/                  # Provider adapter + prompts
    decision/            # decision orchestration
    learning-core/       # state transitions, branch logic
  data/                  # runtime only; gitignore
  docs/
  package.json
```

## 2. 主要模块

- `GoalService`：目标创建、版本、调整确认。
- `ActionService`：行动创建、开始、完成、暂停。
- `DecisionService`：组装状态上下文、请求模型、校验决策、执行变更。
- `LearningSessionService`：会话、消息、摘要。
- `KnowledgeService`：知识条目与证据分离管理。
- `BranchService`：保存主线快照、创建支线、退出与恢复。
- `ModelProvider`：统一封装 GLM，预留其他 Provider。
- `BackupService`：SQLite 备份、导入校验。

## 3. API 建议

- `GET /api/state`
- `POST /api/onboarding/chat`
- `POST /api/goals`
- `GET /api/goals`
- `GET /api/goals/:id`
- `POST /api/goals/:id/revise/propose`
- `POST /api/goals/:id/revise/confirm`
- `POST /api/decision/next`
- `POST /api/actions/:id/start`
- `POST /api/actions/:id/complete`
- `POST /api/learning/chat`（SSE）
- `POST /api/branches`
- `POST /api/branches/:id/verify`
- `POST /api/branches/:id/finish`
- `GET /api/settings/model`
- `PUT /api/settings/model`
- `POST /api/settings/model/test`
- `POST /api/backup/export`
- `POST /api/backup/restore`

## 4. 统一决策对象

```ts
type DecisionResult = {
  decision:
    | "start_learning"
    | "practice"
    | "read"
    | "build"
    | "review"
    | "clarify_goal"
    | "start_branch"
    | "resume_mainline"
    | "pause";
  rationale: string;
  nextAction?: {
    title: string;
    description: string;
    actionType: "learn" | "practice" | "read" | "build" | "review" | "explore" | "clarify";
    estimatedMinutes?: number;
    successCriteria: string[];
    relatedKnowledgeIds: string[];
  };
  branchProposal?: {
    knowledgeGap: string;
    whyRequired: string;
    minimumScope: string;
    successCriteria: string[];
    exitCondition: string;
    returnPoint: string;
  };
  confidence: number;
  evidenceRefs: string[];
  requiresUserConfirmation: boolean;
};
```

`confidence` 只表示模型对决策的估计，不是用户掌握程度。知识状态更新必须引用 `evidenceRefs`。

## 5. 数据表建议

### user_profile
- id
- baseline_json
- preferences_json
- constraints_json
- updated_at

### goals
- id
- title
- description
- status
- current_version
- created_at
- updated_at

### goal_events
- id
- goal_id
- from_version
- to_version
- change_reason
- before_json
- after_json
- confirmed_at

### actions
- id
- goal_id
- parent_action_id nullable
- action_type
- title
- description
- rationale
- success_criteria_json
- status
- estimated_minutes
- created_at
- completed_at

### learning_sessions
- id
- goal_id
- action_id
- status
- summary
- started_at
- ended_at

### session_messages
- id
- session_id
- role
- content
- metadata_json
- created_at

### knowledge_items
- id
- concept
- description
- mastery_state
- confidence
- last_assessed_at
- updated_at

### learning_evidence
- id
- knowledge_id
- session_id
- evidence_type
- evidence_content
- outcome
- source_message_id
- created_at

### branches
- id
- goal_id
- source_action_id
- branch_action_id
- return_snapshot_json
- minimum_scope
- exit_condition
- status
- created_at
- closed_at

## 6. 安全与可靠性
- API Key 只存在本机服务端；不要返回给前端。
- `.env`、SQLite、用户文件和备份目录必须加入 `.gitignore`。
- 模型输出使用 Zod 校验。
- 决策应用使用事务；失败回滚。
- 对模型输出设置长度、超时和重试上限。
- 对所有模型请求记录 provider、model、耗时、token 用量（若可得）和关联 session，不记录 API Key。
- 备份恢复前先备份当前数据库。
- AI 不允许任意 SQL 或任意文件系统访问。
- 用户输入和外部资料作为不可信内容处理。

## 7. V1 非目标
不做多 Agent、云同步、组织账户、自动桌面监控、自动抓取全盘文件、课程商城或完整 LMS。
