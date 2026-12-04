import type { APIRoute } from 'astro';
import { generateCardOgImage } from '@lib/ogImage';
import { getSiteData } from '@lib/voices';
import type { TagItem } from '@lib/types';

export async function getStaticPaths() {
  const { tags } = await getSiteData();
  return tags.map((tag) => ({
    params: { id: tag.id },
    props: { tag },
  }));
}

export const GET: APIRoute = async ({ props }) => {
  const tag = props.tag as TagItem;
  const png = await generateCardOgImage(`#${tag.title}`, `タグ一覧・${tag.count}件`);
  return new Response(new Uint8Array(png), {
    headers: {
      'Content-Type': 'image/png',
    },
  });
};
