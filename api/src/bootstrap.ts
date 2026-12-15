import type { FastifyInstance } from 'fastify';
import { countUsers, createAccount } from './auth/accounts';

/**
 * First run: create the admin from LISTD_ADMIN_* if given, otherwise print a setup code
 * for the "Create your account" screen.
 */
export async function firstRun(app: FastifyInstance) {
  const { db, setup, config } = app.listd;
  if (!config.LISTD_SECRET || countUsers(db) > 0) return;

  const { LISTD_ADMIN_USERNAME: username, LISTD_ADMIN_EMAIL: email, LISTD_ADMIN_PIN: pin } = config;
  if (username && email && pin) {
    try {
      const user = await createAccount(db, { username, email, pin }, { secret: config.LISTD_SECRET, defaultTimezone: config.LISTD_DEFAULT_TZ });
      app.log.info({ username: user.username }, 'first user created from LISTD_ADMIN_* variables');
      return;
    } catch (err) {
      app.log.error({ err: String(err) }, 'could not create the user from LISTD_ADMIN_*; falling back to a setup code');
    }
  } else if (username || email || pin) {
    app.log.warn('LISTD_ADMIN_USERNAME, LISTD_ADMIN_EMAIL and LISTD_ADMIN_PIN must all be set; using a setup code instead');
  }
  setup.issue();
}
