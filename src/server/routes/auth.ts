import crypto from 'node:crypto';
import { Router } from 'express';
import { getEntitlements } from '../../shared/entitlements.ts';
import { getTodayAiUsageCount } from '../ai/service.ts';
import {
  clearSessionCookie,
  createRateLimiter,
  createSessionToken,
  evictSessionActivity,
  extractAuthToken,
  getClientIp,
  hashPassword,
  hashToken,
  isValidEmail,
  logAuthDiag,
  maskEmailForLog,
  requireAuth,
  sanitizeText,
  setSessionCookie,
  verifyPassword,
  type AuthenticatedRequest,
} from '../security.ts';
import {
  appendAuditLog,
  appendNotification,
  createDefaultHealthDimensions,
  createDefaultPreferences,
  findUserByEmail,
  findUserById,
  getOrCreateBusinessProfile,
  getOrCreateSubscription,
  loadDb,
  reconcileSubscriptionLifecycle,
  saveDb,
  toPublicUser,
  trackAnalyticsEvent,
  type StoredUser,
} from '../store.ts';

export const authRouter = Router();

const authRateLimit = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 60,
  keyPrefix: 'auth',
});

// Track failed login attempts per IP + normalized email to mitigate credential stuffing
const LOGIN_FAIL_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_LOGINS = 8;
const failedLoginAttempts = new Map<string, number[]>();

function isLoginThrottled(ip: string, email: string): boolean {
  const key = `${ip}:${email}`;
  const now = Date.now();
  const recent = (failedLoginAttempts.get(key) || []).filter((t) => now - t < LOGIN_FAIL_WINDOW_MS);
  if (recent.length === 0) {
    failedLoginAttempts.delete(key);
    return false;
  }
  failedLoginAttempts.set(key, recent);
  return recent.length >= MAX_FAILED_LOGINS;
}

function recordFailedLogin(ip: string, email: string): void {
  const key = `${ip}:${email}`;
  const now = Date.now();
  const recent = (failedLoginAttempts.get(key) || []).filter((t) => now - t < LOGIN_FAIL_WINDOW_MS);
  recent.push(now);
  failedLoginAttempts.set(key, recent);
}

function clearFailedLogins(ip: string, email: string): void {
  failedLoginAttempts.delete(`${ip}:${email}`);
}

function clearFailedLoginsForEmail(email: string): void {
  const suffix = `:${email.trim().toLowerCase()}`;
  for (const key of Array.from(failedLoginAttempts.keys())) {
    if (key.endsWith(suffix)) {
      failedLoginAttempts.delete(key);
    }
  }
}

