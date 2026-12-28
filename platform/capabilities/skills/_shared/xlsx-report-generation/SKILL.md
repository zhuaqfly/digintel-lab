---
name: 评估表与数据表Excel生成
version: 1.0.0
domain: shared
description: >
  将评估结论、差距清单、路线图等结构化数据生成为 Excel（.xlsx）工作簿。平台内按「表格 → 工作表」规则撰写 markdown 表格或输出评估结论并导出；
  外部编码 Agent 可调用 anthropics/skills 的 xlsx 工具技能（openpyxl 工程要点、公式重算 recalc.py、OOXML 校验）制作带公式与格式的评估表。
author: digintel-lab
homepage: https://github.com/anthropics/skills/tree/main/skills/xlsx
license: Apache-2.0
tags: [Excel, 评估表, 报告交付, XLSX]
depends_on:
  - name: anthropics-skills/xlsx
    type: vendored
    path: capabilities/vendor/anthropics-skills/xlsx
    description: openpyxl 创建 / 编辑要点、recalc.py 公式重算、validate.py 校验（外部编码 Agent 使用）
inputs:
  - name: 结构化数据
    required: true
    description: 评估结论（维度 / 分数 / 等级 / 证据）、差距清单、路线图、投资测算等表格数据
  - name: 工作簿需求
    required: false
    description: 工作表命名、列头、公式、格式与图示要求
outputs:
  - name: Excel工作簿
    format: xlsx
    description: 每张表一个工作表的 .xlsx 文件（评估结论默认列为维度 / 分数 / 等级 / 状态 / 说明 / 证据数）
---

# 评估表与数据表Excel生成

## 触发条件
当交付物是表格文件时激活：成熟度评分表、差距清单、场景优先级矩阵、路线图与里程碑、投资与 ROI 测算。Word 报告用 `docx-report-generation`，PPT 用 `ppt-generation`。

## 执行路径

| 环境 | 路径 | 产物 |
|------|------|------|
| 平台内 Agent（无 Shell） | 报告 markdown 中每张表格导出为一个工作表（表名取章节名，不超过 31 字符、不含 []:*?/\）；评估结论输出为标准评分表 | .xlsx |
| 外部编码 Agent（有 Shell） | 读取 `capabilities/vendor/anthropics-skills/xlsx/SKILL.md`，用 openpyxl 生成带公式 / 格式的工作表，recalc.py 重算并校验 | .xlsx |

## 表格撰写规范（平台内）
- 每张表独立、首行表头、列名明确并带单位（如「投资额（万元）」）；不合并单元格，不在单元格内写多行。
- 一张表只表达一个主题；章节名即工作表名，同章多表用「章节名 + 序号」。
- 数值列只放数值（不要写「3.2 分」这类文本），单位放列头；等级 / 状态用受控词表（L1–L5、P0–P3）。
- 评分表必须附带「计算方法 / 评分依据」列或说明行；无表格的报告会退化为「章节 / 要点」两列表。

## 外部路径：anthropics xlsx 工具技能（openpyxl）
1. 读取 `capabilities/vendor/anthropics-skills/xlsx/SKILL.md`。
2. 创建 / 编辑用 openpyxl，大批量数据用 pandas，工程要点：
   - 结果用公式而不是写死数值（如 `=SUM(B2:B9)`）；每个新公式单元格显式设置 `number_format`（日期、百分比、货币）。
   - openpyxl 写入的公式没有缓存值：含公式必须执行 `python scripts/recalc.py output.xlsx`，检查 JSON 中的 `status`、`total_errors`、`not_computed`；`errors_found` 时退出码仍为 0，不能以退出码判断通过。
   - 公式优先用 Excel 2007 时代函数（SUMIFS / INDEX / MATCH / IFERROR）；TEXTJOIN / CONCAT / IFS 等需加 `_xlfn.` 前缀；不要用 XLOOKUP / SORT / FILTER / UNIQUE / SEQUENCE。
   - 合并单元格只写左上角；`.xlsm` 需 `keep_vba=True`；以 `data_only=True` 读取后不要保存（会丢失公式）。
   - 图表设置 `roundedCorners = False`、图例与标题 `overlay = False`、坐标轴 `delete = False`。
3. 校验：`python scripts/office/validate.py output.xlsx`。
4. 评估模型配色约定（可选）：输入值蓝色字体、公式黑色、跨表引用绿色、关键假设黄色底纹。

## 质量检查
1. 公式无错误（recalc 通过），关键合计与报告正文一致。
2. 工作表名、列头与需求一致；数值列可计算（非文本）。
3. 每个硬编码数值有来源或假设说明（单元格批注或相邻说明列）。

## 降级策略
- 平台内无结构化数据 → 输出 markdown 表格，由用户粘贴到 Excel。
- 外部路径缺少 LibreOffice → 无法 recalc，改为在 Python 中计算并写值，同时注明「未重算」。
- 公式函数不受支持 → 改用 INDEX / MATCH 等基础函数。

## 关联 Skill
- 上游：`maturity-assessment`、`dcmm-assessment`、`readiness-diagnosis`（评估结论）、`gap-analysis`（差距清单）、`roadmap`（路线图）、`value-measurement`（投资测算）。
- 工具层：`capabilities/vendor/anthropics-skills/xlsx`（Apache-2.0）。
- 配套交付：`docx-report-generation`（Word 报告）、`ppt-generation`（PPT）。
