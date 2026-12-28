// 能力目录定位：显式参数 > 环境变量 DINTEL_CAPABILITIES_DIR > 包内相对路径 platform/capabilities
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/** packages/core/src/capabilities-dir.ts → platform/capabilities */
const DEFAULT_CAPABILITIES_DIR = fileURLToPath(new URL('../../../capabilities/', import.meta.url));

export function resolveCapabilitiesDir(explicit?: string): string {
  const dir = explicit ?? process.env['DIGINTEL_CAPABILITIES_DIR'] ?? DEFAULT_CAPABILITIES_DIR;
  return path.resolve(dir);
}
