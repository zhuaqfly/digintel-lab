import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { prisma, type Document } from '@digintel/db';
import type { AttachmentMeta } from '@digintel/core';
import { ApiError } from '@/lib/api';
import { indexDocument } from '@/lib/kb/indexer';

/** 上传目录：platform/var/uploads（.gitignore 已排除） */
export function uploadsRoot(): string {
  return process.env.DIGINTEL_UPLOAD_DIR ?? path.resolve(process.cwd(), '../../var/uploads');
}

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

/** 保存 multipart 表单中的 files 到项目目录，落库并解析入索引（内部资料与客户门户共用）；userId = 上传人（向量化用量记到该用户） */
export async function saveUploadedFiles(form: FormData, projectId: string, userId?: string): Promise<Document[]> {
  const files = form.getAll('files').filter((v): v is File => v instanceof File);
  if (!files.length) throw new ApiError(400, 'NO_FILE', '未收到文件');

  const dir = path.join(uploadsRoot(), projectId);
  await mkdir(dir, { recursive: true });

  const created: Document[] = [];
  for (const file of files) {
    if (file.size > MAX_UPLOAD_BYTES) throw new ApiError(413, 'TOO_LARGE', `文件 ${file.name} 超过 20MB`);
    const safe = file.name.replace(/[\\/:*?"<>|]/g, '_');
    const storagePath = path.join(dir, `${randomUUID()}-${safe}`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    await new Promise<void>((resolve, reject) => {
      const ws = createWriteStream(storagePath);
      ws.on('finish', resolve).on('error', reject);
      ws.end(bytes);
    });
    created.push(await prisma.document.create({ data: { projectId, name: file.name, mime: file.type || 'application/octet-stream', size: file.size, storagePath } }));
  }
  // 保存后同步解析并写入知识索引；解析状态随响应返回
  for (let i = 0; i < created.length; i++) created[i] = await indexDocument(created[i], { userId });
  return created;
}

/** 本体节点附件：不进知识索引，文件存于 uploadsRoot()/ontology/<节点 id>/，节点表只存元数据清单 */
export async function saveNodeAttachments(form: FormData, nodeId: string): Promise<AttachmentMeta[]> {
  // 节点 id 会拼进目录名，只允许安全字符，防止路径穿越
  if (!/^[A-Za-z0-9._-]+$/.test(nodeId)) throw new ApiError(400, 'BAD_NODE_ID', '节点 id 非法');
  const files = form.getAll('files').filter((v): v is File => v instanceof File);
  if (!files.length) throw new ApiError(400, 'NO_FILE', '未收到文件');

  const dir = path.join(uploadsRoot(), 'ontology', nodeId);
  await mkdir(dir, { recursive: true });

  const metas: AttachmentMeta[] = [];
  for (const file of files) {
    if (file.size > MAX_UPLOAD_BYTES) throw new ApiError(413, 'TOO_LARGE', `文件 ${file.name} 超过 20MB`);
    const id = randomUUID();
    const safe = file.name.replace(/[\\/:*?"<>|]/g, '_');
    const rel = path.join('ontology', nodeId, `${id}-${safe}`);
    await writeFile(path.join(uploadsRoot(), rel), new Uint8Array(await file.arrayBuffer()));
    metas.push({ id, name: file.name, mime: file.type || 'application/octet-stream', size: file.size, path: rel, createdAt: new Date().toISOString() });
  }
  return metas;
}

/** 把元数据里的相对路径解析为绝对路径；仅允许上传根目录内，防止 path 被篡改后任意读取 */
export function resolveUploadPath(rel: string): string {
  const root = path.resolve(uploadsRoot());
  const file = path.resolve(root, rel);
  if (!file.startsWith(root + path.sep)) throw new ApiError(403, 'FORBIDDEN_PATH', '非法的文件路径');
  return file;
}
