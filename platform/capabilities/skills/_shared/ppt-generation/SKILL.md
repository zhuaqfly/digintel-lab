---
name: 咨询汇报PPT生成
version: 2.0.0
domain: shared
description: >
  将数智化咨询报告转化为专业 PPT 演示文稿。平台内按 DeckIR 页型规划「内容大纲 + 页面规划表」并导出可编辑 PPTX；
  外部编码 Agent 可调用 anthropics/skills 的 pptx 工具技能（pptxgenjs 结构化 deck + OOXML 校验 / 缩略图 QA）精修，
  dashi-ppt-skill 网页编辑器为备选路径。
author: digintel-lab
homepage: https://github.com/anthropics/skills/tree/main/skills/pptx
license: Apache-2.0
tags: [PPT, 演示文稿, 报告交付, PPTX]
depends_on:
  - name: anthropics-skills/pptx
    type: vendored
    path: capabilities/vendor/anthropics-skills/pptx
    description: pptxgenjs 结构化生成、主题换肤、validate.py 校验与 thumbnail.py 缩略图 QA（外部编码 Agent 使用）
  - name: dashi-ppt-skill
    type: npm
    install: npx dashi-ppt-skill@latest
    description: 备选路径，提供网页版 PPT 编辑器与 PPTX / PDF 导出
inputs:
  - name: 咨询报告内容
    required: true
    description: 来自 consulting-workflow agent 或单个 skill 输出的 markdown 报告
  - name: PPT需求
    required: false
    description: 页数限制、受众、风格偏好等
outputs:
  - name: PPT内容大纲与页面规划表
    format: markdown
    description: 每页的观点标题、要点、版式类型、主题建议
  - name: PPT演示文稿
    format: pptx
    description: 可在 PowerPoint 中编辑的 .pptx 文件（平台内导出或外部路径生成）
---

# 咨询汇报PPT生成

## 触发条件
当需要将咨询报告转化为 PPT 演示文稿时激活。典型场景：咨询交付物准备、项目汇报、管理层汇报。

## 执行路径（按运行环境选择）

| 环境 | 路径 | 产物 |
|------|------|------|
| 平台内 Agent（无 Shell） | 按下文规则产出「PPT 内容大纲 + 页面规划表」；报告 markdown 由平台按 DeckIR 页型导出 | 规划表 + .pptx |
| 外部编码 Agent（有 Shell） | 读取 `capabilities/vendor/anthropics-skills/pptx/SKILL.md`，用 pptxgenjs 结构化生成，再校验与缩略图 QA | .pptx + 缩略图 |
| 网页编辑（可选） | `npx dashi-ppt-skill@latest`（国内 `--registry=https://registry.npmmirror.com`）生成 HTML 编辑器，`npm --prefix <项目目录> run export:pptx -- <输出.pptx>` | .pptx + HTML |

### 平台内路径要点
- 平台导出页型（DeckIR）：`cover` 封面、`agenda` 目录、`bullets` 要点页、`metrics` 指标页、`table` 表格页、`roadmap` 路线图页、`closing` 结尾；报告 markdown 自动映射为「章节 → 要点页 / 表格页」。
- 章节标题写成观点式结论（直接成为页标题）；每章要点 3–6 条，单条不超过 160 字，避免长段落。
- 评分、差距、投资等数据一律用 markdown 表格承载（表头 + 行），不要埋在段落里；没有素材的图表用表格替代。
- 版式指令（如「版式: metrics」）只写在页面规划表中，不要混入报告正文。

### 外部路径：anthropics pptx 工具技能
1. 读取 `capabilities/vendor/anthropics-skills/pptx/SKILL.md`，按「内容 → 设计 → 代码 → 验证」工作流组织结构化 deck（theme → 调色板 → 字体 → 版式 → 各页内容）。
2. 用 pptxgenjs（Node.js 20+）实现，工程要点：
   - `addText()` 必须设置 `isTextBox: true` 或指定 placeholder，否则文本框缺少 `<a:bodyPr>`，PowerPoint 会提示修复。
   - 颜色用不带 `#` 的十六进制，统一引用主题常量；需要换肤时用 `scripts/apply_theme.js` 后处理，不要逐页改色。
   - 字体只用安全字体：英文 Aptos / Arial / Calibri / Helvetica / Verdana / Georgia / Trebuchet MS，中文 微软雅黑 / 思源黑体 / 苹方；粗体用字重属性而不是字体名。
   - 每页一个视觉中心；标题 28–36pt，正文 12–18pt，注释 10–12pt；图表避免 3D 效果，数据必须有来源脚注。
