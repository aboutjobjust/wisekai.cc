import type { APIRoute } from 'astro';
import { generateCardOgImage } from '@lib/ogImage';
import { getSiteData } from '@lib/voices';
import type { StreamSummary } from '@lib/types';

export async function getStaticPaths() {
  const { streams } = await getSiteData();
  return streams.map((stream) => ({
    params: { id: stream.id },
    props: { stream },
  }));
}

export const GET: APIRoute = async ({ props }) => {
  const stream = props.stream as StreamSummary;
  const png = await generateCardOgImage(
    stream.title,
    `ヰ世界電子通信部 ${stream.shortTitle}・${stream.count}件`,
  );
  return new Response(new Uint8Array(png), {
    headers: {
      'Content-Type': 'image/png',
    },
  });
};
