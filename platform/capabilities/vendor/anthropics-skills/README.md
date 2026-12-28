# vendor/anthropics-skills

来源：https://github.com/anthropics/skills（`skills/` 目录），commit `719bc4d77075`（2026-12-22），Apache-2.0（各子目录保留原始 LICENSE.txt）。

| 目录 | 用途 | 平台内对应 Skill |
|---|---|---|
| `docx/` | Word（.docx）创建 / 编辑 / 校验脚本与 docx-js 工程要点 | `_shared/docx-report-generation` |
| `pptx/` | PPT（.pptx）pptxgenjs 结构化生成、主题、校验与缩略图 QA 脚本 | `_shared/ppt-generation` |
| `xlsx/` | Excel（.xlsx）openpyxl 创建 / 编辑 / 重算脚本 | `_shared/xlsx-report-generation` |

- 原样引入、不做修改；`scripts/office/`（OOXML schema 校验公共包）在上游三个技能中各带一份，此处保持一致。
- 仅供**外部编码 Agent**（Claude Code / Trae 等，具备 Shell）执行；平台运行时无 Shell，平台内交付物由 `packages/renderers` 渲染。
- 脚本依赖：Python 3.10+ 及 `python-docx` / `python-pptx` / `openpyxl` / `defusedxml` / `lxml`，校验与缩略图需 LibreOffice（soffice）与 Poppler（pdftoppm）。
- 升级方式：下载上游 zip，覆盖对应子目录并更新本文件 commit。
