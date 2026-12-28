// API 路由公共工具：统一错误体 { error: { code, message } }
import { Prisma } from '@digintel/db';
import { z } from 'zod';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function json<T>(data: T, init?: ResponseInit): Response {
  return Response.json(data, init);
}

export async function readJson<T = unknown>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new ApiError(400, 'BAD_JSON', '请求体不是合法 JSON');
  }
}

/** 用 zod schema 校验输入（返回输出类型），失败返回 422 */
export function parseWith<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) {
    const message = r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new ApiError(422, 'VALIDATION', message);
  }
  return r.data;
}

/** 序列化为 Prisma Json 字段可接受的值（去除 undefined，规避 interface 无索引签名问题） */
export function toJson<T>(value: T): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

/** Next 15 路由上下文：params 为 Promise */
export interface RouteCtx {
  params: Promise<Record<string, string>>;
}

type Handler<Ctx extends RouteCtx = RouteCtx> = (req: Request, ctx: Ctx) => Promise<Response>;

/** 包装路由处理器：ApiError → 对应状态码；其它异常 → 500 */
export function handle<Ctx extends RouteCtx = RouteCtx>(fn: Handler<Ctx>): Handler<Ctx> {
  return async (req, ctx) => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      if (err instanceof ApiError) {
        return json({ error: { code: err.code, message: err.message } }, { status: err.status });
      }
      console.error('[api] unhandled', err);
      return json({ error: { code: 'INTERNAL', message: '服务器内部错误' } }, { status: 500 });
    }
  };
}

export const ATTACHMENT_MIME: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** 二进制附件响应（文件名按 RFC 5987 编码，支持中文） */
export function attachment(buf: Buffer, filename: string, format: keyof typeof ATTACHMENT_MIME | string): Response {
  return new Response(new Uint8Array(buf), {
    headers: {
      'Content-Type': ATTACHMENT_MIME[format] ?? 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    },
  });
}