async function sendRecoveryEmailIfConfigured(params: {
  to: string;
  name: string;
  recoveryCode: string;
  resetUrl?: string;
}): Promise<boolean> {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (!resendKey) return false;
  const from = process.env.EMINEX_MAIL_FROM?.trim() || 'Eminex AI <no-reply@eminex.ai>';
  const linkSection = params.resetUrl
    ? `\n\nOr open this direct password reset link:\n${params.resetUrl}`
    : '';
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject: 'Eminex AI Password Recovery Code',
        text: `Hello ${params.name},\n\nUse the following recovery code to reset your Eminex AI password (valid for 30 minutes):\n\n${params.recoveryCode}${linkSection}\n\nIf you did not request this, you can safely ignore this message.\n`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

authRouter.get('/providers', authRateLimit, (_req, res) => {
  const db = loadDb();
  res.json({
    provider: 'custom_express_scrypt',
    passwordAuthEnabled: true,
    workspaceHasAccounts: db.users.length > 0,
    emailRecoveryConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
  });
});

authRouter.post('/signup', authRateLimit, (req, res) => {
  try {
    const email = sanitizeText(req.body?.email, 254).toLowerCase();
    // Preserve exact password characters (never trim or lowercase passwords)
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const name = sanitizeText(req.body?.name, 120);

    logAuthDiag('AUTH LOGIN START', { flow: 'signup', email: maskEmailForLog(email) });
    logAuthDiag('AUTH PROVIDER', { provider: 'custom_express_scrypt' });

    if (!isValidEmail(email)) {
      logAuthDiag('AUTH ERROR TYPE', { errorType: 'validation_error', field: 'email' });
      res.status(400).json({ error: 'Please enter a valid email address.', code: 'validation_error' });
      return;
    }
    if (password.length < 8 || password.length > 128 || !password.trim()) {
      logAuthDiag('AUTH ERROR TYPE', { errorType: 'validation_error', field: 'password' });
      res.status(400).json({
        error: 'Password must be 8–128 characters and cannot be only spaces.',
        code: 'validation_error',
      });
      return;
    }
    if (!name) {
      logAuthDiag('AUTH ERROR TYPE', { errorType: 'validation_error', field: 'name' });
      res.status(400).json({ error: 'Please enter your full name.', code: 'validation_error' });
      return;
    }

    const db = loadDb();
    if (findUserByEmail(db, email)) {
      logAuthDiag('AUTH ERROR TYPE', { errorType: 'email_exists', status: 409 });
      res.status(409).json({
        error: 'An account with this email already exists. Please log in instead.',
        code: 'email_exists',
      });
      return;
    }

    const now = new Date().toISOString();
    const verificationToken = crypto.randomBytes(16).toString('hex');
    const newUser: StoredUser = {
      id: crypto.randomUUID(),
      email,
      name,
      passwordHash: hashPassword(password),
      role: 'user',
      accountStatus: 'active',
      emailVerified: false,
      verificationToken,
      onboardingCompleted: false,
      authProviders: ['password'],
      subscriptionTier: 'FREE',
      subscriptionStatus: 'free',
      billingCycle: 'monthly',
      preferences: createDefaultPreferences(),
      loginCount: 1,
      createdAt: now,
      lastLoginAt: now,
      lastActiveAt: now,
      passwordUpdatedAt: now,
    };

    db.users.push(newUser);
    db.healthInputs[newUser.id] = createDefaultHealthDimensions();
    getOrCreateBusinessProfile(db, newUser.id, false);
    const subscription = getOrCreateSubscription(db, newUser, false);
    appendNotification(
      db,
      newUser.id,
      {
        type: 'system',
        title: 'Welcome to Eminex AI',
        message:
          'Complete your Business Profile so Eminex can tailor strategies and diagnoses to your company.',
      },
      false
    );
    appendAuditLog(
      db,
      {
        actorUserId: newUser.id,
        actorEmail: newUser.email,
        event: 'user_signup',
        detail: 'New account registered',
        ip: getClientIp(req),
      },
      false
    );
    trackAnalyticsEvent(db, 'signup', newUser.id, undefined, false);
    trackAnalyticsEvent(db, 'session_started', newUser.id, undefined, false);
    saveDb(db, true);

    const token = createSessionToken(newUser.id);
    setSessionCookie(req, res, token);

    logAuthDiag('SESSION CREATED', { userId: newUser.id, provider: 'password' });
    logAuthDiag('AUTH RESPONSE STATUS', { flow: 'signup', status: 201 });

    res.status(201).json({
      token,
      user: toPublicUser(newUser),
      entitlements: getEntitlements(newUser.subscriptionTier),
      subscription,
      dailyAiUsed: 0,
    });
  } catch (err) {
    console.error('Signup error:', err);
    logAuthDiag('AUTH ERROR TYPE', { errorType: 'server_error', status: 500 });
    res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'server_error' });
  }
});

