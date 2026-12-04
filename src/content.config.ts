import { defineCollection } from 'astro:content';
import { file, glob } from 'astro/loaders';
import { z } from 'astro/zod';

const tags = defineCollection({
  loader: file('src/data/tags.yaml'),
  schema: z.object({
    id: z.string(),
    title: z.string(),
    order: z.number().default(99),
  }),
});

const voiceSchema = z.object({
  id: z.string(),
  text: z.string(),
  ruby: z.string(),
  start: z.number().nonnegative(),
  duration: z.number().positive(),
  gain: z.number().default(0),
  tags: z.array(z.string()).default([]),
  moods: z.array(z.string()).optional(),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
});

const streams = defineCollection({
  loader: glob({ pattern: '*.yaml', base: './src/data/streams' }),
  schema: z.object({
    id: z.string(),
    shortTitle: z.string(),
    title: z.string(),
    ytid: z.string(),
    publishedAt: z.string().optional(),
    order: z.number().default(99),
    voices: z.array(voiceSchema),
  }),
});

export const collections = {
  tags,
  streams,
};
