# 数智化咨询智能体平台 · 系统建设方案

> 版本：v1.1 草案（多项目类型）
> 定位：面向咨询专家、支撑多类型数智化咨询项目的端到端智能工作台

---

## 1. 概述

### 1.1 平台定位

一个以**方法论为内核、智能体为执行单元、咨询项目为主线**的 B 端智能工作台。它把数智化咨询的原子能力沉淀为可执行、可组合、可评测的 Skill，由多智能体编排驱动，为**多种类型**的咨询项目提供从**售前立项 → 调研诊断 → 方案设计 → 落地交付 → 复盘运营**的全流程智能化支撑。

平台不预设单一项目流程：转型顶层规划、数据治理、AI 应用规划、诊断评估、流程重构、IT 规划、组织变革、PMO 陪伴等不同类型的项目，通过**项目类型模板**获得各自的生命周期、能力集、交付物与质量门禁；底层的方法论、Skill、知识与工具跨类型复用。

一句话：**让每位咨询专家都拥有一支随叫随到的 AI 咨询团队。**

### 1.2 目标用户与价值

| 角色 | 典型痛点 | 平台价值 |
|---|---|---|
| 初级顾问 | 不知道怎么问、怎么评、怎么写 | 方法论引导式对话、模板化产出、评分带依据 |
| 资深顾问 | 重复劳动多、成稿慢、质量难对齐 | 访谈/分析/成稿自动化，聚焦专业判断 |
| 项目经理 | 进度、风险、质量不可见 | 项目看板、质量门禁、交付物追踪 |
| 合伙人 | 多项目管控、知识难复用 | 全局视图、案例库、能力治理 |
| 知识管理者 | 方法论难沉淀、难迭代 | Skill 化沉淀、版本评审、自动评测 |
| 客户对接人（可选） | 资料提交与进度同步 | 受限门户：资料上传、进度只读 |

### 1.3 核心理念：方法论即代码（Methodology as Code）

| 理念 | 含义 |
|---|---|
| 能力原子化 | 每个可复用的咨询动作封装为 Skill，输入/输出/质量标准明确 |
| 编排状态机化 | 咨询项目按阶段—活动—任务三级状态机推进，可追溯、可回退 |
| 交付物结构化 | 所有交付物先有结构化中间表示（IR），再渲染为 Word/PPT/Excel |
| 知识可检索 | 方法论、案例、标杆、行业知识统一入库，带引用溯源 |
| 质量可评测 | 评分一致性、证据完整性、交付物质量均可自动检查 |
| 顾问在环 | AI 产出为"带证据的草稿"，关键结论必须由顾问确认后才进入交付物 |

### 1.4 设计原则

1. **项目为主线**：所有对话、事实、评分、交付物都挂载在项目上下文下。
2. **结论先行、证据可溯**：每个评分和判断必须能回溯到访谈记录、客户资料或数据。
3. **分层上下文、按需加载**：避免把全部方法论塞进提示词，控制成本与噪音。
4. **可私有化**：模型与数据可不出域，适配咨询公司对客户数据保密的要求。
5. **能力可演进**：Skill/Agent 支持热更新、版本化、灰度发布与自动回归评测。

---

## 2. 业务全景

### 2.1 项目类型体系：主题 × 形态

咨询项目 = **咨询主题（做什么）× 项目形态（怎么交付）**。平台以"项目类型模板"管理二者的组合，新类型通过配置扩展，不需要改代码。

**咨询主题（专业领域）**

| 主题域 | 典型项目 | 核心参考框架 |
|---|---|---|
| 转型战略与顶层规划 | 数智化转型战略、顶层设计、三年规划、蓝图与路线图 | GB/T 43439、IOMM、麦肯锡/罗兰贝格方法论 |
| 数据治理与数据管理 | 数据治理体系规划、数据标准、数据质量、主数据、数据架构、DCMM 贯标 | DAMA-DMBOK、DCMM |
| AI 与大模型应用 | AI 场景规划、大模型应用规划、AI POC、AI 治理 | AI 就绪度模型、BCG AI 价值框架 |
| 业务架构与流程重构 | 业务架构设计、端到端流程重组、流程智能化 | APQC PCF、价值链分析 |
| IT 规划与企业架构 | IT 战略规划、企业架构（业务/应用/数据/技术）、IT 治理、信创规划 | TOGAF、Zachman |
| 组织变革与人才 | 数字化组织设计、人才梯队、变革管理、培训体系 | ADKAR、麦肯锡变革管理 |
| 安全与合规 | 数据安全规划、网络安全规划、个人信息保护合规、数据出境评估 | 等保、DSG、个保法 |
| 职能域数字化 | 营销 / 供应链 / 财务 / HR / 生产数字化规划 | 行业最佳实践 |
| 行业专项 | 智能制造、工业互联网、港口 / 能源 / 金融等行业方案 | CMMM 等行业标准 |

**项目形态（交付模式）**

| 形态 | 输出物 | 过程特征 |
|---|---|---|
| A 规划咨询型 | 战略 / 规划 / 蓝图 / 路线图报告 | 调研 → 设计 → 评审 |
| B 诊断评估型 | 评估报告、评级 / 认证（DCMM、CMMM、成熟度） | 对标 → 评分 → 改进建议 |
| C 设计实施型 | 方案设计 + 落地指导 + 实施陪跑 | 设计 → 试点 → 推广 |
| D 陪伴运营型 | PMO、驻场支持、实施监理、运营优化 | 持续性、迭代式 |
| E 售前支持型 | 投标方案、可研、解决方案（内部使用） | 快速成稿 |
| F 培训赋能型 | 培训体系、课程、工作坊 | 设计 → 交付 → 评估 |

