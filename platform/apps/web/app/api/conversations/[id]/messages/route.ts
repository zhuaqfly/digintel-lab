import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { requireProjectAccess } from '@/lib/rbac';
import { z } from 'zod';

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const conversation = await prisma.conversation.findUnique({ where: { id } });
  if (!conversation) throw new ApiError(404, 'CONVERSATION_NOT_FOUND', '对话不存在');
  await requireProjectAccess(conversation.projectId);
  const messages = await prisma.message.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' } });
  return json({ conversation, messages });
});

const PostSchema = z.object({ content: z.string().min(1).max(20000) });

/** 仅追加用户消息（不触发模型）；模型对话请用 /chat */
export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const conversation = await prisma.conversation.findUnique({ where: { id } });
  if (!conversation) throw new ApiError(404, 'CONVERSATION_NOT_FOUND', '对话不存在');
  const { user } = await requireProjectAccess(conversation.projectId, 'consultant');
  const { content } = parseWith(PostSchema, await readJson(req));
  const message = await prisma.message.create({ data: { conversationId: id, role: 'user', userId: user.id, content } });
  return json({ message }, { status: 201 });
});
