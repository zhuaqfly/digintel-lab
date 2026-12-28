import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { requireProjectAccess } from '@/lib/rbac';
import { z } from 'zod';

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  await requireProjectAccess(id);
  const conversations = await prisma.conversation.findMany({ where: { projectId: id }, orderBy: { createdAt: 'asc' }, include: { _count: { select: { messages: true } } } });
  // 轮次 = 助手回复数（一问一答为一轮），用于对话列表展示
  const turns = await prisma.message.groupBy({ by: ['conversationId'], where: { conversationId: { in: conversations.map((c) => c.id) }, role: 'assistant' }, _count: { _all: true } });
  const turnsOf = new Map(turns.map((t) => [t.conversationId, t._count._all]));
  return json({
    conversations: conversations.map((c) => ({ id: c.id, title: c.title, stageId: c.stageId, messageCount: c._count.messages, turns: turnsOf.get(c.id) ?? 0, updatedAt: c.updatedAt })),
  });
});

const CreateSchema = z.object({ title: z.string().trim().min(1).max(120), stageKey: z.string().optional() });

export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  await requireProjectAccess(id, 'consultant');
  const input = parseWith(CreateSchema, await readJson(req));
  let stageId: string | undefined;
  if (input.stageKey) {
    const stage = await prisma.projectStage.findUnique({ where: { projectId_stageKey: { projectId: id, stageKey: input.stageKey } } });
    if (!stage) throw new ApiError(404, 'STAGE_NOT_FOUND', '阶段不存在');
    stageId = stage.id;
  }
  const conversation = await prisma.conversation.create({ data: { projectId: id, title: input.title, stageId } });
  return json({ conversation }, { status: 201 });
});
