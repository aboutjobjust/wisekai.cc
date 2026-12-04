import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import satori from 'satori';
import sharp from 'sharp';
import { SITE_NAME } from './constants';

const FONT_CACHE_PATH = path.resolve('.cache/fonts/NotoSansJP-Bold.ttf');
const OGP_CACHE_DIR = path.resolve('.cache/ogp');
const OGP_TEMPLATE_VERSION = 'v2';
let fontBufferPromise: Promise<ArrayBuffer> | undefined;
let baseImageDataUri: string | undefined;

async function getFontData(): Promise<ArrayBuffer> {
  if (!fontBufferPromise) {
    fontBufferPromise = loadOrFetchFont();
  }
  return fontBufferPromise;
}

async function loadOrFetchFont(): Promise<ArrayBuffer> {
  if (fs.existsSync(FONT_CACHE_PATH)) {
    const buf = fs.readFileSync(FONT_CACHE_PATH);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }

  const cssRes = await fetch('https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@700', {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; U; Intel Mac OS X 10_6_8; de-at) AppleWebKit/533.21.1 (KHTML, like Gecko) Version/5.0.5 Safari/533.21.1',
    },
  });
  const css = await cssRes.text();
  const match = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/);
  if (!match?.[1]) {
    throw new Error('Failed to locate Noto Sans JP font URL from Google Fonts');
  }

  const fontRes = await fetch(match[1]);
  const arrayBuffer = await fontRes.arrayBuffer();

  fs.mkdirSync(path.dirname(FONT_CACHE_PATH), { recursive: true });
  fs.writeFileSync(FONT_CACHE_PATH, Buffer.from(arrayBuffer));

  return arrayBuffer;
}

function getBaseImageUri(): string {
  if (!baseImageDataUri) {
    const base64 = fs.readFileSync('./src/assets/img/ogp-base.png', { encoding: 'base64' });
    baseImageDataUri = `data:image/png;base64,${base64}`;
  }
  return baseImageDataUri;
}

async function renderOgCard(
  text: string,
  badge: string | undefined,
  cacheKeyInput: string,
  fontSize: number,
): Promise<Buffer> {
  const cacheKey = createHash('sha256').update(cacheKeyInput).digest('hex').slice(0, 16);
  const cachePath = path.join(OGP_CACHE_DIR, `${cacheKey}.png`);
  if (fs.existsSync(cachePath)) {
    return fs.readFileSync(cachePath);
  }

  const fontData = await getFontData();
  const segmenter = new Intl.Segmenter('ja-JP', { granularity: 'word' });
  const segments = Array.from(segmenter.segment(text)).map((s) => s.segment);

  const svg = await satori(
    {
      type: 'div',
      props: {
        style: {
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          width: '100%',
          height: '100%',
          boxSizing: 'border-box',
          padding: '80px 180px',
          backgroundImage: `url(${getBaseImageUri()})`,
          backgroundSize: 'cover',
          fontFamily: 'Noto Sans JP',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                boxSizing: 'border-box',
                backgroundColor: 'rgba(255, 255, 255, 0.92)',
                border: '2px solid rgba(30, 58, 95, 0.16)',
                borderRadius: '20px',
                boxShadow: '0 20px 40px -12px rgba(15, 23, 42, 0.18)',
                padding: '32px 44px',
                maxWidth: '100%',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'center',
                      color: '#0f172a',
                      fontSize: `${fontSize}px`,
                      fontWeight: 700,
                      lineHeight: 1.45,
                      textAlign: 'center',
                    },
                    children: segments.map((seg) => ({
                      type: 'span',
                      props: {
                        style: { display: 'block', whiteSpace: 'pre' },
                        children: seg,
                      },
                    })),
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      marginTop: '22px',
                      fontSize: '20px',
                      color: '#475569',
                    },
                    children: [
                      ...(badge
                        ? [
                            {
                              type: 'span',
                              props: {
                                style: {
                                  backgroundColor: '#e0f2fe',
                                  color: '#0369a1',
                                  padding: '4px 14px',
                                  borderRadius: '9999px',
                                  fontSize: '18px',
                                },
                                children: badge,
                              },
                            },
                          ]
                        : []),
                      {
                        type: 'span',
                        props: {
                          children: `${SITE_NAME} — wisekai.cc`,
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    },
    {
      width: 1200,
      height: 630,
      fonts: [
        {
          name: 'Noto Sans JP',
          data: fontData,
          weight: 700,
          style: 'normal',
        },
      ],
    },
  );

  const png = await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: true }).toBuffer();
  fs.mkdirSync(OGP_CACHE_DIR, { recursive: true });
  fs.writeFileSync(cachePath, png);
  return png;
}

export async function generateOgImage(text: string, streamShortTitle?: string): Promise<Buffer> {
  const fontSize = text.length > 26 ? 32 : text.length > 16 ? 38 : 44;
  return renderOgCard(
    text,
    streamShortTitle ? `ヰ世界電子通信部 ${streamShortTitle}` : undefined,
    `${OGP_TEMPLATE_VERSION}|${text}|${streamShortTitle ?? ''}`,
    fontSize,
  );
}

export async function generateCardOgImage(text: string, badge?: string): Promise<Buffer> {
  const fontSize =
    text.length > 48 ? 26 : text.length > 34 ? 30 : text.length > 22 ? 34 : text.length > 14 ? 40 : 46;
  return renderOgCard(
    text,
    badge,
    `${OGP_TEMPLATE_VERSION}-card|${text}|${badge ?? ''}`,
    fontSize,
  );
}