**组合示例**：「数据治理体系规划」= 数据治理 × A；「DCMM 评估」= 数据治理 × B；「数据治理落地实施」= 数据治理 × C；「数字化转型 PMO」= 转型战略 × D。

### 2.2 通用咨询过程与类型模板

不同类型的项目共享一套**通用咨询元流程**，类型模板决定激活哪些阶段、加载哪些能力、产出哪些交付物：

| 元阶段 | 目标 | 典型活动 | 默认 |
|---|---|---|---|
| M 启动与对齐 | 统一目标与预期 | 立项、团队组建、计划、干系人地图、启动会 | 必选 |
| I 调研与诊断 | 摸清现状与差距 | 访谈、资料研读、数据分析、成熟度 / 差距评估 | 必选 |
| D 方案设计 | 形成目标方案 | 架构设计、方案设计、标准制定、优先级排序 | 必选 |
| V 验证与确认 | 确认方案可行 | 评审会、POC、管理层确认 | 可选 |
| L 落地与交付 | 交付成果并推动落地 | 实施指导、试点、培训、交付物定稿 | 可选 |
| O 运营与演进 | 持续运营与复盘 | 运营支持、价值度量、年度复盘 | 可选 |

**项目类型模板（Project Type Template）** 定义：主题 × 形态（主 / 次要专业域，决定加载的专业域 Agent 与 Skill）、生命周期模板（启用的元阶段及顺序、每阶段默认活动与质量门禁）、类型专属活动 `activities` 与阶段覆盖 `stage_overrides`、角色配置、交付物模板包、评测集。项目创建后可按合同范围裁剪（增删阶段、调整活动），裁剪结果随项目存档，不影响模板本身。

### 2.3 典型类型的生命周期示例

| 项目类型 | 启用阶段 | 关键交付物 | 特有能力 |
|---|---|---|---|
| 数智化转型顶层规划 | M → I → D → V → L | 诊断报告、顶层规划、路线图、汇报材料 | 成熟度评估、业务 / 技术架构、路线图 |
| 数据治理体系规划 | M → I → D → V | 数据现状评估、治理体系、数据标准、实施路线 | 数据资产盘点、DCMM 对标、标准设计 |
| DCMM / 成熟度评估 | M → I → V | 评估报告、评级结论、改进建议 | 标准对标评分、证据管理 |
| AI 场景规划与 POC | M → I → D → V | 场景清单、优先级矩阵、POC 方案与报告 | 场景识别、价值 / 可行性评估、POC 设计 |
| 业务流程重构 | M → I → D → L | 流程现状图、目标流程、智能化设计、试点复盘 | 流程拆解、APQC 对标、流程仿真 |
| IT 规划 / 企业架构 | M → I → D → V | IT 战略、架构蓝图、实施路线、选型建议 | EA 四架构、系统盘点、技术趋势 |
| 组织变革与培训 | M → I → D → L | 组织设计方案、人才规划、变革计划、培训体系 | 组织诊断、能力模型、变革就绪度 |
| 数字化 PMO / 驻场 | M → L → O | 项目计划、周报 / 月报、风险清单、验收报告 | 任务跟踪、风险管理、汇报自动化 |

### 2.4 典型用户旅程（以"数据治理体系规划"为例）

1. 顾问创建项目，选择类型「数据治理 × 规划咨询」，平台套用模板生成阶段计划、活动与交付物清单，顾问按合同裁剪。
2. 进入「调研与诊断」，AI 按 DAMA-DMBOK / DCMM 维度引导访谈，上传的系统清单与数据字典被解析为项目事实。
3. AI 生成数据管理能力评估草稿（含证据），顾问确认后形成差距清单。
4. 进入「方案设计」，基于差距生成治理体系框架、数据标准清单与实施路线草稿，顾问逐章修订。
5. 质量中心检查标准覆盖率与前后一致性；生成 Word / PPT 草稿供评审。
6. 评审确认后交付，阶段结论与差距清单沉淀为项目记忆，供后续「落地实施」类型项目直接引用。

---

## 3. 系统架构

### 3.1 总体架构（分层）

```
┌──────────────────────────────────────────────────────────────┐
│ 接入层   Web 工作台 │ 客户门户(可选) │ OpenAPI │ IDE/IM 插件(可选) │
├──────────────────────────────────────────────────────────────┤
│ 应用层   项目管理 │ 咨询工作台 │ 知识库 │ 交付物工厂            │
│          质量中心 │ 能力治理 │ 系统管理                        │
├──────────────────────────────────────────────────────────────┤
│ 智能层   编排引擎 │ Agent 运行时 │ Skill 加载器 │ 上下文管理     │
│          工具总线 │ 评测引擎                                     │
├──────────────────────────────────────────────────────────────┤
│ 能力层   Agent 库 │ Skill 库 │ 模板库 │ Prompt 库 │ 评测集       │
├──────────────────────────────────────────────────────────────┤
│ 知识层   方法论库 │ 案例库 │ 标杆库 │ 行业库 │ 项目记忆 │ 向量索引 │
├──────────────────────────────────────────────────────────────┤
│ 模型层   LLM 网关：多模型路由 / 降级 / 缓存 / 配额 / 计费        │
├──────────────────────────────────────────────────────────────┤
│ 基础层   PostgreSQL │ 对象存储 │ Redis │ 任务队列 │ 审计 │ 可观测  │
└──────────────────────────────────────────────────────────────┘
```

### 3.2 运行时架构

- **前端**：Next.js（App Router）+ TypeScript，SSE 流式渲染，离线草稿本地缓存。
- **后端**：模块化单体起步（Next.js Route Handlers 或独立 Node 服务），按领域划分模块，预留拆分为微服务的边界。
- **编排引擎**：项目状态机 + Agent 路由器 + Skill 执行器，统一调度。
- **异步 Worker**：报告生成、文档转换、向量化、评测任务等长耗时操作进入队列。
- **LLM 网关**：统一 OpenAI 兼容协议，屏蔽多家模型差异；负责路由、重试、降级、缓存、用量记录。

