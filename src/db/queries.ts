import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { briefings, musicClips, researchRuns, users } from './schema.ts';

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
  try {
    const result = await db
      .insert(users)
      .values({ uid, email, displayName: displayName ?? null })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email, displayName: displayName ?? null },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listUserBriefings(uid: string) {
  try {
    return await db
      .select({
        id: briefings.id,
        clientTrackId: briefings.clientTrackId,
        title: briefings.title,
        summary: briefings.summary,
        sourceCategory: briefings.sourceCategory,
        format: briefings.format,
        voice: briefings.voice,
        sourceWordCount: briefings.sourceWordCount,
        played: briefings.played,
        priorityScore: briefings.priorityScore,
        priorityCategory: briefings.priorityCategory,
        createdAt: briefings.createdAt,
        updatedAt: briefings.updatedAt,
      })
      .from(briefings)
      .innerJoin(users, eq(briefings.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(briefings.createdAt))
      .limit(100);
  } catch (error) {
    console.error('Database listUserBriefings failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertUserBriefing(
  uid: string,
  email: string,
  payload: {
    clientTrackId: string;
    title: string;
    summary: string;
    sourceCategory: string;
    format: string;
    voice: string;
    sourceWordCount: number;
    played: boolean;
    priorityScore?: number;
    priorityCategory?: string;
  }
) {
  try {
    const user = await getOrCreateUser(uid, email);
    const existing = await db
      .select({ id: briefings.id })
      .from(briefings)
      .where(
        and(
          eq(briefings.userId, user.id),
          eq(briefings.clientTrackId, payload.clientTrackId)
        )
      )
      .limit(1);

    if (existing.length > 0) {
      const updated = await db
        .update(briefings)
        .set({
          title: payload.title,
          summary: payload.summary,
          sourceCategory: payload.sourceCategory,
          format: payload.format,
          voice: payload.voice,
          sourceWordCount: payload.sourceWordCount,
          played: payload.played,
          priorityScore: payload.priorityScore ?? null,
          priorityCategory: payload.priorityCategory ?? null,
          updatedAt: new Date(),
        })
        .where(eq(briefings.id, existing[0].id))
        .returning();
      return updated[0];
    }

    const inserted = await db
      .insert(briefings)
      .values({
        userId: user.id,
        clientTrackId: payload.clientTrackId,
        title: payload.title,
        summary: payload.summary,
        sourceCategory: payload.sourceCategory,
        format: payload.format,
        voice: payload.voice,
        sourceWordCount: payload.sourceWordCount,
        played: payload.played,
        priorityScore: payload.priorityScore ?? null,
        priorityCategory: payload.priorityCategory ?? null,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Database upsertUserBriefing failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteUserBriefing(uid: string, clientTrackId: string) {
  try {
    const userRows = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);
    if (userRows.length === 0) return;

    await db
      .delete(briefings)
      .where(
        and(
          eq(briefings.userId, userRows[0].id),
          eq(briefings.clientTrackId, clientTrackId)
        )
      );
  } catch (error) {
    console.error('Database deleteUserBriefing failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function saveResearchRun(
  uid: string,
  email: string,
  payload: {
    interactionId: string;
    topic: string;
    status: string;
    reportMarkdown?: string;
  }
) {
  try {
    const user = await getOrCreateUser(uid, email);
    const existing = await db
      .select({ id: researchRuns.id })
      .from(researchRuns)
      .where(
        and(
          eq(researchRuns.userId, user.id),
          eq(researchRuns.interactionId, payload.interactionId)
        )
      )
      .limit(1);

    if (existing.length > 0) {
      const updated = await db
        .update(researchRuns)
        .set({
          status: payload.status,
          reportMarkdown: payload.reportMarkdown ?? null,
        })
        .where(eq(researchRuns.id, existing[0].id))
        .returning();
      return updated[0];
    }

    const inserted = await db
      .insert(researchRuns)
      .values({
        userId: user.id,
        interactionId: payload.interactionId,
        topic: payload.topic,
        status: payload.status,
        reportMarkdown: payload.reportMarkdown ?? null,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Database saveResearchRun failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listUserResearchRuns(uid: string) {
  try {
    return await db
      .select({
        id: researchRuns.id,
        interactionId: researchRuns.interactionId,
        topic: researchRuns.topic,
        status: researchRuns.status,
        reportMarkdown: researchRuns.reportMarkdown,
        createdAt: researchRuns.createdAt,
      })
      .from(researchRuns)
      .innerJoin(users, eq(researchRuns.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(researchRuns.createdAt))
      .limit(25);
  } catch (error) {
    console.error('Database listUserResearchRuns failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function saveMusicClip(
  uid: string,
  email: string,
  payload: { prompt: string; model: string; lyrics?: string }
) {
  try {
    const user = await getOrCreateUser(uid, email);
    const inserted = await db
      .insert(musicClips)
      .values({
        userId: user.id,
        prompt: payload.prompt,
        model: payload.model,
        lyrics: payload.lyrics ?? null,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Database saveMusicClip failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listUserMusicClips(uid: string) {
  try {
    return await db
      .select({
        id: musicClips.id,
        prompt: musicClips.prompt,
        model: musicClips.model,
        lyrics: musicClips.lyrics,
        createdAt: musicClips.createdAt,
      })
      .from(musicClips)
      .innerJoin(users, eq(musicClips.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(musicClips.createdAt))
      .limit(20);
  } catch (error) {
    console.error('Database listUserMusicClips failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
