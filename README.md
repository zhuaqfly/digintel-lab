# digintel-lab

企业数智化转型咨询服务的 AI Skill + Agent 库，以及承载它们的**数智化咨询智能体平台**（Next.js 工作台）。

## 项目定位

将数智化转型咨询服务中的原子能力封装为可复用、可组合、可评测的 Skill，由多 Agent 编排驱动，以咨询项目为主线，覆盖「启动对齐 → 调研诊断 → 方案设计 → 验证确认 → 落地交付 → 运营演进」全流程，支撑转型顶层规划、数据治理、AI 场景规划、企业架构、组织变革等多种项目类型。

核心理念：**方法论即代码**——能力原子化（Skill）、编排状态机化（阶段 / 活动 / 任务）、交付物结构化（IR → docx / pptx / xlsx）、质量可评测（评测集 + 发布门禁）、顾问在环（AI 产出是带证据的草稿，关键结论须确认）。

## 仓库结构

```
digintel-lab/
├── platform/                 # 平台（npm workspaces）
│   ├── apps/web/             # Next.js 15 工作台（App Router，Route Handlers 即后端）
│   ├── packages/core/        # 能力注册表、项目类型配置加载器、本体模式、优先级矩阵
│   ├── packages/db/          # Prisma 7 schema、迁移、种子（管理员 / 本体 / 企业图）
│   ├── packages/ir/          # 交付物中间表示（报告 / 幻灯片）
│   ├── packages/renderers/   # docx / pptx / xlsx 可编辑渲染
│   ├── packages/eval/        # Skill 评测框架（断言 + rubric 评审）
│   ├── capabilities/         # 能力层（见下）
│   ├── infra/                # Dockerfile、docker-compose（Postgres，端口 5434）
│   └── scripts/              # eval.ts、smoke.ts
├── docs/                     # 建设方案、本体设计、试点记录、Skill 规范
└── .github/workflows/ci.yml  # typecheck + lint + test
```

`capabilities/` 目录：

| 目录 | 内容 |
|---|---|
| `agents/` | 8 个 Agent（1 个主编排 + 1 个过程 Agent + 6 个专业域 Agent） |
| `skills/` | 32 个平台 Skill，按阶段分目录，另有 `_shared/` 通用 Skill |
| `project-types/` | 13 个项目类型模板 + `domains/`（专业域）、`lifecycles/`（生命周期）、`stages/`（元阶段定义） |
| `evals/` | 30 套 Skill 评测用例（YAML） |
| `knowledge/` | 案例 / 标杆 / 行业知识样例 |
| `vendor/anthropics-skills/` | 引入的 docx / pptx / xlsx 工具脚本（Apache 2.0，仅供外部编码 Agent 使用，注册表不扫描） |

## 平台功能

- **项目管理**：项目类型模板实例化阶段计划、阶段状态机与门禁、任务、成员与角色、客户资料、客户门户。
- **咨询工作台**：类型 / 阶段感知的流式对话（SSE）、按阶段切换的对话、编排视图（Plan → Execute → Observe → Reflect）、从对话生成交付物。
- **评估与结论**：对话自动提取维度评分（带证据）、顾问确认、成熟度基线与复评、评估同步到企业图谱。
- **交付物**：结构化 IR 渲染为可编辑 docx / pptx / xlsx，评审、批注、下载，同步为企业图谱中的交付物实例。
- **质量中心**：证据完整性、评分一致性、数字对齐、交付物 Lint、覆盖矩阵、人工确认门禁。
- **企业转型总览**：本体模型（5 层 24 类对象 / 36 类关系）、企业图谱、成熟度雷达、评估优先级矩阵与成效追溯。
- **能力治理**：能力目录、评测回归、灰度 / 全量发布与回滚（服务端异步任务）、使用量与审计。

## 能力体系

### Agent（`platform/capabilities/agents/`）