### 3.3 一次"咨询对话"的执行时序

```
用户提问
  → 服务端组装分层上下文（全局规范 + 阶段 + 能力摘要 + 项目记忆 + 近期对话）
  → 按项目类型与阶段路由（通用过程 Agent + 专业域 Agent）
  → Agent 决定调用的 Skill 与工具（检索/计算/模板/文件解析）
  → 流式返回结构化事件：token / 工具调用 / 评分建议 / 交付物草稿
  → 落库：消息 + 提取的结构化事实 + 评分草稿
  → 触发质量校验（一致性、完整性）
  → 可选：生成交付物（IR → 渲染 → 可编辑文件）
```

---

## 4. 功能模块设计

### 4.1 项目管理

| 功能 | 说明 |
|---|---|
| 项目档案 | 客户、行业、规模、干系人、系统清单、数据现状、核心痛点 |
| 类型与模板 | 选择主题 × 形态，套用生命周期模板（阶段 / 活动 / 门禁 / 交付物）并按主题域加载能力集，支持按合同裁剪与自定义阶段 |
| 阶段与里程碑 | 模板驱动的阶段状态机，自动推进、可回退、记录阶段时间线 |
| 任务与待办 | 顾问任务、客户待办，责任人、截止时间、关联交付物 |
| 资料中心 | 访谈记录、客户文件上传 → 解析 → 脱敏 → 索引 |
| 项目看板 | 进度、风险、交付物状态、质量评分、Token 消耗 |

### 4.2 咨询工作台（核心）

| 功能 | 说明 |
|---|---|
| 类型与阶段感知对话 | 自动识别项目类型、当前阶段与所选能力，仅加载相关方法论 |
| 引导式访谈 | 按维度提问、追问挖掘要点、实时生成结构化纪要 |
| 分析助手 | 评分建议（带证据）、差距识别、根因分析、标杆对比 |
| 结论看板 | 维度评分、雷达图、优势/短板清单，支持逐项确认/修正 |
| 历史对话 | 按阶段/能力检索、续聊、跨对话对比 |
| 快捷指令 | "生成报告""整理访谈""做差距分析"等一键触发 |

### 4.3 知识库

| 子库 | 内容 |
|---|---|
| 方法论库 | Agent/Skill 本体及其版本 |
| 案例库 | 脱敏后的历史项目、优秀交付物、专家批注 |
| 标杆库 | 行业成熟度基准、对标数据、典型指标 |
| 行业库 | 行业术语、监管要求、常见系统与数据特征 |
| 项目记忆 | 每个项目的结构化事实表、阶段结论、决策记录 |

检索方式：关键词 + 向量混合检索，**所有引用必须返回来源片段**。

### 4.4 交付物工厂

- **模板体系**：Word 报告、PPT、Excel 评估表、HTML 预览；支持多主题与企业 VI。
- **IR 中间表示**：所有交付物先生成结构化 JSON（章节/图表/指标/表格），再渲染。
- **生成流水线**：对话结论 → IR → 渲染 → 可编辑文件（docx/pptx/xlsx）。
- **单一事实源**：报告中的所有数字（评分、金额、百分比）从项目事实表取数，禁止模型自由生成。
- **人工回流**：顾问编辑后的文件可重新解析比对，记录修订供模板与 Skill 迭代。

### 4.5 质量中心

| 检查项 | 规则示例 |
|---|---|
| 评分一致性 | 同一维度在不同对话/报告中评分必须一致；修正需记录原因 |
| 证据完整性 | 每个评分至少挂 1 条证据（访谈/资料/数据），否则标记"待补证" |
| 交付物完整性 | 章节齐全、图表有数据、术语统一、目录与正文一致 |
| 数字对齐 | 摘要/正文/PPT 中的同一指标数值一致 |
| 顾问评审 | 在线批注、修订、定稿、版本对比 |

### 4.6 能力治理（Agent / Skill 管理）

- 在线创建与编辑，元数据经 JSON Schema 校验。
- 评审流：草稿 → 评审 → 灰度发布 → 正式发布，支持回滚。
- 评测：每个 Skill 配套评测用例集，发布前自动回归。
- 使用分析：调用量、采纳率、顾问修正率、平均耗时，驱动迭代。
- 类型模板治理：项目类型模板同样纳入版本、评审与评测；新类型上线需提供阶段定义、能力映射与端到端评测集。

### 4.7 系统管理

- 组织/租户/用户/角色（RBAC），项目级数据权限。
- 模型配置、配额与成本看板。
- 审计日志、数据导出与备份策略。

---

## 5. 智能体与能力体系

### 5.1 智能体矩阵：横向过程 × 纵向领域

```
主控 Agent（项目经理）
  ├─ 意图识别、项目类型 / 阶段路由、任务拆解、上下文传递、交付协调
  │
  ├─ 通用过程 Agent（横切，跨类型复用）
  │    ├─ 启动对齐 Agent：干系人地图、访谈提纲、立项材料
  │    ├─ 调研分析 Agent：资料研读、访谈纪要、现状与差距分析
  │    ├─ 评估评分 Agent：标准对标、评分与证据管理
  │    ├─ 方案设计 Agent：框架生成、方案成稿、优先级排序
  │    └─ 交付汇报 Agent：报告 / PPT / Excel 生成、评审修订
  │
  └─ 专业域 Agent（纵切，按项目主题加载）
       ├─ 转型战略 │ 数据治理 │ AI 应用 │ 业务流程
       ├─ IT 规划 / 企业架构 │ 组织变革 │ 安全合规
       └─ 职能域 / 行业专项（可扩展）
            └─ 原子 Skill × N（归属唯一专业域，标注适用阶段与项目类型）
```

