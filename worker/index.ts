import {
  handleApiRequest,
  type ExecutionContextLike,
  type RateLimitCacheLike,
  type WorkerEnv,
} from './handler';
import { VALID_SLUGS } from './validSlugs.generated';

function getDefaultCache(): RateLimitCacheLike | null {
  try {
    const cfCaches = caches as unknown as { default?: RateLimitCacheLike };
    return cfCaches.default ?? null;
  } catch {
    return null;
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContextLike): Promise<Response> {
    return handleApiRequest(request, env, ctx, {
      validSlugs: VALID_SLUGS,
      cache: getDefaultCache(),
    });
  },
};
