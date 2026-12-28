// 交付物批注线程：项目成员可读，顾问及以上可写
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { requireProjectAccess } from '@/lib/rbac';
import { z } from 'zod';

const select = { id: true, authorId: true, content: true, createdAt: true, author: { select: { name: true } } };
const serializeComment = (c: { id: string; authorId: string; content: string; createdAt: Date; author: { name: string } }) => ({
  id: c.id,
  authorId: c.authorId,
  authorName: c.author.name,
  content: c.content,
  createdAt: c.createdAt,
});

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const artifact = await prisma.artifact.findUnique({ where: { id }, select: { id: true, projectId: true } });
  if (!artifact) throw new ApiError(404, 'ARTIFACT_NOT_FOUND', '交付物不存在');
  await requireProjectAccess(artifact.projectId);
  const comments = await prisma.artifactComment.findMany({ where: { artifactId: id }, orderBy: { createdAt: 'asc' }, select });
  return json({ comments: comments.map(serializeComment) });
});

const BodySchema = z.object({ content: z.string().trim().min(1).max(2000) });

export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const artifact = await prisma.artifact.findUnique({ where: { id }, select: { id: true, projectId: true } });
  if (!artifact) throw new ApiError(404, 'ARTIFACT_NOT_FOUND', '交付物不存在');
  const { user } = await requireProjectAccess(artifact.projectId, 'consultant');
  const input = parseWith(BodySchema, await readJson(req));
  const comment = await prisma.artifactComment.create({ data: { artifactId: id, authorId: user.id, content: input.content }, select });
  return json({ comment: serializeComment(comment) }, { status: 201 });
});