通用过程 Agent 负责"咨询怎么做"，专业域 Agent 负责"这个领域的 know-how"；任一阶段的编排 = 通用过程能力 × 当前项目主题的专业域。新增一个咨询主题只需新增专业域 Agent 与 Skill，不必改动过程层。

### 5.2 Skill 元数据规范（草案）

```yaml
name: maturity-assessment
version: 1.0.0
domain: transformation-strategy  # 所属专业域（唯一）
stages: [investigate]            # 适用元阶段：mobilize/investigate/design/validate/deliver/operate
project_types: []                # 限定可用类型；留空表示该域内通用
description: 七维度 L1-L5 成熟度评估
inputs:                          # JSON Schema
  - name: 企业画像
    required: true
outputs:
  - name: 评分结果
    schema: assessment-result    # 引用标准 IR schema
tools: [knowledge_search, score_calculator, template_render]
quality_criteria:                # 可自动检查的质量标准
  - 每个维度评分必须附带证据
  - 评分与结论等级一致
eval_cases: eval/maturity/*.yaml # 评测用例
token_budget: 6000               # 单次执行提示词预算
```

正文结构：触发条件 → 前置条件 → 执行流程（输入/处理/输出）→ 分析框架 → 输出模板 → 降级策略 → 关联能力。

### 5.3 Agent 元数据规范（草案）

```yaml
name: data-governance-agent
type: agent
kind: domain                     # process（通用过程）| domain（专业域）
domain: data-governance          # 专业域标识；process 类留空
stages: [investigate, design, validate]
triggers: [数据治理, 数据标准, 数据质量, 主数据, DCMM]
skills: [data-asset-audit, dcmm-assessment, data-standard-design, governance-system-design]
tools: [knowledge_search, file_parse]
guardrails:
  - 不得在无证据情况下给出评分
  - 评分修正必须记录原因
handoff:                         # 交接给下一阶段的上下文
  - 评分结果
  - 差距清单
  - 数据资产清单
```

### 5.4 编排引擎

- **三级状态机**：阶段 → 活动 → 任务；每次状态变更写入时间线。
- **运行循环**：Plan（生成执行计划）→ Execute（调用 Skill/工具）→ Observe（校验结果）→ Reflect（必要时修正），每一步可被顾问中断或接管。
- **工具协议**：所有工具以 JSON Schema 声明入参/出参，在沙箱中执行，结果结构化回传。
- **失败处理**：重试 → 降级（如仅输出大纲）→ 标记"待补充"→ 人工接管。

### 5.5 上下文管理（分层预算）

| 层级 | 内容 | 预算策略 | 更新频率 |
|---|---|---|---|
| 全局 | 平台规范、输出格式、安全约束 | 固定，小 | 极低 |
| 类型 / 阶段 | 项目类型、阶段目标、活动、门禁、交付物要求 | 固定，中 | 阶段切换 |
| 能力 | Skill 执行摘要（≤ 2K 字），完整版按需加载 | 小 | 按需 |
| 项目 | 企业画像、阶段结论、关键事实、决策记录 | 中，结构化 | 实时 |
| 对话 | 近期消息 + 历史摘要 | 弹性 | 每轮 |

原则：**结构化记忆优先于原始对话，摘要优先于全文，按需加载优先于全量注入。**

### 5.6 工具集

| 工具 | 用途 |
|---|---|
| 文件解析 | pdf/docx/xlsx/pptx → 文本与结构化数据 |
| 知识检索 | 混合检索，返回带引用的结果 |
| 评分计算器 | 按标准模型计算加权得分、等级 |
| 模板渲染 | IR → docx/pptx/xlsx/html |
| 图表数据生成 | 雷达图、柱状图、矩阵等数据结构 |
| 网络搜索（可选） | 受控开关，仅用于公开信息补充 |

---

## 6. 数据模型（核心实体）

| 实体 | 说明 | 关键字段 |
|---|---|---|
| Tenant / User / Role | 租户、用户、角色 | id, name, permissions |
| Client | 客户企业 | 行业、规模、组织、系统清单 |
| Project | 咨询项目 | client_id, type_id, 当前阶段, 状态, 时间线 |
| ProjectType | 项目类型（主题 × 形态） | 主题, 形态, 模板引用, 状态 |
| LifecycleTemplate | 生命周期模板 | 启用阶段序列, 每阶段活动 / 门禁, 版本 |
| TemplateStage | 模板阶段配置（LifecycleTemplate.stages[] 内嵌，有序） | stage_key, required, default_activities, gates, expected_deliverables, handoff_outputs |
| StageDefinition | 阶段定义 | key, 目标, 默认活动, 交付物, 门禁 |
| CapabilityDomain | 专业域 | key, 名称, 关联 Agent / Skill |
| Stakeholder | 干系人 | 角色、立场、影响力、关注点 |
| ProjectStage | 阶段实例（来自模板，可裁剪） | template_stage_key, status, 门禁结果, 时间线 |
| Task | 任务 | 类型, 负责人, 截止, 关联交付物 |
| Document | 客户资料 | 类型, 解析状态, 脱敏状态 |
| Conversation / Message | 对话与消息 | 阶段, 能力, 模型, 消息序列 |
| Fact | 结构化事实（项目记忆） | 主体, 属性, 值, 来源, 置信度 |
| Assessment / AssessmentDimension | 评估与维度评分 | 维度, 分值, 等级, 证据, 修正记录 |
| Evidence | 证据 | 来源类型, 片段, 定位 |
| Artifact / ArtifactVersion | 交付物与版本 | 类型, IR, 渲染文件, 状态 |
| Template | 模板 | 类型, 主题, 版本 |
| Skill / SkillVersion | 能力与版本 | 元数据（domain / stages / project_types）, 正文, 评测结果, 状态 |
| Agent / AgentVersion | 智能体与版本 | 元数据, 技能列表, 状态 |
| EvalSuite / EvalCase / EvalRun | 评测集（类型级）/ 用例（Skill 级）/ 运行 | 输入, 期望要点, 评分 |
| UsageRecord / AuditLog | 用量与审计 | 模型, token, 成本, 操作 |

