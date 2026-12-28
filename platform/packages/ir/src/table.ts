// 交付物表格模型（独立模块，供 index / deck 共用，避免循环依赖）
import { z } from 'zod';

export const IRTableSchema = z.object({
  headers: z.array(z.string()).min(1),
  rows: z.array(z.array(z.string())),
});

export interface IRTable {
  headers: string[];
  rows: string[][];
}