| Agent | 类型 | 职责 |
|---|---|---|
| consulting-workflow | 主编排 | 意图识别、阶段路由、任务拆解、交付协调 |
| delivery-agent | 过程 | 报告 / PPT / Excel 交付物生成 |
| diagnosis-agent | 专业域 | 成熟度评估、就绪度诊断、差距分析、数据资产盘点、DCMM |
| top-level-design-agent | 专业域 | 战略愿景、业务架构、顶层规划、转型路线图 |
| data-governance-agent | 专业域 | 治理体系、数据标准、质量与安全合规 |
| scenario-planning-agent | 专业域 | AI 场景识别、优先级评估、POC 设计、推广策略 |
| org-change-agent | 专业域 | 组织设计、人才规划、变革管理、培训体系 |
| ea-architect-agent | 专业域 | 企业架构、IT 规划、应用组合、技术架构 |

### Skill（`platform/capabilities/skills/`）

| 目录 | 阶段 | 数量 | 示例 |
|---|---|---|---|
| `0-strategy/` | 启动与对齐 | 4 | strategy-alignment、project-charter、executive-interview、interview-summary |
| `1-diagnosis/` | 调研与诊断 | 5 | maturity-assessment、readiness-diagnosis、gap-analysis、data-asset-audit、dcmm-assessment |
| `2-design/` | 方案设计 | 7 | business-architecture、tech-architecture、ea-governance、roadmap 等 |
| `3-incubate/` | 孵化试点 | 3 | scenario-landscape、priority-matrix、poc-design |
| `4-implement/` | 落地实施 | 4 | data-governance、org-change、pilot-review、training |
| `5-evolve/` | 运营演进 | 3 | value-measurement、scaling、annual-review |
| `_shared/` | 通用 | 6 | ppt-generation、docx-report-generation、xlsx-report-generation、skill-creator、skill-reviewer 等 |

### 项目类型模板（`platform/capabilities/project-types/`）

transformation-top-level-planning（转型顶层规划）、transformation-advisor（转型顾问）、digital-transformation-maturity-assessment、dcmm-maturity-assessment、ai-maturity-assessment、ai-scenario-planning、ai-pilot-implementation、data-governance-planning、data-governance-implementation、business-process-restructuring、business-domain-transformation、it-planning-ea、org-change-training。

每个模板 = 咨询主题（专业域）× 项目形态，绑定生命周期模板、默认活动、门禁与交付物；新增类型只需加 YAML，不需要改代码。

## 快速开始

前置：Node.js ≥ 20、Docker（运行 Postgres）。

```powershell
cd platform
npm install
Copy-Item .env.example .env        # 修改 AUTH_SECRET，按需填写 LLM_API_KEY（留空则使用 mock 模型）
docker compose -f infra/docker-compose.yml up -d
npm run db:deploy                  # 执行迁移（开发期新增迁移用 npm run db:migrate）
npm run db:seed                    # 管理员 admin@digintel.local / admin123，可用 SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD 覆盖
npm run dev                        # http://localhost:3000
```

模型网关为 OpenAI 兼容接口，可在 `/admin/settings` 运行时切换模型、输出上限等，无需重启。生产部署：`npm run build` 后 `npm run start -- -p 3100`，或使用 `infra/docker-compose.prod.yml`。

## 验证

```powershell
npm run check            # typecheck + lint + test（CI 执行同一命令）
npm run registry:check   # 能力注册表校验，须 0 问题
npm run eval -- --all    # 运行全部 Skill 评测并写入 EvalRun（需要真实模型）
npm run smoke
```

## 文档

- [平台建设方案](docs/PLATFORM_BLUEPRINT.md)：定位、架构、数据模型、建设路线图
- [本体设计](docs/ONTOLOGY_DESIGN.md)：企业转型本体模式与关系
- [hbjt 试点记录](docs/ONTOLOGY_PILOT_HBJT.md)
- [Skill 编写规范](docs/SKILL_SPECIFICATION.md)

## 在编码 Agent 中直接使用 Skill

平台之外的 Trae / Claude Code / Cursor / Codex 可直接读取 `platform/capabilities/skills/**/SKILL.md` 与 `agents/**/AGENT.md` 作为能力说明执行；`vendor/anthropics-skills/` 下的脚本需要本地 Python 环境。