**实体关系图**

```mermaid
erDiagram
    %% ── 配置层：类型体系 ──
    CapabilityDomain ||--o{ Agent : "agent_ids（kind=domain）"
    CapabilityDomain ||--o{ Skill : "skill_ids（Skill.domain 唯一归属）"
    ProjectType }o--|| CapabilityDomain : "domain_id 主主题"
    ProjectType }o--o{ CapabilityDomain : "secondary_domain_ids"
    ProjectType }o--|| LifecycleTemplate : "lifecycle_template_id（绑定版本）"
    ProjectType }o--o{ Template : "deliverable_pack_ids"
    ProjectType }o--|| EvalSuite : "eval_suite_id"
    LifecycleTemplate ||--o{ TemplateStage : "stages[]（有序）"
    TemplateStage }o--|| StageDefinition : "stage_key"
    Skill }o--o{ StageDefinition : "stages 适用阶段"

    %% ── 评测层 ──
    EvalSuite ||--o{ EvalCase : ""
    EvalCase ||--o{ EvalRun : ""
    Agent ||--o{ Skill : "skills[]"

    %% ── 运行层：项目实例 ──
    ProjectType ||--o{ Project : "实例化"
    Project ||--o{ ProjectStage : "按模板生成（含配置快照）"
    ProjectStage }o--|| StageDefinition : "template_stage_key"
    ProjectStage }o--|| TemplateStage : "快照自（gates / required）"
    Project ||--o{ Task : ""
    ProjectStage ||--o{ Conversation : ""
    Project ||--o{ Assessment : ""
    Assessment ||--o{ Evidence : ""
    Project ||--o{ Artifact : ""
    Artifact }o--|| Template : "template_id"
```

> `TemplateStage` 不是独立表，而是 `LifecycleTemplate.stages[]` 的内嵌元素；项目创建时 `ProjectStage` 对其 `required` / `gates` / `expected_deliverables` 做快照，模板后续升级不影响在途项目。

**关键关系**：
- **配置层**：CapabilityDomain 1:N Agent / Skill；ProjectType N:1 CapabilityDomain（主主题）、N:M CapabilityDomain（次要主题）、N:1 LifecycleTemplate（绑定版本）、N:M Template（交付物包）、N:1 EvalSuite；LifecycleTemplate 1:N TemplateStage（内嵌有序）；TemplateStage N:1 StageDefinition；Skill N:M StageDefinition（适用阶段）。
- **运行层**：ProjectType 1:N Project；Project 1:N ProjectStage 1:N Task；ProjectStage N:1 StageDefinition（配置快照自 TemplateStage）；Conversation N:1 ProjectStage；Assessment N:1 Project 并关联 Evidence[]；Artifact N:1 Project、N:1 Template，引用 Assessment / Fact 作为数据源（单一事实源）。
- **评测层**：EvalSuite 1:N EvalCase 1:N EvalRun；SkillVersion 与 EvalRun 关联。

### 6.1 类型体系四个核心实体定义

四个实体共同回答"这是什么项目、按什么流程走、每一步做什么、用哪些能力"：

| 实体 | 维度 | 回答的问题 |
|---|---|---|
| CapabilityDomain | 纵向 · 专业领域 | 这个项目涉及哪些 know-how？用哪些专业域 Agent 与 Skill？ |
| ProjectType | 主题 × 形态 | 这是哪一类项目？默认范围、角色、交付物是什么？ |
| LifecycleTemplate | 横向 · 流程 | 项目按哪些阶段推进？哪些可裁剪？门禁是什么？ |
| StageDefinition | 元阶段 | 每个阶段的目标、活动、交接物是什么？ |

四者均为**配置数据**（带版本、状态、审计），变更不需要发版。

#### 6.1.1 CapabilityDomain（专业域）

| 字段 | 类型 | 说明 |
|---|---|---|
| id | string (slug) | 如 `data-governance`，全局唯一、不可变 |
| name / name_en | string | 中文名 / 英文名 |
| description | text | 领域范围与边界说明 |
| reference_frameworks | string[] | 参考框架，如 `["DAMA-DMBOK", "DCMM"]` |
| agent_ids | string[] | 归属该域的专业域 Agent（kind = domain） |
| skill_ids | string[] | 归属该域的 Skill（由 Skill.domain 反向推导，冗余索引） |
| knowledge_tags | string[] | 知识库检索标签，用于按域过滤 |
| icon / sort_order | string / int | 展示用 |
| status | enum | draft / active / deprecated |
| version | semver | 版本 |

约束：每个 Skill 的 `domain` 必须指向一个 active 的 CapabilityDomain（唯一归属）；专业域之间不互相嵌套，跨域组合通过 ProjectType 的 `secondary_domain_ids` 与阶段配置完成。

#### 6.1.2 ProjectType（项目类型）

