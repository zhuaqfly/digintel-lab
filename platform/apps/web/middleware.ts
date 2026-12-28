import { NextRequest, NextResponse } from 'next/server';

// 轻量保护：无会话 cookie 直接拦截；真正的签名校验在页面布局 / API（requireUser）中完成
const PUBLIC_API = ['/api/auth/login', '/api/health'];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hasSession = req.cookies.has('session');
  const isProtectedPage = pathname === '/' || pathname.startsWith('/projects') || pathname.startsWith('/admin') || pathname.startsWith('/portal');
  const isApi = pathname.startsWith('/api/') && !PUBLIC_API.some((p) => pathname.startsWith(p));

  if (!hasSession && (isProtectedPage || isApi)) {
    if (isApi) return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: '请先登录' } }, { status: 401 });
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/', '/projects/:path*', '/admin/:path*', '/portal/:path*', '/api/:path*'],
};
