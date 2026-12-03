import type { APIRoute } from 'astro';
import { generateOgImage } from '@lib/ogImage';
import { getSiteData } from '@lib/voices';
import type { VoiceItem } from '@lib/types';

export async function getStaticPaths() {
  const { voices } = await getSiteData();
  return voices.map((voice) => ({
    params: { stream: voice.streamId, id: voice.voiceId },
    props: { voice },
  }));
}

export const GET: APIRoute = async ({ props }) => {
  const voice = props.voice as VoiceItem;
  const png = await generateOgImage(voice.text, voice.streamShortTitle);
  return new Response(new Uint8Array(png), {
    headers: {
      'Content-Type': 'image/png',
    },
  });
};