| 字段 | 类型 | 说明 |
|---|---|---|
| id | string (slug) | 如 `data-governance-planning` |
| name | string | 如「数据治理体系规划」 |
| domain_id | ref → CapabilityDomain | 主主题（唯一） |
| secondary_domain_ids | ref[] | 次要主题，如「AI 场景规划」可关联「转型战略」 |
| engagement_model | enum | `planning` 规划咨询 / `assessment` 诊断评估 / `implementation` 设计实施 / `accompany` 陪伴运营 / `presales` 售前支持 / `training` 培训赋能 |
| lifecycle_template_id | ref → LifecycleTemplate | 使用的生命周期模板（绑定具体版本） |
| typical_scope | text | 典型合同范围描述，供项目裁剪时参考 |
| stage_overrides | object | 可选，按 stage_key 覆盖模板的 default_activities / gates / expected_deliverables |
| activities | object | 可选，类型专属的领域活动定义 `{name, process_agent, skill_hints}`，供 stage_overrides 引用；通用活动直接引用 StageDefinition.default_activities |
| default_roles | object[] | 默认角色配置，如 `[{role: 项目经理, count: 1}, {role: 顾问, count: 2}]` |
| deliverable_pack_ids | ref[] → Template | 默认交付物模板包 |
| eval_suite_id | ref → EvalSuite | 该类型的端到端评测集 |
| status / version | enum / semver | draft / active / deprecated |

约束：`domain_id + engagement_model` 在同一 version 内唯一；发布前必须绑定 eval_suite 且评测通过。

#### 6.1.3 LifecycleTemplate（生命周期模板）

| 字段 | 类型 | 说明 |
|---|---|---|
| id | string (slug) | 如 `planning-lifecycle`、`assessment-lifecycle` |
| name | string | 如「规划咨询型生命周期」 |
| version | semver | ProjectType 绑定具体版本，升级需显式操作 |
| stages | object[] | 有序阶段配置，结构见下表 |
| parallel_groups | string[][] | 允许并行的阶段组，如 `[["validate", "deliver"]]`；为空表示串行 |
| entry_criteria | text | 模板级进入条件 |
| exit_criteria | text | 模板级退出 / 结项条件 |
| status | enum | draft / active / deprecated |

`stages[]` 元素结构：

| 字段 | 类型 | 说明 |
|---|---|---|
| stage_key | ref → StageDefinition.key | 引用的阶段定义 |
| required | bool | 是否不可裁剪（M / I / D 默认 true） |
| default_activities | ref[] | 默认启用的活动 key，须能在该阶段 StageDefinition.default_activities 中解析（模板与类型无关，不引用类型专属活动）；ProjectType 可经 stage_overrides 覆盖，覆盖后的清单在 StageDefinition.default_activities ∪ ProjectType.activities 中解析（见 6.1.5） |
| gates | object[] | 门禁规则：`{rule, severity: block \| warn, checker}` |
| expected_deliverables | string[] | 预期交付物类型 |
| handoff_outputs | string[] | 交接给下一阶段的上下文键，如 `["assessment", "gap_list"]` |

约束：阶段顺序必须满足 StageDefinition 的 `allowed_predecessors`；一个模板可服务多个 ProjectType（如多个规划类项目共用 `planning-lifecycle`）。

#### 6.1.4 StageDefinition（阶段定义）

| 字段 | 类型 | 说明 |
|---|---|---|
| key | enum | `mobilize` 启动对齐 / `investigate` 调研诊断 / `design` 方案设计 / `validate` 验证确认 / `deliver` 落地交付 / `operate` 运营演进 |
| name | string | 中文名 |
| purpose | text | 阶段目标 |
| default_activities | object[] | 活动定义 `{key, name, process_agent, skill_hints[]}`，`process_agent` 指向通用过程 Agent |
| default_gates | object[] | 默认门禁规则 |
| default_deliverables | string[] | 默认交付物类型 |
| entry_criteria / exit_criteria | text | 进入 / 退出条件 |
| optional_by_default | bool | 默认是否可裁剪（V / L / O 为 true） |
| allowed_predecessors | string[] | 合法前置阶段，用于校验模板顺序 |
| handoff_schema | object | 交接上下文的结构定义（字段 + 类型） |
| status / version | enum / semver | 平台内置配置，随版本发布 |

#### 6.1.5 配置示例（完整文件）

「数据治理体系规划」类型的完整配置以 YAML 文件维护在仓库中，四个实体分文件维护（CapabilityDomain 每个域一个文件）：

| 实体 | 文件 | 内容 |
|---|---|---|
| CapabilityDomain | `platform/capabilities/project-types/domains/data-governance.yaml` | 专业域定义、参考框架、关联 Agent / Skill、知识标签 |
| CapabilityDomain | `platform/capabilities/project-types/domains/transformation-strategy.yaml` | 次要主题「转型战略」的最小定义（ProjectType.secondary_domain_ids 引用） |
| ProjectType | `platform/capabilities/project-types/data-governance-planning.yaml` | 主题 × 形态、模板绑定、类型专属活动 `activities`、阶段覆盖 `stage_overrides`、典型范围、角色、交付物包、评测集 |
| LifecycleTemplate | `platform/capabilities/project-types/lifecycles/planning-lifecycle.yaml` | 五个阶段（M → I → D → V → L）的默认活动、门禁、交付物、交接上下文 |
| StageDefinition | `platform/capabilities/project-types/stages/stage-definitions.yaml` | 六个元阶段的平台内置定义，含通用活动与 `process_agent` 映射 |

**加载规则**（由 `platform/packages/core/src/config-loader/` 的 `loadRegistry(rootDir)` 实现，服务启动时执行并返回已通过校验的 `Registry`）：

