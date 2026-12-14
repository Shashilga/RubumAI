import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  pgTable,
  real,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const briefings = pgTable('briefings', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  clientTrackId: text('client_track_id').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  sourceCategory: text('source_category').notNull(),
  format: text('format').notNull(),
  voice: text('voice').notNull(),
  sourceWordCount: integer('source_word_count').notNull().default(0),
  played: boolean('played').notNull().default(false),
  priorityScore: real('priority_score'),
  priorityCategory: text('priority_category'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const researchRuns = pgTable('research_runs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  interactionId: text('interaction_id').notNull(),
  topic: text('topic').notNull(),
  status: text('status').notNull(),
  reportMarkdown: text('report_markdown'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const musicClips = pgTable('music_clips', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  prompt: text('prompt').notNull(),
  model: text('model').notNull(),
  lyrics: text('lyrics'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const usersRelations = relations(users, ({ many }) => ({
  briefings: many(briefings),
  researchRuns: many(researchRuns),
  musicClips: many(musicClips),
}));

export const briefingsRelations = relations(briefings, ({ one }) => ({
  author: one(users, {
    fields: [briefings.userId],
    references: [users.id],
  }),
}));

export const researchRunsRelations = relations(researchRuns, ({ one }) => ({
  author: one(users, {
    fields: [researchRuns.userId],
    references: [users.id],
  }),
}));

export const musicClipsRelations = relations(musicClips, ({ one }) => ({
  author: one(users, {
    fields: [musicClips.userId],
    references: [users.id],
  }),
}));