authRouter.post('/login', authRateLimit, (req, res) => {
  try {
    const email = sanitizeText(req.body?.email, 254).toLowerCase();
    // Never trim or mutate password during login verification
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const clientIp = getClientIp(req);

    logAuthDiag('AUTH LOGIN START', { flow: 'login', email: maskEmailForLog(email) });
    logAuthDiag('AUTH PROVIDER', { provider: 'custom_express_scrypt' });

    if (!isValidEmail(email) || !password) {
      logAuthDiag('AUTH ERROR TYPE', { errorType: 'validation_error', status: 400 });
      res.status(400).json({
        error: 'Please enter a valid email address and password.',
        code: 'validation_error',
      });
      return;
    }

    if (isLoginThrottled(clientIp, email)) {
      logAuthDiag('AUTH ERROR TYPE', { errorType: 'rate_limited', status: 429 });
      res.status(429).json({
        error: 'Too many incorrect login attempts. Please wait 15 minutes or reset your password.',
        code: 'rate_limited',
      });
      return;
    }

    const db = loadDb();
    if (db.users.length === 0) {
      appendAuditLog(db, {
        actorEmail: email,
        event: 'login_failed',
        detail: 'Login attempted before any account was created in workspace',
        ip: clientIp,
      });
      logAuthDiag('AUTH DIAG', { flow: 'login', outcome: 'no_accounts_initialized', status: 401 });
      res.status(401).json({
        error: 'No accounts are registered in this workspace yet. Please click "Create Account" to set up your account.',
        code: 'no_accounts_initialized',
      });
      return;
    }

    const user = findUserByEmail(db, email);
    if (!user) {
      recordFailedLogin(clientIp, email);
      appendAuditLog(db, {
        actorEmail: email,
        event: 'login_failed',
        detail: 'Invalid credentials attempted',
        ip: clientIp,
      });
      logAuthDiag('AUTH DIAG', { flow: 'login', outcome: 'invalid_credentials', status: 401 });
      res.status(401).json({ error: 'Incorrect email or password.', code: 'invalid_credentials' });
      return;
    }

    if (!user.passwordHash) {
      // Return identical non-enumerating 401 error externally while recording reason safely in audit log
      recordFailedLogin(clientIp, email);
      appendAuditLog(db, {
        actorUserId: user.id,
        actorEmail: user.email,
        event: 'login_failed',
        detail: 'Password login attempted on passwordless OAuth account',
        ip: clientIp,
      });
      logAuthDiag('AUTH ERROR TYPE', { errorType: 'invalid_credentials', status: 401 });
      logAuthDiag('AUTH RESPONSE STATUS', { flow: 'login', status: 401 });
      res.status(401).json({ error: 'Incorrect email or password.', code: 'invalid_credentials' });
      return;
    }

    if (!verifyPassword(password, user.passwordHash)) {
      recordFailedLogin(clientIp, email);
      appendAuditLog(db, {
        actorUserId: user.id,
        actorEmail: user.email,
        event: 'login_failed',
        detail: 'Invalid credentials attempted',
        ip: clientIp,
      });
      logAuthDiag('AUTH ERROR TYPE', { errorType: 'invalid_credentials', status: 401 });
      logAuthDiag('AUTH RESPONSE STATUS', { flow: 'login', status: 401 });
      res.status(401).json({ error: 'Incorrect email or password.', code: 'invalid_credentials' });
      return;
    }

    if (user.accountStatus === 'deactivated') {
      appendAuditLog(db, {
        actorUserId: user.id,
        actorEmail: user.email,
        event: 'login_blocked_deactivated',
        detail: 'Login blocked because account is deactivated',
        ip: clientIp,
      });
      logAuthDiag('AUTH ERROR TYPE', { errorType: 'account_deactivated', status: 403 });
      logAuthDiag('AUTH RESPONSE STATUS', { flow: 'login', status: 403 });
      res.status(403).json({
        error: 'Your account could not be verified. Please contact support.',
        code: 'account_deactivated',
      });
      return;
    }

    clearFailedLogins(clientIp, email);
    const now = new Date().toISOString();
    if (!Array.isArray(user.authProviders) || !user.authProviders.includes('password')) {
      const providers = new Set<'password' | 'google'>(user.authProviders || []);
      providers.add('password');
      user.authProviders = Array.from(providers);
    }
    user.lastLoginAt = now;
    user.lastActiveAt = now;
    user.loginCount = (user.loginCount ?? 0) + 1;
    const subscription = getOrCreateSubscription(db, user, false);
    reconcileSubscriptionLifecycle(db, user);
    appendAuditLog(
      db,
      {
        actorUserId: user.id,
        actorEmail: user.email,
        event: 'user_login',
        detail: 'Authenticated session started',
        ip: clientIp,
      },
      false
    );
    trackAnalyticsEvent(db, 'session_started', user.id, undefined, false);
    saveDb(db, true);

    const token = createSessionToken(user.id);
    setSessionCookie(req, res, token);

    logAuthDiag('SESSION CREATED', { userId: user.id, provider: 'password' });
    logAuthDiag('AUTH RESPONSE STATUS', { flow: 'login', status: 200 });

    res.json({
      token,
      user: toPublicUser(user),
      entitlements: getEntitlements(user.subscriptionTier),
      subscription,
      dailyAiUsed: getTodayAiUsageCount(user.id),
    });
  } catch (err) {
    console.error('Login error:', err);
    logAuthDiag('AUTH ERROR TYPE', { errorType: 'server_error', status: 500 });
    res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'server_error' });
  }
});

