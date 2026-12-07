/**
 * One-Time Admin Password Rotation Utility
 *
 * Safely rotates the administrator password without deleting the admin account
 * and revokes all existing refresh tokens for that account.
 *
 * Usage:
 *   NEW_ADMIN_PASSWORD="<strong-password>" node server/src/utils/rotateAdminPassword.js
 *   (or run interactively without env var to enter password in terminal)
 */
import readline from 'readline';
import { connectDB, disconnectDB } from '../config/db.js';
import { User } from '../models/User.js';
import { ActivityLog } from '../models/ActivityLog.js';
import { ROLES } from './constants.js';
import { strongPasswordSchema } from '../validators/authValidators.js';

function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function rotateAdminPassword() {
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@foodweb.app').toLowerCase().trim();
  const newPassword =
    process.env.NEW_ADMIN_PASSWORD ||
    (await promptHidden(`Enter new strong password for ${adminEmail}: `));

  const parsed = strongPasswordSchema.safeParse(newPassword);
  if (!parsed.success) {
    console.error('Password validation failed:', parsed.error.issues[0]?.message);
    process.exit(1);
  }

  await connectDB();

  const admin = await User.findOne({ email: adminEmail, role: ROLES.ADMIN }).select(
    '+password +refreshTokens'
  );
  if (!admin) {
    console.error(`Admin account not found for ${adminEmail}.`);
    await disconnectDB();
    process.exit(1);
  }

  admin.password = parsed.data;
  admin.refreshTokens = []; // Revoke all existing refresh sessions
  await admin.save();

  await ActivityLog.create({
    actorId: admin._id,
    actorRole: ROLES.ADMIN,
    action: 'ADMIN_PASSWORD_ROTATED',
    targetType: 'User',
    targetId: admin._id.toString(),
    metadata: { email: adminEmail },
  });

  console.log(`Password rotated and all active sessions revoked for ${adminEmail}.`);
  await disconnectDB();
}

rotateAdminPassword().catch(async (err) => {
  console.error('Admin password rotation failed:', err.message);
  await disconnectDB().catch(() => {});
  process.exit(1);
});
