import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { Env } from './types';
import { ai } from './routes/ai';
import { readerAi } from './routes/readerAi';
import { stripeRoutes } from './routes/stripe';
import { adminRoutes } from './routes/admin';

const app = new Hono<{ Bindings: Env }>();

// Wildcard origin is safe here: auth is a Bearer JWT the caller must already
// hold, not a cookie, so there's no session to leak cross-origin. Worth
// narrowing to the deployed Pages domain once that's fixed, but not required.
app.use('/api/*', cors({ origin: '*', allowHeaders: ['Content-Type', 'Authorization'] }));

app.get('/health', (c) => c.json({ status: 'ok', service: 'inkwell-api' }));
app.route('/api/ai', ai);
// Separate mount from /api/ai deliberately: the reader agent has its own auth
// path (reader profile, not writer tier), its own quotas, and a tool registry
// that shares nothing with the writer tools.
app.route('/api/reader-ai', readerAi);
app.route('/api/stripe', stripeRoutes);
// Draft admin/moderation API (design_handoff_inkwell_platform admin-dashboard
// task). Mounted like every other route group, but nothing in the live
// storefront/studio/arena navigation links to web/admin.html -- reachable
// only by direct URL, per that task's review-only scope.
app.route('/api/admin', adminRoutes);

export default app;
