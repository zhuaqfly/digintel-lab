// 种子数据：管理员账号（可用 SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD 覆盖）、默认租户、转型本体（模式 / 参考本体 / 湖北交投企业图）
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import { readFileSync } from 'node:fs';
import { Prisma, PrismaClient } from './generated/client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { DEFAULT_TENANT_ID } from './constants.js';

dotenv.config({ path: ['../../.env', '.env'], quiet: true });

// ── 转型本体种子 ─────────────────────────────────────────────────────────────
// seed/ontology/*.json 与 core 的 OntologySeedFile 同构；按 id upsert，不删除用户在企业图上新增的节点，
// 但种子节点的内容以 JSON 为准（再次 seed 会覆盖对种子节点的编辑）。

interface SeedNode {
  id: string;
  type: string;
  name: string;
  summary?: string;
  status?: string;
  sortOrder?: number;
  attrs?: unknown;
  maturity?: unknown;
  roi?: unknown;
  refs?: string[];
}
interface SeedFile {
  nodes: SeedNode[];
  edges: { from: string; to: string; type: string }[];
  engagements?: { id?: string; /** 归属的咨询项目节点 id（engagement）；互动是会话，咨询项目是会话归属的服务 */ nodeId?: string; name: string; year: number; summary?: string; diagnosis: string[]; planning: string[] }[];
}

const ontologyDir = new URL('../seed/ontology/', import.meta.url);
const readSeed = (file: string): unknown => JSON.parse(readFileSync(new URL(file, ontologyDir), 'utf8'));

/** 企业图种子：企业 id → { name, industry, profile }，须与 JSON 的 enterpriseId 一致 */
const ENTERPRISES: Record<string, { name: string; industry: string; profile: Prisma.InputJsonObject }> = {
  hbjt: {
    name: '湖北交投集团',
    industry: '交通投资',
    profile: {
      scope: '集团总部 + 高速公路运营板块（收费、养护、安全应急、出行服务）',
      facts: [
        '运营高速公路约 5035 公里，桥梁 11005 座、隧道 835 座，资产已数字化',
        '统一数据中台已归集 71 套业务系统数据',
        '「荆楚·行」交通 AI 大模型承担 9 项省级示范任务',
        '公路基础设施数字化转型采用「路段级—区域级—集团级」三级架构，五大业务场景已在宜昌山区全场景验证',
        '智慧养护管理平台 3.0 覆盖 329 家参养机构、1200 余用户，累计数据超 3.2 亿条',
      ],
      startingPoint: '已越过数据基础从零到一阶段，主要矛盾是数据与场景的价值兑现：场景与业务 KPI 的因果链、成本收益归因、能力跨运营公司复制不清晰',
      maturityHypothesis: '数据管理能力整体处于 DCMM 2–3 级之间，标准与质量两域最弱',
      hypothesisNote: '标注为假设的内容基于公开信息与行业经验推断，须经工作坊与数据核验后确认',
    },
  },
};

