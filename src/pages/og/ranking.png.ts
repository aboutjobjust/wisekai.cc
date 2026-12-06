import type { APIRoute } from 'astro';
import { generateCardOgImage } from '@lib/ogImage';

export const GET: APIRoute = async () => {
  const png = await generateCardOgImage('人気ボイスランキング', '再生数・お気に入り集計');
  return new Response(new Uint8Array(png), {
    headers: {
      'Content-Type': 'image/png',
    },
  });
};
