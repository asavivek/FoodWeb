import { ActivityLog } from '../models/ActivityLog.js';

export async function recordActivity({
  actorId = null,
  actorRole = 'SYSTEM',
  action,
  targetType = '',
  targetId = '',
  metadata = {},
  req = null,
}) {
  try {
    await ActivityLog.create({
      actorId,
      actorRole,
      action,
      targetType,
      targetId: targetId ? String(targetId) : '',
      metadata,
      ipAddress: req?.ip || req?.headers?.['x-forwarded-for'] || '',
      userAgent: req?.headers?.['user-agent'] || '',
    });
  } catch (err) {
    // Non-blocking audit logging
    if (process.env.NODE_ENV !== 'test') {
      console.error('[ActivityLogError]', err.message);
    }
  }
}
