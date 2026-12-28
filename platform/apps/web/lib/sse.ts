// Server-Sent Events 响应构造（Next Route Handler + ReadableStream）
export type SseSend = <T>(event: string, data: T) => void;

export interface SseInit {
  signal: AbortSignal;
  run: (send: SseSend) => Promise<void>;
}

export function sseResponse({ signal, run }: SseInit): Response {
  const encoder = new TextEncoder();
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send: SseSend = (event, data) => {
        if (cancelled) return;
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      const abort = () => {
        cancelled = true;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      // 开流即发送 SSE 注释并每 15 秒心跳：立即刷新响应头，避免长耗时首事件触发客户端响应头超时或被中间层断开
      const ping = () => {
        if (!cancelled) controller.enqueue(encoder.encode(': ping\n\n'));
      };
      ping();
      const heartbeat = setInterval(ping, 15_000);
      signal.addEventListener('abort', abort, { once: true });
      try {
        await run(send);
        if (!cancelled) controller.close();
      } catch (err) {
        if (!cancelled) {
          send('error', { message: err instanceof Error ? err.message : '模型调用失败' });
          controller.close();
        }
      } finally {
        clearInterval(heartbeat);
        signal.removeEventListener('abort', abort);
      }
    },
    cancel() {
      cancelled = true;
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