1. 加载顺序：stages（元阶段）→ domains（专业域）→ lifecycles（引用阶段 key）→ project-types（引用域与模板）。
2. 结构校验：字段类型与枚举（`engagement_model`、`status`、门禁 `severity`）必须合法；`id` 及 `id@version` 不得重复。
3. 引用解析：`stage_key` 须在 StageDefinition 中存在；`domain_id` / `secondary_domain_ids` 须指向已加载的 CapabilityDomain；`lifecycle_template_id` 的 `id@version` 须精确匹配；`stage_overrides` 的 key 须是所绑定模板中的阶段。
4. 阶段顺序：模板 `stages[]` 须满足各阶段的 `allowed_predecessors`（为空表示须为首阶段）。
5. 活动解析：模板 `default_activities` 与类型无关，只能引用 **StageDefinition.default_activities**；`stage_overrides[].default_activities` 覆盖后可在 **StageDefinition.default_activities ∪ ProjectType.activities** 中解析——领域活动（如 DCMM 评估）因此不必污染通用元阶段定义。运行期通过 `resolveActivities(registry, projectType, stageKey)` 取得某阶段的生效活动清单。
6. Skill 引用：`ProjectType.activities[*].skill_hints` 须在主 / 次要主题域的 `skill_ids` 内。

任一问题即拒绝加载；所有问题以结构化 `ConfigIssue {code, file, path, message}` 聚合在 `ConfigLoadError.issues` 中一次性报告（问题码：`MISSING_FILE / YAML_PARSE / SCHEMA / DUPLICATE_ID / UNKNOWN_STAGE / LIFECYCLE_REF / DOMAIN_REF / OVERRIDE_STAGE / UNKNOWN_ACTIVITY / SKILL_REF / STAGE_ORDER`）。加载器测试以上述配置集为基线，并对每个问题码构造回归用例。

#### 6.1.6 实例化流程

```
创建项目
  → 选择 ProjectType（主题 × 形态）
  → 读取其 lifecycle_template_id 对应版本的 LifecycleTemplate
  → 按 stages[] 顺序生成 ProjectStage 实例（记录 template_stage_key、required、gates 快照）
  → 逐阶段应用 stage_overrides，解析生效活动清单（StageDefinition.default_activities ∪ ProjectType.activities）+ default_roles + deliverable_pack 生成初始任务与交付物清单
  → 顾问按合同裁剪（required = true 的阶段不可删除；其他增删均记录原因）
  → 运行期：ProjectStage.status 由编排引擎推进，门禁结果写回实例
```

快照原则：项目创建时对模板配置做快照，模板后续升级不影响在途项目；新项目使用新版本。

---

## 7. 交付物工厂（IR 设计）

### 7.1 报告 IR 示例

```json
{
  "type": "report",
  "template": "diagnosis-report",
  "title": "XX企业数智化成熟度评估报告",
  "theme": "corporate-blue",
  "meta": { "client": "XX集团", "date": "2026-12", "confidential": true },
  "sections": [
    { "id": "summary", "title": "执行摘要", "blocks": [
      { "type": "paragraph", "source": "llm", "content": "..." },
      { "type": "metrics", "source": "assessment", "ref": "overall" }
    ]},
    { "id": "radar", "title": "维度评分", "blocks": [
      { "type": "chart", "chart": "radar", "source": "assessment", "ref": "dimensions" }
    ]}
  ]
}
```

`source` 字段区分内容来源：`llm`（生成文本，需评审）、`assessment`/`fact`（结构化事实，禁止模型改写）、`template`（固定文本）。

### 7.2 PPT IR 要点

- 幻灯片类型：封面、目录、指标卡、金字塔、雷达、矩阵、路线图、总结等。
- 每页 = 类型 + 内容 + 章节 + 主题参数，渲染器按类型套版式。
- 导出为**可编辑** pptx（原生形状与文本框），而非图片。

### 7.3 渲染管线

```
IR → 校验（schema + 数字对齐）→ 模板引擎 → docx / pptx / xlsx / html → 人工编辑 → 回流比对
```

---

## 8. 知识库与 RAG

- **入库流程**：上传 → 格式解析 → 清洗 → 脱敏 → 分块 → 向量化 → 建索引（关键词 + 向量）。
- **检索策略**：混合检索 + 重排序；按租户/项目做权限过滤；返回来源片段与定位。
- **项目记忆**：优先使用结构化 Fact 表；对话摘要作为补充；原始消息仅作溯源。
- **组织方式**：方法论、标准、案例、标杆均按专业域打标，支持跨类型检索与按类型过滤。
- **知识更新**：案例与交付物定稿后，经脱敏与评审进入案例库。

---

## 9. 质量保证与评测

| 层级 | 机制 |
|---|---|
| 输出级 | 评分一致性检查、证据完整性检查、交付物 Lint（结构/术语/数字） |
| Skill 级 | 每个 Skill 配评测集（输入、期望要点、rubric），发布前自动回归 |
| Agent 级 / 类型级 | 端到端场景测试：给定项目画像与类型模板，验证阶段产出是否齐全、门禁是否通过 |
| 平台级 | 在线指标：采纳率、修正率、平均时长、成本/项目、顾问满意度 |

评测结果与 SkillVersion 绑定，作为发布门禁的一部分。

---

## 10. 安全与合规

- **权限**：RBAC + 租户隔离 + 项目级数据权限。
- **数据脱敏**：客户名、人名、金额等可配置脱敏规则，入库前处理。
- **私有化**：支持本地模型或内网网关；数据与文档不出域。
- **审计溯源**：每次生成记录模型、Prompt 版本、Skill 版本、引用证据。
- **保密标识**：导出文件自动添加保密等级与水印（可选）。
- **接口安全**：统一鉴权、速率限制、写操作审计。

---

## 11. 技术选型