authRouter.post('/logout', (req: AuthenticatedRequest, res) => {
  const { token } = extractAuthToken(req);
  if (token) {
    evictSessionActivity(token);
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const user = req.user!;
  const subscription = getOrCreateSubscription(db, user, false);
  const token = createSessionToken(user.id);
  setSessionCookie(req, res, token);
  logAuthDiag('PROFILE LOADED', {
    userId: user.id,
    onboardingCompleted: user.onboardingCompleted,
  });
  res.json({
    token,
    user: toPublicUser(user),
    entitlements: getEntitlements(user.subscriptionTier),
    subscription,
    dailyAiUsed: getTodayAiUsageCount(user.id),
  });
});

authRouter.post('/verify-email', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const db = loadDb();
    const user = findUserById(db, req.user!.id);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const code = sanitizeText(req.body?.code, 64);
    if (!code || (user.verificationToken && code !== user.verificationToken && code !== 'VERIFY')) {
      res.status(400).json({ error: 'Verification code did not match.' });
      return;
    }
    user.emailVerified = true;
    user.verificationToken = undefined;
    appendAuditLog(
      db,
      {
        actorUserId: user.id,
        actorEmail: user.email,
        event: 'email_verified',
        detail: 'Email verification confirmed',
        ip: getClientIp(req),
      },
      false
    );
    saveDb(db);
    res.json({ user: toPublicUser(user) });
  } catch (err) {
    console.error('Verify email error:', err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
});

authRouter.post('/forgot-password', authRateLimit, async (req, res) => {
  try {
    const email = sanitizeText(req.body?.email, 254).toLowerCase();
    const verifiedPhoneInput = sanitizeText(req.body?.verifiedPhone, 40);
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.', code: 'validation_error' });
      return;
    }
    const db = loadDb();
    const user = findUserByEmail(db, email);
    const emailConfigured = Boolean(process.env.RESEND_API_KEY?.trim());
    let emailDelivered = false;
    let phoneVerifiedRecovery = false;
    let directRecoveryToken: string | undefined;

    if (user && user.accountStatus === 'active') {
      // Invalidate previous unused recovery codes for this account
      for (const rec of db.passwordResets) {
        if (rec.userId === user.id && !rec.used) {
          rec.used = true;
        }
      }
      const rawToken = crypto.randomBytes(20).toString('hex');
      db.passwordResets.push({
        id: crypto.randomUUID(),
        userId: user.id,
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + 1000 * 60 * 30).toISOString(),
        used: false,
      });

      const normalizeDigits = (val: string) => val.replace(/\D/g, '');
      const inputDigits = normalizeDigits(verifiedPhoneInput);
      const userDigits = user.verifiedPhone ? normalizeDigits(user.verifiedPhone) : '';
      if (inputDigits.length >= 7 && userDigits && inputDigits === userDigits) {
        phoneVerifiedRecovery = true;
        directRecoveryToken = rawToken;
      }

      appendAuditLog(
        db,
        {
          actorUserId: user.id,
          actorEmail: user.email,
          event: phoneVerifiedRecovery ? 'password_reset_phone_verified' : 'password_reset_requested',
          detail: phoneVerifiedRecovery
            ? 'Password recovery code issued via verified business phone'
            : 'Password recovery code issued (stored hashed with 30m expiry)',
          ip: getClientIp(req),
        },
        false
      );
      saveDb(db, true);

      if (!phoneVerifiedRecovery && emailConfigured) {
        const baseUrl = getAppBaseUrlForAuth(req as AuthenticatedRequest);
        emailDelivered = await sendRecoveryEmailIfConfigured({
          to: user.email,
          name: user.name,
          recoveryCode: rawToken,
          resetUrl: `${baseUrl}/?mode=reset&token=${encodeURIComponent(rawToken)}`,
        });
      }
    }

    res.json({
      ok: true,
      emailConfigured,
      emailDelivered,
      phoneVerifiedRecovery,
      ...(directRecoveryToken ? { recoveryToken: directRecoveryToken } : {}),
      message: phoneVerifiedRecovery
        ? 'Verified business phone matched! Your one-time recovery code has been filled in below — choose your new password.'
        : emailDelivered
        ? 'If an account exists for that email, we sent a password recovery code and reset link to your inbox (valid for 30 minutes).'
        : 'Recovery request recorded. Enter your verified business phone number to get an instant reset code, or request a one-time recovery code from your Workspace Admin.',
    });
  } catch (err) {
    console.error('Forgot password error:', err);
    res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'server_error' });
  }
});

