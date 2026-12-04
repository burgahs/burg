import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../server.ts';

type VercelRequest = IncomingMessage & {
  url?: string;
  query?: Record<string, string | string[]>;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
};

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => VercelResponse;
  send?: (body: unknown) => VercelResponse;
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!process.env.VERCEL) {
    process.env.VERCEL = '1';
  }

  try {
    const rawUrl = String(req.url || '/');
    const urlObj = new URL(rawUrl, 'http://localhost');

    const burgRoute = urlObj.searchParams.get('__burg_route');
    if (
      burgRoute &&
      /^\/(?:api|auth|stream|watch|episodes|map|captcha)(?:\/|$)/.test(burgRoute) &&
      !burgRoute.includes('..')
    ) {
      urlObj.searchParams.delete('__burg_route');
      const remainingQs = urlObj.searchParams.toString();
      req.url = remainingQs ? `${burgRoute}?${remainingQs}` : burgRoute;
    } else if (urlObj.pathname.startsWith('/api/[...path]')) {
      const pathSegments = req.query?.path ?? req.query?.['...path'];
      let restoredPath = '';
      if (Array.isArray(pathSegments) && pathSegments.length > 0) {
        restoredPath = `/api/${pathSegments.map((s) => encodeURIComponent(String(s))).join('/')}`;
      } else if (typeof pathSegments === 'string' && pathSegments.trim()) {
        restoredPath = `/api/${pathSegments.replace(/^\/+/, '')}`;
      } else if (
        typeof req.headers['x-matched-path'] === 'string' &&
        req.headers['x-matched-path'] !== '/api/[...path]'
      ) {
        restoredPath = req.headers['x-matched-path'];
      }
      if (restoredPath) {
        urlObj.searchParams.delete('path');
        urlObj.searchParams.delete('...path');
        const remainingQs = urlObj.searchParams.toString();
        req.url = remainingQs ? `${restoredPath}?${remainingQs}` : restoredPath;
      }
    }

    const app = await createApp();
    return await new Promise<void>((resolve) => {
      res.once('finish', () => resolve());
      res.once('close', () => resolve());
      app(req as unknown as Parameters<typeof app>[0], res as unknown as Parameters<typeof app>[1]);
    });
  } catch (err) {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: (err as Error)?.message || 'Serverless API invocation error',
        })
      );
    }
  }
}
