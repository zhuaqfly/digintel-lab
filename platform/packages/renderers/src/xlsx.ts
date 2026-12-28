// WorkbookIR → Excel（xlsx），首行冻结、表头着色、列宽自适应
// 工程约定参考 anthropics-skills/xlsx：统一专业字体、数字列显式 number_format、列宽按显示宽度估算
import type { WorkbookIR } from '@digintel/ir';

const ACCENT = 'FF1F4E79';
const LINE = 'FFD9DEE7';
const FONT = { name: '微软雅黑' };

/** 显示宽度：CJK 全角按 2 个字符计 */
function displayWidth(s: string): number {
  return [...s].reduce((n, ch) => n + (/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/.test(ch) ? 2 : 1), 0);
}

export async function renderXlsx(workbook: WorkbookIR, options: { creator?: string } = {}): Promise<Buffer> {
  // exceljs 为 CommonJS 包，按项目既有用法（lib/kb/parse）以动态 import 获取默认导出
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = options.creator ?? '数智化咨询智能体平台';
  wb.created = new Date();

  for (const sheet of workbook.sheets) {
    const ws = wb.addWorksheet(sheet.name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = sheet.columns.map((header, c) => {
      const longest = Math.max(displayWidth(header), ...sheet.rows.map((r) => displayWidth(String(r[c] ?? ''))));
      // 限制在 8–60 之间
      return { header, key: `c${c}`, width: Math.min(60, Math.max(8, longest * 1.1 + 2)) };
    });
    // 全为数字的列显式设置数字格式：整数 0，小数 0.##
    const numFmt = sheet.columns.map((_, c) =>
      sheet.rows.length && sheet.rows.every((r) => typeof r[c] === 'number') ? (sheet.rows.every((r) => Number.isInteger(r[c])) ? '0' : '0.##') : undefined,
    );
    const header = ws.getRow(1);
    header.font = { ...FONT, bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ACCENT } };
    header.alignment = { vertical: 'middle', horizontal: 'left' };
    header.height = 22;
    sheet.rows.forEach((r) => {
      const row = ws.addRow(r);
      row.font = { ...FONT, size: 10 };
      row.border = { bottom: { style: 'thin', color: { argb: LINE } } };
      row.alignment = { vertical: 'top', wrapText: true };
      numFmt.forEach((fmt, c) => {
        if (fmt && typeof r[c] === 'number') row.getCell(c + 1).numFmt = fmt;
      });
    });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columns.length } };
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