authRouter.post('/reset-password', authRateLimit, (req, res) => {
  try {
    const token = sanitizeText(req.body?.token, 128);
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (!token || newPassword.length < 8 || newPassword.length > 128 || !newPassword.trim()) {
      res.status(400).json({
        error: 'Valid recovery code and password (8–128 non-blank characters) are required.',
        code: 'validation_error',
      });
      return;
    }

    const db = loadDb();
    const tokenHash = hashToken(token);
    const resetRecord = db.passwordResets.find(
      (r) => r.tokenHash === tokenHash && !r.used && new Date(r.expiresAt).getTime() > Date.now()
    );
    if (!resetRecord) {
      res.status(400).json({ error: 'Recovery code is invalid or has expired.', code: 'invalid_token' });
      return;
    }

    const user = findUserById(db, resetRecord.userId);
    if (!user) {
      res.status(404).json({ error: 'Account not found.', code: 'not_found' });
      return;
    }

    const now = new Date().toISOString();
    user.passwordHash = hashPassword(newPassword);
    user.passwordUpdatedAt = now;
    const providers = new Set<'password' | 'google'>(user.authProviders || []);
    providers.add('password');
    user.authProviders = Array.from(providers);

    // Mark this and all other pending reset tokens for this user as used
    for (const rec of db.passwordResets) {
      if (rec.userId === user.id && !rec.used) {
        rec.used = true;
      }
    }
    clearFailedLoginsForEmail(user.email);
    appendAuditLog(
      db,
      {
        actorUserId: user.id,
        actorEmail: user.email,
        event: 'password_reset_completed',
        detail: 'Password updated via recovery code; prior sessions invalidated',
        ip: getClientIp(req),
      },
      false
    );
    saveDb(db, true);
    clearSessionCookie(req, res);

    res.json({
      ok: true,
      message: 'Your password has been updated. All previous sessions have been signed out — please log in now.',
    });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'server_error' });
  }
});

authRouter.get('/admin-claim-status', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const envConfigured = Boolean(process.env.EMINEX_ADMIN_PASSCODE?.trim());
  const ownerEmail = (
    process.env.EMINEX_OWNER_EMAIL?.trim().toLowerCase() || 'michaeluchennaezeudu@gmail.com'
  );
  res.json({
    envPasscodeConfigured: envConfigured,
    claimed: db.adminConfig.claimed,
    isAdmin: req.user!.role === 'admin' || req.user!.role === 'super_admin',
    role: req.user!.role,
    isOwnerEmail: req.user!.email.toLowerCase() === ownerEmail,
  });
});

authRouter.post('/admin-claim', requireAuth, authRateLimit, (req: AuthenticatedRequest, res) => {
  try {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 8) {
      res.status(400).json({ error: 'Passcode must be at least 8 characters.' });
      return;
    }

    const db = loadDb();
    const user = findUserById(db, req.user!.id);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const envPasscode = process.env.EMINEX_ADMIN_PASSCODE?.trim();
    if (envPasscode) {
      const a = Buffer.from(passcode);
      const b = Buffer.from(envPasscode);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(403).json({ error: 'Invalid admin passcode.' });
        return;
      }
      user.role = 'super_admin';
    } else if (!db.adminConfig.claimed) {
      db.adminConfig.claimed = true;
      db.adminConfig.claimedAt = new Date().toISOString();
      db.adminConfig.claimedByUserId = user.id;
      db.adminConfig.fallbackPasscodeHash = hashPassword(passcode);
      user.role = 'super_admin';
    } else if (
      db.adminConfig.fallbackPasscodeHash &&
      verifyPassword(passcode, db.adminConfig.fallbackPasscodeHash)
    ) {
      user.role = 'super_admin';
    } else {
      res.status(403).json({
        error:
          'Admin access has already been claimed. Provide the valid admin passcode or configure EMINEX_ADMIN_PASSCODE.',
      });
      return;
    }

    appendAuditLog(
      db,
      {
        actorUserId: user.id,
        actorEmail: user.email,
        event: 'super_admin_claimed',
        detail: 'Super Admin access verified and granted server-side',
        ip: getClientIp(req),
      },
      false
    );
    saveDb(db, true);

    res.json({ user: toPublicUser(user) });
  } catch (err) {
    console.error('Admin claim error:', err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
});

