// 能力注册表：进程级单例，启动时加载并校验，失败即抛出（fail-fast）
import path from 'node:path';
import { loadContent, lifecycleKey, type ConfigIssue, type ContentCatalog, type ProjectType, type Registry } from '@digintel/core';

export interface LoadedRegistry {
  registry: Registry;
  catalog: ContentCatalog;
  /** 内容目录一致性检查问题（有问题时启动即抛错，因此正常为空数组） */
  issues: ConfigIssue[];
}

let cached: Promise<LoadedRegistry> | null = null;

export function capabilitiesDir(): string {
  return process.env.DIGINTEL_CAPABILITIES_DIR ?? path.resolve(process.cwd(), '../../capabilities');
}

export function getRegistry(): Promise<LoadedRegistry> {
  cached ??= (async () => {
    const loaded = await loadContent(capabilitiesDir());
    if (loaded.issues.length) {
      throw new Error(`能力目录配置存在问题，拒绝启动：\n${loaded.issues.map((i) => `[${i.code}] ${i.file}#${i.path}: ${i.message}`).join('\n')}`);
    }
    // 全局知识（方法论 + 案例库）后台索引一次；失败只告警。动态加载避免纯注册表调用方（单测）依赖数据库
    void import('./kb/indexer')
      .then((m) => m.ensureGlobalKnowledgeIndexed(loaded.catalog, loaded.registry))
      .catch(() => undefined);
    return { registry: loaded.registry, catalog: loaded.catalog, issues: loaded.issues };
  })();
  return cached;
}

export function getProjectType(registry: Registry, typeId: string): ProjectType {
  const t = registry.projectTypes.get(typeId);
  if (!t) throw new Error(`未知项目类型：${typeId}`);
  return t;
}

export function getLifecycle(registry: Registry, type: ProjectType) {
  const lc = registry.lifecycles.get(lifecycleKey(type.lifecycle_template_id));
  if (!lc) throw new Error(`生命周期模板不存在：${lifecycleKey(type.lifecycle_template_id)}`);
  return lc;
}

export function domainName(registry: Registry, domainId: string | undefined): string {
  return domainId ? (registry.domains.get(domainId)?.name ?? domainId) : '';
}
