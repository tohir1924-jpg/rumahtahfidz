// Cloudflare Pages Functions: semua /api/* ditangani oleh satu router.
import { handleRequest } from '../_lib/app.js';

export const onRequest = (context) => handleRequest(context.request, context.env);