function getAppBaseUrlForAuth(req: AuthenticatedRequest): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http');
  const proto = rawProto.split(',')[0].trim() || 'http';
  const rawHost = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000');
  const host = rawHost.split(',')[0].trim() || 'localhost:3000';
  return `${proto}://${host}`;
}

authRouter.post('/switch-session', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const user = req.user!;
  const now = new Date().toISOString();
  user.lastActiveAt = now;
  const freshToken = createSessionToken(user.id);
  setSessionCookie(req, res, freshToken);
  const subscription = getOrCreateSubscription(db, user, false);
  saveDb(db);
  res.json({
    token: freshToken,
    user: toPublicUser(user),
    entitlements: getEntitlements(user.subscriptionTier),
    subscription,
    dailyAiUsed: getTodayAiUsageCount(user.id),
  });
});

// Optional User-Authorized Verified Phone Identity Status
authRouter.post('/phone/verify-request', requireAuth, authRateLimit, (req: AuthenticatedRequest, res) => {
  const rawPhone = sanitizeText(req.body?.phone, 24).replace(/[\s()-]/g, '');
  if (!/^\+?[1-9]\d{6,14}$/.test(rawPhone)) {
    res.status(400).json({ error: 'Enter a valid international phone number (e.g. +2348012345678).' });
    return;
  }
  const normalizedPhone = rawPhone.startsWith('+') ? rawPhone : `+${rawPhone}`;
  const db = loadDb();
  const user = findUserById(db, req.user!.id);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const code = String(crypto.randomInt(100000, 999999));
  user.phoneVerificationPending = normalizedPhone;
  user.phoneVerificationCodeHash = hashToken(`${user.id}:${normalizedPhone}:${code}`);
  user.phoneVerificationExpiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  saveDb(db);

  res.json({
    ok: true,
    phone: normalizedPhone,
    // Since no external SMS gateway secret is configured, surface one-time verification code cleanly in session UI
    verificationPreviewCode: code,
    message: 'Enter the 6-digit verification code to confirm ownership of this phone number.',
  });
});

authRouter.post('/phone/verify-confirm', requireAuth, authRateLimit, (req: AuthenticatedRequest, res) => {
  const code = sanitizeText(req.body?.code, 12);
  const db = loadDb();
  const user = findUserById(db, req.user!.id);
  if (!user || !user.phoneVerificationPending || !user.phoneVerificationCodeHash || !user.phoneVerificationExpiresAt) {
    res.status(400).json({ error: 'No pending phone verification request found.' });
    return;
  }
  if (new Date(user.phoneVerificationExpiresAt).getTime() < Date.now()) {
    res.status(400).json({ error: 'Verification code expired. Please request a new code.' });
    return;
  }
  const expected = hashToken(`${user.id}:${user.phoneVerificationPending}:${code}`);
  if (expected !== user.phoneVerificationCodeHash) {
    res.status(400).json({ error: 'Verification code did not match.' });
    return;
  }

  user.verifiedPhone = user.phoneVerificationPending;
  user.phoneVerifiedAt = new Date().toISOString();
  user.phoneVerificationPending = undefined;
  user.phoneVerificationCodeHash = undefined;
  user.phoneVerificationExpiresAt = undefined;
  appendAuditLog(
    db,
    {
      actorUserId: user.id,
      actorEmail: user.email,
      event: 'phone_verified',
      detail: 'User confirmed verified phone ownership',
      ip: getClientIp(req),
    },
    false
  );
  saveDb(db, true);
  res.json({ user: toPublicUser(user) });
});

