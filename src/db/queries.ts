import crypto from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { accessRequests, admins, cameraFeedback, users } from './schema.ts';

export async function getOrCreateUser(uid: string, email: string) {
  try {
    const result = await db
      .insert(users)
      .values({ uid, email })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function isUserAdmin(uid: string): Promise<boolean> {
  try {
    const rows = await db
      .select({ uid: admins.uid })
      .from(admins)
      .where(eq(admins.uid, uid))
      .limit(1);
    return rows.length > 0;
  } catch (error) {
    console.error('Database admin lookup failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getAccessRequestByUid(uid: string) {
  try {
    const rows = await db
      .select()
      .from(accessRequests)
      .where(eq(accessRequests.uid, uid))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database access request lookup failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listAccessRequests(maxResults = 50) {
  try {
    return await db
      .select()
      .from(accessRequests)
      .orderBy(desc(accessRequests.createdAt))
      .limit(maxResults);
  } catch (error) {
    console.error('Database access requests list failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertAccessRequestForUser(params: {
  uid: string;
  email: string;
  name: string;
  info: string;
  photoUrl: string;
  recordingUrl: string;
}) {
  try {
    const userRow = await getOrCreateUser(params.uid, params.email);
    const existing = await getAccessRequestByUid(params.uid);

    if (!existing) {
      const inserted = await db
        .insert(accessRequests)
        .values({
          uid: params.uid,
          userId: userRow.id,
          email: params.email,
          name: params.name,
          info: params.info,
          photoUrl: params.photoUrl,
          recordingUrl: params.recordingUrl,
          status: 'pending',
        })
        .returning();
      return { record: inserted[0], created: true };
    }

    if (existing.status !== 'rejected') {
      throw new Error('Access request already exists and cannot be overwritten while pending or approved.');
    }

    const updated = await db
      .update(accessRequests)
      .set({
        name: params.name,
        info: params.info,
        photoUrl: params.photoUrl,
        recordingUrl: params.recordingUrl,
        status: 'pending',
        updatedAt: new Date(),
      })
      .where(eq(accessRequests.uid, params.uid))
      .returning();
    return { record: updated[0], created: false };
  } catch (error) {
    if (error instanceof Error && error.message.includes('cannot be overwritten')) {
      throw error;
    }
    console.error('Database access request upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateAccessRequestStatus(params: {
  requestId: string;
  adminUid: string;
  decision: 'approved' | 'rejected';
}) {
  try {
    const updated = await db
      .update(accessRequests)
      .set({
        status: params.decision,
        reviewedBy: params.adminUid,
        updatedAt: new Date(),
      })
      .where(eq(accessRequests.uid, params.requestId))
      .returning();
    return updated[0] ?? null;
  } catch (error) {
    console.error('Database access request review failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function insertCameraFeedback(params: {
  errorName: string;
  reason: string;
  mediaDevicesAvailable: boolean;
  note: string;
}) {
  try {
    const id = crypto.randomUUID();
    const inserted = await db
      .insert(cameraFeedback)
      .values({
        id,
        errorName: params.errorName,
        reason: params.reason,
        mediaDevicesAvailable: params.mediaDevicesAvailable,
        note: params.note,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Database camera feedback insert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listRecentCameraFeedback(maxResults = 30) {
  try {
    return await db
      .select()
      .from(cameraFeedback)
      .orderBy(desc(cameraFeedback.createdAt))
      .limit(maxResults);
  } catch (error) {
    console.error('Database camera feedback list failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