async function seedOntology(prisma: PrismaClient): Promise<void> {
  const schema = readSeed('schema.json') as { ontologyId: string; version: string; status?: string; name?: string };
  // 定义以种子文件为准：同版本重新执行种子时同步说明文字等非结构性修订
  const schemaVersion = await prisma.ontologySchema.upsert({
    where: { ontologyId_version: { ontologyId: schema.ontologyId, version: schema.version } },
    update: { status: schema.status ?? 'active', definition: schema },
    create: { ontologyId: schema.ontologyId, version: schema.version, status: schema.status ?? 'active', definition: schema },
  });

  // 企业图 JSON 文件名即企业 id（hbjt.json → hbjt）
  const enterpriseIds = Object.keys(ENTERPRISES);
  const seedFiles = new Map<string | null, SeedFile>([[null, readSeed('reference.json') as SeedFile]]);
  for (const id of enterpriseIds) seedFiles.set(id, readSeed(`${id}.json`) as SeedFile);

  for (const id of enterpriseIds) {
    const meta = ENTERPRISES[id]!;
    const file = seedFiles.get(id)!;
    await prisma.enterprise.upsert({
      where: { id },
      update: { name: meta.name, industry: meta.industry, profile: meta.profile, schemaVersionId: schemaVersion.id },
      create: { id, name: meta.name, industry: meta.industry, profile: meta.profile, schemaVersionId: schemaVersion.id },
    });
    for (const engagement of file.engagements ?? []) {
      const data = { year: engagement.year, summary: engagement.summary, nodeId: engagement.nodeId ?? null, diagnosis: engagement.diagnosis, planning: engagement.planning };
      await prisma.ontologyEngagement.upsert({
        where: { enterpriseId_name: { enterpriseId: id, name: engagement.name } },
        update: data,
        create: { enterpriseId: id, name: engagement.name, ...data },
      });
    }
  }

  // 节点：参考本体 enterpriseId 为空；企业节点归属企业
  for (const [enterpriseId, file] of seedFiles) {
    for (const node of file.nodes) {
      const data = {
        type: node.type,
        name: node.name,
        summary: node.summary,
        status: node.status ?? 'confirmed',
        sortOrder: node.sortOrder ?? 0,
        attrs: node.attrs ?? undefined,
        maturity: node.maturity ?? undefined,
        roi: node.roi ?? undefined,
        refs: node.refs ?? [],
      };
      await prisma.ontologyNode.upsert({
        where: { id: node.id },
        // 种子里没有的成熟度 / ROI 要清掉（undefined 会让 update 保留旧值）
        update: { ...data, maturity: data.maturity ?? Prisma.JsonNull, roi: data.roi ?? Prisma.JsonNull },
        create: { id: node.id, enterpriseId, ...data },
      });
    }
  }

  // 边：以种子为准重建种子节点之间的边（清理 JSON 中已移除的边），用户自建节点之间的边不受影响
  const seedNodeIds = [...seedFiles.values()].flatMap((f) => f.nodes.map((n) => n.id));
  const seedEdges = [...seedFiles.values()].flatMap((f) => f.edges.map((e) => ({ fromId: e.from, toId: e.to, type: e.type })));
  const existing = await prisma.ontologyEdge.findMany({ where: { fromId: { in: seedNodeIds }, toId: { in: seedNodeIds } }, select: { id: true, fromId: true, toId: true, type: true } });
  const wanted = new Set(seedEdges.map((e) => `${e.fromId}|${e.type}|${e.toId}`));
  const stale = existing.filter((e) => !wanted.has(`${e.fromId}|${e.type}|${e.toId}`)).map((e) => e.id);
  if (stale.length) await prisma.ontologyEdge.deleteMany({ where: { id: { in: stale } } });
  await prisma.ontologyEdge.createMany({ data: seedEdges, skipDuplicates: true });

  console.log(`✓ 本体就绪：${schema.ontologyId} v${schema.version}，节点 ${seedNodeIds.length}，边 ${seedEdges.length}，企业 ${enterpriseIds.join('、')}`);
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('缺少 DATABASE_URL');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const email = process.env.SEED_ADMIN_EMAIL ?? 'admin@digintel.local';
  const password = process.env.SEED_ADMIN_PASSWORD ?? 'admin123';
  const name = process.env.SEED_ADMIN_NAME ?? '平台管理员';

  const passwordHash = await bcrypt.hash(password, 10);
  // 默认租户（与迁移 m3_scale_orchestration 回填的 id 一致）
  const tenant = await prisma.tenant.upsert({
    where: { id: DEFAULT_TENANT_ID },
    update: {},
    create: { id: DEFAULT_TENANT_ID, name: '默认租户' },
  });
  await prisma.user.upsert({
    where: { email },
    update: { name, isAdmin: true, passwordHash, tenantId: tenant.id },
    create: { email, name, isAdmin: true, passwordHash, tenantId: tenant.id },
  });
  console.log(`✓ 管理员就绪：${email}（租户：${tenant.name}）`);
  await seedOntology(prisma);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
