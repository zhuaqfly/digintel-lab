---
name: 咨询报告Word文档生成
version: 1.0.0
domain: shared
description: >
  将咨询报告 markdown 转化为正式 Word（.docx）交付物。平台内按 DeliverableIR 结构撰写报告并导出带标题层级、列表、表格与参考资料的 Word；
  外部编码 Agent 可调用 anthropics/skills 的 docx 工具技能（docx-js 工程要点、OOXML 校验、修订 / 批注 / 合并 run 脚本）排版或精修。
author: digintel-lab
homepage: https://github.com/anthropics/skills/tree/main/skills/docx
license: Apache-2.0
tags: [Word, 报告交付, DOCX, 文档排版]
depends_on:
  - name: anthropics-skills/docx
    type: vendored
    path: capabilities/vendor/anthropics-skills/docx
    description: docx-js 创建要点、validate.py 校验、merge_runs / comment / accept_changes 脚本（外部编码 Agent 使用）
inputs:
  - name: 咨询报告内容
    required: true
    description: 来自专业 Agent 或 consulting-workflow 的 markdown 报告
  - name: 报告元信息
    required: false
    description: 客户、项目、阶段、作者、日期、保密级别（用于封面与页眉）
outputs:
  - name: Word报告
    format: docx
    description: 带封面、标题层级、列表、表格、参考资料的 .docx 文件
---

# 咨询报告Word文档生成

## 触发条件
当需要把咨询报告交付为 Word 文档时激活：正式评估报告、诊断报告、方案书、Word 版执行摘要。PPT 用 `ppt-generation`，评估表用 `xlsx-report-generation`。

## 执行路径

| 环境 | 路径 | 产物 |
|------|------|------|
| 平台内 Agent（无 Shell） | 按「报告结构规范」撰写 markdown，平台解析为 DeliverableIR 后导出 Word（A4、标题 1–4 级、项目符号、表格、参考资料） | .docx |
| 外部编码 Agent（有 Shell） | 读取 `capabilities/vendor/anthropics-skills/docx/SKILL.md`：新建用 docx-js；编辑既有文件走「解包 → 改 document.xml → 重打包 → validate」 | .docx |

## 报告结构规范（平台内撰写 markdown 时遵守）
- 标题层级即章节层级：`#` 报告题、`##` 章、`###` 节、`####` 小节，不跳级。
- 每章开头一段「本章结论」，再用要点（`-`）和表格展开；单条要点不超过 160 字。
- 数据一律用 markdown 表格（首行表头）；表前写「表 X：说明」，表后给出解读与数据来源。
- 引用来源写入「参考资料」列表（机构、时间、文件名 / 链接），正文以「（来源 1）」标注。
- 正文不写排版指令（字体、颜色、页边距），版式由渲染器统一控制。

## 外部路径：anthropics docx 工具技能（docx-js）
1. 读取 `capabilities/vendor/anthropics-skills/docx/SKILL.md`。
2. 新建文档用 docx（npm）脚本，工程要点：
   - 页面默认 A4；横版传竖版尺寸并设置 `PageOrientation.LANDSCAPE`（库内部交换宽高）。
   - 表格同时设置 `columnWidths` 与每个单元格 `width`，单位 `WidthType.DXA`，列宽之和等于表宽；底纹用 `ShadingType.CLEAR`。
   - 列表用 `numbering` + `LevelFormat.BULLET`，不要手写「•」；不要用 `\n` 拼段落；`PageBreak` 必须放在 `Paragraph` 内。
   - 每个用到的标题级别都在 `styles.default` 中定义字体、`before / after` 与 `keepNext`；目录只识别内置 `HeadingLevel.*`。
   - `ImageRun` 必须指定 `type`（png / jpg），宽高用像素。
3. 校验与预览：`python scripts/office/validate.py out.docx`（XSD 校验，`--auto-repair` 修常见问题）；`python scripts/office/soffice.py --headless --convert-to pdf out.docx` 后用 `pdftoppm` 转图逐页检查。
4. 编辑既有 Word：解包后先 `python scripts/merge_runs.py unpacked/` 合并碎片 run，再修改 `word/document.xml`；修订用 `<w:ins>` / `<w:del>`（删除文本用 `<w:delText>`），并以 `validate.py --original 原文件 --author "<修订人>"` 核对所有改动已标记；`scripts/comment.py` 加批注；`scripts/accept_changes.py` 生成接受修订后的干净稿。

## 质量检查
1. 结构：章节层级完整、目录可生成、图表有编号与引用。
2. 内容：数据与来源一致、术语首次出现有解释、无 TODO / 待补充。
3. 文件（外部路径）：validate 通过；转图检查无空白页、表格不溢出、无乱码字体。

## 降级策略
- 平台内无结构化 IR → 交付 markdown，由用户粘贴到 Word 模板。
- 外部路径缺少 LibreOffice / pandoc → 跳过转图预览，仅做 validate。
- 既有文件为 .doc → 先用 soffice 转为 .docx 再编辑。

## 关联 Skill
- 上游：`maturity-assessment`、`dcmm-assessment`、`readiness-diagnosis`、`gap-analysis` 等专项报告；`project-doc-analyst`（资料研读）。
- 工具层：`capabilities/vendor/anthropics-skills/docx`（Apache-2.0）。
- 配套交付：`ppt-generation`（PPT）、`xlsx-report-generation`（Excel 评估表）。