| 层 | 选型 | 说明 |
|---|---|---|
| 前端 | Next.js 15 + TypeScript + Tailwind + shadcn/ui | App Router，SSE 流式，组件化 |
| 状态管理 | TanStack Query + Zustand | 服务端状态与本地状态分离 |
| 状态机 | XState 或自研轻量状态机 | 阶段—活动—任务三级 |
| 后端 | Node.js（Next.js Route Handlers 起步，可演进 NestJS） | 模块化单体，领域边界清晰 |
| 数据库 | PostgreSQL + Prisma | 结构化数据；pgvector 做向量检索 |
| 缓存/队列 | Redis + BullMQ | 异步任务、限流、会话 |
| 文档处理 | docx / pptxgenjs / exceljs；解析用 unpdf、mammoth 等 | 可编辑导出 |
| LLM 网关 | 自研 OpenAI 兼容网关或 LiteLLM | 多模型路由、降级、用量统计 |
| 可观测 | OpenTelemetry + 自建用量看板 | 链路、token、成本、延迟 |
| 测试 | Vitest（单元）+ Playwright（E2E）+ 自建 Skill 评测框架 | 三层测试 |
| 部署 | Docker Compose（私有化）/ Kubernetes（规模化） | 一键交付 |

---

## 12. 非功能需求

| 维度 | 要求 |
|---|---|
| 性能 | 首 token ≤ 2s（P95）；报告生成进入异步队列并显示进度 |
| 可用性 | 核心对话链路 99.5%；队列任务失败可重试 |
| 可维护 | Skill/Agent 热更新无需发版；模板与代码解耦 |
| 兼容 | Chrome/Edge 最新两个大版本；中英文界面 |
| 成本 | 每项目 Token 成本可观测、可预算、可告警 |
| 数据 | 项目数据可导出、可备份、可按合同销毁 |

---

## 13. 建设路线图

### M1 · 核心闭环
**范围**：项目管理（档案 / 类型模板 / 阶段 / 任务 / 资料）+ 工作台对话（类型与阶段感知、能力聚焦、流式）+ Skill/Agent 加载 + 基础交付物（Markdown/Word）+ 登录与项目权限 + 用量记录。内置 3 个类型模板验证机制：**转型顶层规划、数据治理体系规划、成熟度 / DCMM 评估**。
**验收**：三类项目各自跑通"建档 → 调研 → 评分 / 方案 → 报告"全流程；新增第 4 个类型无需改代码。

### M2 · 专业化交付
**范围**：知识库与 RAG（案例 / 标杆 / 行业）+ 交付物工厂（可编辑 PPT/Excel）+ 质量中心（一致性 / 完整性 / 数字对齐）+ 顾问评审流 + Skill 评测框架 + 成本看板 + 类型模板库扩展（AI 场景规划、业务流程重构、IT 规划 / EA、组织变革）。
**验收**：交付物一次可用率达到约定阈值；评分一致性问题可自动拦截。

### M3 · 规模化与编排
**范围**：多 Agent 深度编排（Plan-Execute-Observe-Reflect）+ 能力市场（发布/灰度/回滚）+ 客户门户 + 私有化部署包 + 多租户。
**验收**：多项目并行稳定运行；私有化环境一键部署。

### M4 · 运营与自进化
**范围**：案例回流与脱敏入库、Skill 基于使用数据迭代、行业模板包、价值度量看板。
**验收**：形成"使用 → 反馈 → 迭代"的闭环，能力数量与质量持续增长。

---

## 14. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 模型幻觉导致评分失真 | 交付质量与信誉 | 评分必须挂证据；结构化事实源；顾问确认门禁 |
| 提示词过载导致成本高、效果差 | 成本与准确性 | 分层上下文与预算；Skill 摘要 + 按需加载 |
| 客户数据泄露 | 合规风险 | 脱敏、RBAC、私有化部署、审计日志 |
| Skill 质量漂移 | 能力退化 | 版本化、评测集回归、灰度发布 |
| 顾问不信任 AI 产出 | 采纳率低 | 证据可溯、可修正、修正记录反哺迭代 |
| 项目记忆丢失或冲突 | 上下文错误 | 结构化 Fact 表 + 冲突检测 + 来源时间戳 |
| 项目类型扩张导致能力碎片化 | 维护成本上升、质量参差 | 过程层与专业域解耦；Skill 归属唯一专业域；类型模板必须复用已有 Skill 并通过端到端评测 |

---

## 15. 附录：目录结构建议

```
platform/
├── apps/web/                 # Next.js 工作台
├── apps/api/                 # 后端服务（可与 web 合并起步）
├── packages/
│   ├── core/                 # 领域模型、状态机、编排引擎
│   │   └── config-loader/    # 类型体系配置加载器：YAML 解析、引用校验、活动解析（见 6.1.5）
│   ├── ir/                   # 交付物 IR schema 与校验
│   ├── renderers/            # docx/pptx/xlsx/html 渲染器
│   ├── llm-gateway/          # 模型网关
│   └── eval/                 # Skill 评测框架
├── capabilities/
│   ├── agents/
│   │   ├── process/          # 通用过程 Agent（启动 / 调研 / 评估 / 设计 / 交付）
│   │   └── domains/          # 专业域 Agent（转型战略 / 数据治理 / AI / …）
│   ├── skills/
│   │   ├── _shared/          # 跨领域通用 Skill
│   │   └── domains/          # 按专业域分目录的 Skill
│   ├── project-types/        # 项目类型模板（主题 × 形态 → 生命周期 / 交付物 / 门禁）
│   │   ├── domains/          # CapabilityDomain 定义
│   │   ├── lifecycles/       # LifecycleTemplate 定义
│   │   ├── stages/           # StageDefinition 定义（平台内置）
│   │   └── *.yaml            # ProjectType 定义
│   ├── templates/            # 交付物模板（按类型打包）
│   └── evals/                # 评测用例（Skill 级 + 类型端到端）
├── knowledge/                # 方法论/案例/标杆/行业（入库源）
├── infra/                    # Docker / K8s / 部署脚本
└── docs/                     # 方案与规范
```