3. 文件校验：`python scripts/office/validate.py <file.pptx>`（OOXML schema）；修订已有文件用 `scripts/add_slide.py`、`scripts/clean.py`，提取文本用 `scripts/slide_text.py`。
4. 视觉 QA：`python scripts/thumbnail.py <file.pptx>`（需 LibreOffice + Poppler）生成缩略图网格，逐页检查溢出、重叠、截断、空白区域。
5. 依赖：`npm i pptxgenjs`；Python 包按 vendor 目录 README 安装；LibreOffice / Poppler 缺失时跳过缩略图，仅做 validate。

## 内容映射黄金规则（必须遵守）

**规则 1：数据完整性优先于版式美观**
- 报告有 7 个维度而模板只有 4 个槽位 → 换用能容纳 7 项的版式，或拆成 2 页；绝不截断数据。

**规则 2：每个数据必须可追溯**
- 关键数字标注「数据来源: {机构}{时间}{报告名}」；Agent 计算得出的评分必须注明计算方法。

**规则 3：图表数据必须有逻辑依据**
- 散点 / 气泡图的 x、y 轴要说明含义（如 0–100 分）与每个点的评分依据；数据点应分布在多个象限，不得凭空编造。

**规则 4：同一数据跨页一致**
- 摘要页综合评分 3.14，详情页也必须是 3.14；总分必须与分项加权计算结果一致。

**规则 5：术语首次出现时解释**
- L3 → 「L3（指标穿透级）: 统一指标，多层下钻」；POC → 「POC（概念验证）: 小范围验证 AI 场景效果」。

**规则 6：页面标题必须有观点输出（最关键）**
- 标题不是章节名，而是该页的核心结论：❌「差距分析」→ ✅「11 项差距，P0 三项阻塞转型」；❌「转型路线图」→ ✅「三阶段 3.2 亿，筑基→跃升→引领」。

**规则 7：页面头部结构统一**
- 内容页使用「章节编号 + 观点标题」：`head: {no:"01", en:"English Title", cn:"中文观点标题"}`；编号连续不跳号；封面与结尾不编号；同一份 PPT 不混用 badge/kicker 与 head 格式。

**规则 8：避免空内容区域**
- 版式有 media 槽位但没有图片素材 → 换用无 media 的版式；每个区域都要有内容。

## 报告 → PPT 页面映射

| 报告章节 | 页面类型 | 版式（dashi / DeckIR） | 说明 |
|---------|---------|----------------------|------|
| 报告标题 + 企业信息 | 封面 | cover / cover | 标题 + 副标题 + 日期 + 保密级别 |
| 报告目录 | 目录页 | toc / agenda | 各章节标题完整列出 |
| 执行摘要 | 指标页 | metrics / metrics | 核心结论 3–5 点，每点有数据支撑 |
| 成熟度评估总览 | 对比页 | comparison / metrics | 当前 vs 目标，含计算方法 |
| 七维度评分 | 数据页 | data / table、trend | 必须显示全部 7 项，槽位不足则拆页 |
| 成熟度雷达图 | 趋势页 | trend / table | 七维度数据；无图表能力时用表格 + 文字 |
| AI 就绪度评分 | 对比页 | comparison / metrics | 四维度评分 + 就绪级别 + 阻塞点 |
| 标杆企业对标 | 对比页 | comparison / table | 每家 3 项：举措、成效、借鉴点 |
| 数据资产盘点 | 指标页 | metrics / metrics | 资产数量 + 质量评分 + 断点清单 |
| 差距分析 | 风险页 | risk / table | P0–P3 差距清单，含闭合建议 |
| 差距闭合路线图 | 流程页 | process / roadmap | 三阶段时间轴 + 里程碑 |
| 投资 ROI | 指标页 | metrics / metrics | 分阶段投资 + 收益 + ROI + 回收期 |
| 风险评估 | 矩阵页 | matrix / table | 风险 × 概率 × 影响 + 应对措施 |
| 综合建议 | 流程页 | process / roadmap | 三阶段路线图 + 预期成效 |
| 结尾页 | 结尾 | ending / closing | 致谢 + 联系方式 + 信息来源 |

## 主题选择指南

| 咨询场景 | 推荐主题 | 理由 |
|---------|---------|------|
| 央国企 / 政府 | 深蓝杂志 | 稳重、专业 |
| 制造业 / 工业 | 轻拟态 | 清晰、务实 |
| 金融 / 咨询 | 黑金实验 | 高端、商务 |
| 互联网 / 科技 | 炫光紫绿 | 现代、科技感 |
| 通用场景 | 玻璃糖果 | 简洁、亲和 |

## 设计准则（来自 anthropics pptx）
- 一页一观点：标题是结论，正文是支撑证据；先给答案再给依据。
- 版式多样：连续页面不要同一版式；每页只保留一个视觉焦点。
- 避免「AI 味」：标题下划线 / 色条、每页重复的装饰图标、无信息量的大字与色块。
- 留白均衡：内容与留白约各半；正文行宽不超过约 10 个汉字 / 6 个单词一组，避免整页长句。
- 配色：一个主色 + 一个强调色 + 中性色，强调色只用于关键数字与结论。

## 质量检查（不可跳过）
1. **内容 QA**：数据完整（维度不缺项）、跨页一致、来源标注、术语解释、页数满足约束并说明取舍逻辑。
2. **文件 QA**（外部路径）：`validate.py` 通过；用 `slide_text.py` 抽取文本核对无截断。
3. **视觉 QA**（外部路径）：缩略图逐页检查溢出、重叠、截断、空白区域；不通过则调整后重新生成。

## 输出模板：PPT 内容大纲 + 页面规划表

```
第1页 - 封面 | cover
  标题: {企业名称} 数智化转型咨询报告 | 副标题: {咨询范围} | {日期}
第2页 - 目录 | toc
  内容: 报告各章节
第3页 - 执行摘要 | metrics
  核心结论: {1-3句话} | 关键发现: {3-5个要点} | 建议优先行动: {3条}
第4页 - 成熟度评估 | metrics + comparison
  当前等级: L{X} | 综合得分: {X.X}/5.0（计算方法: {算术平均 / 加权及权重}）| 七维度评分: {表格}
第5页 - 成熟度雷达图 | trend
  数据: {七维度评分}
第6页 - AI就绪度诊断 | metrics
  综合就绪度: {级别} | 四维度评分: {表格} | 关键阻塞点: {列表}
第7页 - 差距分析 | risk
  P0 / P1 差距: {列表}
第8页 - 数据资产盘点 | metrics
  资产总数: {N}项 | 质量评分: {X.X}/5.0 | 高价值资产: {列表}
第9页 - 综合建议与路线图 | process
  第一阶段({时间}): {要点} | 第二阶段 | 第三阶段
第10页 - 结尾 | ending
```

## 降级策略
- 平台内无结构化 IR → 输出 markdown 大纲与页面规划表，由用户自行制作。
- dashi-ppt-skill 未安装或导出失败（无 Chrome）→ 走 pptxgenjs 路径，或仅输出 HTML / 大纲。
- 外部路径缺少 LibreOffice / Poppler → 跳过缩略图 QA，仅做 validate。
- 报告内容不足 → 基于已有内容生成精简版（封面 + 摘要 + 核心结论 + 结尾）。

## 关联 Skill
- 上游：`consulting-workflow`（Agent，完整咨询报告）、`maturity-assessment` / `dcmm-assessment` / `readiness-diagnosis` 等专项报告。
- 工具层：`capabilities/vendor/anthropics-skills/pptx`（Apache-2.0）；`dashi-ppt-skill`（备选）。
- 配套交付：`docx-report-generation`（Word 报告）、`xlsx-report-generation`（Excel 评估表）。
