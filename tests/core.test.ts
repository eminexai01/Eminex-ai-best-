import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';

// Configure isolated temporary database before importing server modules
const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'eminex-test-'));
process.env.EMINEX_DATA_DIR = TEST_DATA_DIR;
process.env.EMINEX_ADMIN_PASSCODE = 'EminexSuperAdminPass99!';

const { createSessionToken, hashPassword, verifyPassword, verifySessionToken } = await import(
  '../src/server/security.ts'
);
const {
  canAccessFeature,
  canAccessLanguage,
  getAnnualEquivalentUsd,
  getAnnualSavingsPercent,
  getEntitlements,
  getFlutterwavePlanEnvKeys,
  PLAN_CATALOG,
  PUBLIC_ORDERED_TIERS,
} = await import('../src/shared/entitlements.ts');
const { authRouter } = await import('../src/server/routes/auth.ts');
const { workspaceRouter } = await import('../src/server/routes/workspace.ts');
const { adminRouter, clearExchangeRateCache, computeAdminMetrics, publicAndBillingRouter } = await import(
  '../src/server/routes/billingAndAdmin.ts'
);
const { phase2Router } = await import('../src/server/routes/phase2.ts');
const { flushDb, loadDb, saveDb } = await import('../src/server/store.ts');

function extractCookieToken(setCookieHeader: string | null): string {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header');
  const match = setCookieHeader.match(/eminex_session=([^;]+)/);
  assert.ok(match, 'Expected eminex_session cookie');
  return decodeURIComponent(match[1]);
}

test.after(async () => {
  await flushDb();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

test('password hashing uses salted scrypt and verifies securely', () => {
  const hash1 = hashPassword('EminexSecurePass123!');
  const hash2 = hashPassword('EminexSecurePass123!');
  assert.notEqual(hash1, hash2, 'Salts must be unique per hash');
  assert.equal(verifyPassword('EminexSecurePass123!', hash1), true);
  assert.equal(verifyPassword('WrongPassword', hash1), false);
});

test('HMAC session token creation and verification rejects tampering', () => {
  const token = createSessionToken('user-abc-123');
  const verified = verifySessionToken(token);
  assert.ok(verified);
  assert.equal(verified?.sub, 'user-abc-123');

  const tampered = token.slice(0, -4) + 'xxxx';
  assert.equal(verifySessionToken(tampered), null);
});

test('centralized subscription entitlements enforce tier boundaries & pricing', () => {
  assert.deepEqual(PUBLIC_ORDERED_TIERS, [
    'FREE',
    'STARTER',
    'GROWTH',
    'PRO',
  ]);
  assert.equal(getEntitlements('FREE').dailyAiRequests, 15);
  assert.equal(getEntitlements('FREE').monthlyPriceUsd, 0);
  assert.equal(getEntitlements('FREE').annualPriceUsd, 0);
  assert.equal(getEntitlements('STARTER').monthlyPriceUsd, 20);
  assert.equal(getEntitlements('STARTER').annualPriceUsd, 240);
  assert.equal(getEntitlements('GROWTH').name, 'Business');
  assert.equal(getEntitlements('GROWTH').monthlyPriceUsd, 50);
  assert.equal(getEntitlements('GROWTH').annualPriceUsd, 600);
  assert.equal(getEntitlements('PRO').monthlyPriceUsd, 100);
  assert.equal(getEntitlements('PRO').annualPriceUsd, 1200);
  assert.equal(getEntitlements('PRO').recommended, true);
  assert.equal(getEntitlements('EXPERTISE').monthlyPriceUsd, 250);
  assert.equal(getEntitlements('EXPERTISE').annualPriceUsd, 3000);
  assert.equal(getEntitlements('ENTERPRISE').monthlyPriceUsd, 500);
  assert.equal(getEntitlements('ENTERPRISE').annualPriceUsd, 6000);

  // Legacy tier name normalization & Flutterwave env var mapping
  assert.equal(getEntitlements('BUSINESS').tier, 'GROWTH');
  assert.equal(getEntitlements('BUSINESS').name, 'Business');
  assert.equal(getEntitlements('BUSINESS').monthlyPriceUsd, 50);
  assert.equal(getEntitlements('PROFESSIONAL').tier, 'EXPERTISE');
  assert.equal(getEntitlements('PROFESSIONAL').monthlyPriceUsd, 250);
  assert.deepEqual(getFlutterwavePlanEnvKeys('STARTER', 'monthly'), ['FLW_PLAN_STARTER_MONTHLY']);
  assert.deepEqual(getFlutterwavePlanEnvKeys('GROWTH', 'monthly'), [
    'FLW_PLAN_BUSINESS_MONTHLY',
    'FLW_PLAN_GROWTH_MONTHLY',
  ]);
  assert.deepEqual(getFlutterwavePlanEnvKeys('GROWTH', 'annual'), [
    'FLW_PLAN_BUSINESS_ANNUAL',
    'FLW_PLAN_GROWTH_ANNUAL',
  ]);
  assert.deepEqual(getFlutterwavePlanEnvKeys('PRO', 'annual'), ['FLW_PLAN_PRO_ANNUAL']);

  assert.equal(getAnnualEquivalentUsd(PLAN_CATALOG.PRO), 1200);
  assert.equal(getAnnualSavingsPercent(PLAN_CATALOG.PRO), 0);
  assert.equal(canAccessFeature('FREE', 'counselor'), true);
  assert.equal(canAccessFeature('FREE', 'currencyConverter'), true);
  assert.equal(canAccessFeature('FREE', 'documentIntelligence'), false);
  assert.equal(canAccessFeature('STARTER', 'workbenches'), true);
  assert.equal(canAccessFeature('GROWTH', 'marketIntelligence'), true);
  assert.equal(canAccessFeature('GROWTH', 'documentIntelligence'), false);
  assert.equal(canAccessFeature('PRO', 'documentIntelligence'), true);
  assert.equal(canAccessFeature('PRO', 'researchAndReports'), true);

  // Language tier gating (Pro includes all 9 built-in languages)
  assert.equal(canAccessLanguage('FREE', 'en'), true);
  assert.equal(canAccessLanguage('FREE', 'pcm'), true);
  assert.equal(canAccessLanguage('FREE', 'ha'), false);
  assert.equal(canAccessLanguage('STARTER', 'ha'), true);
  assert.equal(canAccessLanguage('GROWTH', 'yo'), true);
  assert.equal(canAccessLanguage('GROWTH', 'ig'), true);
  assert.equal(canAccessLanguage('PRO', 'fr'), true);
  assert.equal(canAccessLanguage('PRO', 'sw'), true);
  assert.equal(canAccessLanguage('PRO', 'ar'), true);
  assert.equal(canAccessLanguage('PRO', 'am'), true);
  assert.equal(canAccessLanguage('EXPERTISE', 'custom'), false);
  assert.equal(canAccessLanguage('ENTERPRISE', 'custom'), true);
});

test('end-to-end persistence, Flutterwave payment verification, webhook idempotency & admin metrics', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api', publicAndBillingRouter);
  app.use('/api', workspaceRouter);
  app.use('/api/admin', adminRouter);

  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const originalFetch = globalThis.fetch;

  try {
    // 1. Signup customer
    const signupRes = await originalFetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ada Founder',
        email: 'ada@acme.io',
        password: 'FounderPassword123!',
      }),
    });
    assert.equal(signupRes.status, 201);
    const customerCookie = extractCookieToken(signupRes.headers.get('set-cookie'));
    const signupJson = (await signupRes.json()) as any;
    assert.equal(signupJson.user.subscriptionTier, 'FREE');
    assert.equal(signupJson.user.accountStatus, 'active');

    const customerHeaders = {
      'Content-Type': 'application/json',
      Cookie: `eminex_session=${encodeURIComponent(customerCookie)}`,
      'X-Requested-With': 'XMLHttpRequest',
    };

    // CSRF validation blocks cookie mutations lacking Origin or X-Requested-With
    const csrfBlockedRes = await originalFetch(`${baseUrl}/api/onboarding`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `eminex_session=${encodeURIComponent(customerCookie)}`,
      },
      body: JSON.stringify({ companyName: 'Blocked', industry: 'Tech' }),
    });
    assert.equal(csrfBlockedRes.status, 403);

    // 2. Onboarding & Business Profile Save + Retrieval Persistence
    const onboardRes = await originalFetch(`${baseUrl}/api/onboarding`, {
      method: 'POST',
      headers: customerHeaders,
      body: JSON.stringify({
        companyName: 'Acme Logistics',
        industry: 'Supply Chain',
        businessStage: 'Growth',
        businessModel: 'B2B SaaS',
        goalsSummary: 'Reach $50k MRR',
      }),
    });
    assert.equal(onboardRes.status, 200);

    const profileSaveRes = await originalFetch(`${baseUrl}/api/business-profile`, {
      method: 'PUT',
      headers: customerHeaders,
      body: JSON.stringify({
        companyName: 'Acme Logistics Ltd',
        industry: 'Supply Chain & Freight',
        additionalContext: 'Expanding into West Africa',
      }),
    });
    assert.equal(profileSaveRes.status, 200);
    const savedProfile = ((await profileSaveRes.json()) as any).profile;
    assert.equal(savedProfile.companyName, 'Acme Logistics Ltd');

    const overviewRes = await originalFetch(`${baseUrl}/api/overview`, {
      headers: { Cookie: `eminex_session=${encodeURIComponent(customerCookie)}` },
    });
    assert.equal(overviewRes.status, 200);
    const overviewData = (await overviewRes.json()) as any;
    assert.equal(overviewData.profile.companyName, 'Acme Logistics Ltd');
    assert.equal(overviewData.profile.industry, 'Supply Chain & Freight');

    // 3. Regular user cannot access admin endpoints
    const forbiddenAdmin = await originalFetch(`${baseUrl}/api/admin/metrics`, {
      headers: { Cookie: `eminex_session=${encodeURIComponent(customerCookie)}` },
    });
    assert.equal(forbiddenAdmin.status, 403);

    // 4. Checkout unconfigured behavior never grants free upgrade
    delete process.env.FLUTTERWAVE_SECRET_KEY;
    const uncfgCheckout = await originalFetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: customerHeaders,
      body: JSON.stringify({ tier: 'PRO', billingCycle: 'monthly' }),
    });
    assert.equal(uncfgCheckout.status, 200);
    const uncfgJson = (await uncfgCheckout.json()) as any;
    assert.equal(uncfgJson.configured, false);
    assert.ok(uncfgJson.txRef);

    // Confirm metrics exclude unverified/pending payments from verified MRR/revenue
    const metricsBeforePay = computeAdminMetrics(loadDb(), '30d');
    assert.equal(metricsBeforePay.subscriptionsAndRevenue.verifiedMrrUsd, 0);
    assert.equal(metricsBeforePay.subscriptionsAndRevenue.totalVerifiedRevenueUsd, 0);
    assert.equal(metricsBeforePay.subscriptionsAndRevenue.pendingPaymentsCount, 1);

    // 5. Configure Flutterwave + mock gateway responses
    process.env.FLUTTERWAVE_SECRET_KEY = 'FLWSECK_TEST-mock';
    process.env.FLUTTERWAVE_WEBHOOK_HASH = 'flw-webhook-secret-hash';

    let lastPaidTxRef = '';
    let lastPaidAmount = 107.5;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://api.flutterwave.com/v3/transactions/fee')) {
        return new Response(
          JSON.stringify({
            status: 'success',
            data: { fee: 0, stamp_duty: 0 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://api.flutterwave.com/v3/payments')) {
        return new Response(
          JSON.stringify({
            status: 'success',
            data: { link: 'https://checkout.flutterwave.com/v3/hosted/pay/mock123' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/transactions/verify_by_reference') || url.includes('/transactions/999001/verify')) {
        const refMatch = url.match(/tx_ref=([^&]+)/);
        const txRef = refMatch ? decodeURIComponent(refMatch[1]) : lastPaidTxRef;
        return new Response(
          JSON.stringify({
            status: 'success',
            data: {
              id: 999001,
              status: 'successful',
              amount: lastPaidAmount,
              currency: 'USD',
              tx_ref: txRef,
              customer: { email: 'ada@acme.io' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input, init);
    };

    const checkoutRes = await originalFetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: customerHeaders,
      body: JSON.stringify({ tier: 'PRO', billingCycle: 'monthly' }),
    });
    assert.equal(checkoutRes.status, 200);
    const checkoutJson = (await checkoutRes.json()) as any;
    assert.equal(checkoutJson.configured, true);
    assert.equal(checkoutJson.applicableTax, 7.5);
    assert.equal(checkoutJson.totalPayable, 107.5);
    lastPaidTxRef = checkoutJson.txRef;
    lastPaidAmount = checkoutJson.totalPayable;

    // Invalid webhook signature returns 401
    const badWebhook = await originalFetch(`${baseUrl}/api/billing/webhook/flutterwave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'verif-hash': 'wrong-signature',
      },
      body: JSON.stringify({
        event: 'charge.completed',
        data: { id: 999001, tx_ref: lastPaidTxRef, status: 'successful' },
      }),
    });
    assert.equal(badWebhook.status, 401);

    // Valid webhook verifies & activates PRO subscription
    const goodWebhook = await originalFetch(`${baseUrl}/api/billing/webhook/flutterwave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'verif-hash': 'flw-webhook-secret-hash',
      },
      body: JSON.stringify({
        event: 'charge.completed',
        data: { id: 999001, tx_ref: lastPaidTxRef, status: 'successful' },
      }),
    });
    assert.equal(goodWebhook.status, 200);

    // Duplicate webhook is ignored idempotently
    const dupWebhook = await originalFetch(`${baseUrl}/api/billing/webhook/flutterwave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'verif-hash': 'flw-webhook-secret-hash',
      },
      body: JSON.stringify({
        event: 'charge.completed',
        data: { id: 999001, tx_ref: lastPaidTxRef, status: 'successful' },
      }),
    });
    assert.equal(dupWebhook.status, 200);
    assert.equal(((await dupWebhook.json()) as any).duplicate, true);

    // Verify customer entitlements & billing history updated
    const historyRes = await originalFetch(`${baseUrl}/api/billing/history`, {
      headers: { Cookie: `eminex_session=${encodeURIComponent(customerCookie)}` },
    });
    const historyJson = (await historyRes.json()) as any;
    assert.equal(historyJson.subscription.tier, 'PRO');
    assert.equal(historyJson.subscription.status, 'active');
    assert.equal(historyJson.payments[0].status, 'successful');

    // Redirect verification returns verified: true idempotently
    const verifyReturnRes = await originalFetch(`${baseUrl}/api/billing/verify`, {
      method: 'POST',
      headers: customerHeaders,
      body: JSON.stringify({ txRef: lastPaidTxRef }),
    });
    assert.equal(verifyReturnRes.status, 200);
    assert.equal(((await verifyReturnRes.json()) as any).verified, true);

    // Cancel auto-renewal updates status to cancelled while preserving PRO until expiry
    const cancelRes = await originalFetch(`${baseUrl}/api/billing/cancel`, {
      method: 'POST',
      headers: customerHeaders,
    });
    assert.equal(cancelRes.status, 200);
    const cancelJson = (await cancelRes.json()) as any;
    assert.equal(cancelJson.subscription.status, 'cancelled');
    assert.equal(cancelJson.user.subscriptionTier, 'PRO');

    // Downgrade safely moves to FREE without deleting business profile
    const downgradeRes = await originalFetch(`${baseUrl}/api/billing/downgrade`, {
      method: 'POST',
      headers: customerHeaders,
    });
    assert.equal(downgradeRes.status, 200);
    assert.equal(((await downgradeRes.json()) as any).user.subscriptionTier, 'FREE');

    // Upgrade again via redirect verify for admin MRR metrics assertion below
    const checkout2Res = await originalFetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: customerHeaders,
      body: JSON.stringify({ tier: 'PRO', billingCycle: 'monthly' }),
    });
    const checkout2Json = (await checkout2Res.json()) as any;
    lastPaidTxRef = checkout2Json.txRef;
    lastPaidAmount = checkout2Json.totalPayable;
    const verify2Res = await originalFetch(`${baseUrl}/api/billing/verify`, {
      method: 'POST',
      headers: customerHeaders,
      body: JSON.stringify({ txRef: lastPaidTxRef, transactionId: '999001' }),
    });
    assert.equal(verify2Res.status, 200);
    assert.equal(((await verify2Res.json()) as any).user.subscriptionTier, 'PRO');

    // Verify real admin revenue & metrics
    const adminSignupRes = await originalFetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Platform Admin',
        email: 'admin@eminex.ai',
        password: 'AdminPassword123!',
      }),
    });
    assert.equal(adminSignupRes.status, 201);
    const adminCookie = extractCookieToken(adminSignupRes.headers.get('set-cookie'));
    const adminHeaders = {
      'Content-Type': 'application/json',
      Cookie: `eminex_session=${encodeURIComponent(adminCookie)}`,
      'X-Requested-With': 'XMLHttpRequest',
    };

    const claimRes = await originalFetch(`${baseUrl}/api/auth/admin-claim`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ passcode: 'EminexSuperAdminPass99!' }),
    });
    assert.equal(claimRes.status, 200);

    const adminMetricsRes = await originalFetch(`${baseUrl}/api/admin/metrics?range=30d`, {
      headers: { Cookie: `eminex_session=${encodeURIComponent(adminCookie)}` },
    });
    assert.equal(adminMetricsRes.status, 200);
    const adminMetrics = (await adminMetricsRes.json()) as any;
    assert.equal(adminMetrics.customers.total, 2);
    assert.equal(adminMetrics.customers.paidUsers, 1);
    assert.equal(adminMetrics.customers.completedBusinessProfiles, 1);
    assert.equal(adminMetrics.subscriptionsAndRevenue.verifiedMrrUsd, 100);
    assert.equal(adminMetrics.subscriptionsAndRevenue.totalVerifiedRevenueUsd, 200);

    // 6. Test customer suspension blocks API access & login
    const customerListRes = await originalFetch(`${baseUrl}/api/admin/customers?search=ada`, {
      headers: { Cookie: `eminex_session=${encodeURIComponent(adminCookie)}` },
    });
    const customerListJson = (await customerListRes.json()) as any;
    assert.equal(customerListJson.customers.length, 1);
    assert.equal(customerListJson.customers[0].companyName, 'Acme Logistics Ltd');

    const suspendRes = await originalFetch(
      `${baseUrl}/api/admin/users/${signupJson.user.id}/status`,
      {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ accountStatus: 'deactivated' }),
      }
    );
    assert.equal(suspendRes.status, 200);

    const blockedMe = await originalFetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `eminex_session=${encodeURIComponent(customerCookie)}` },
    });
    assert.equal(blockedMe.status, 403);

    // Flush coalesced persistence to disk & verify persisted file integrity
    await flushDb();
    const persisted = JSON.parse(
      fs.readFileSync(path.join(TEST_DATA_DIR, 'eminex-db.json'), 'utf8')
    );
    assert.equal(persisted.users.length, 2);
    assert.equal(persisted.payments.filter((p: any) => p.status === 'successful').length, 2);
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
  }
});

test('returning user login, password reset session invalidation, admin recovery code, and cross-user isolation', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api', publicAndBillingRouter);
  app.use('/api', workspaceRouter);
  app.use('/api/admin', adminRouter);

  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // Unauthenticated workspace request must fail with 401
    const unauthOverview = await fetch(`${baseUrl}/api/overview`);
    assert.equal(unauthOverview.status, 401);

    // Register User A
    const signupA = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Returning Owner',
        email: 'owner@northstar.biz',
        password: 'InitialPassword123!',
      }),
    });
    assert.equal(signupA.status, 201);
    const jsonA = (await signupA.json()) as any;
    const oldTokenA = jsonA.token as string;
    const headersA = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${oldTokenA}`,
    };

    // Save onboarding + create goal for User A
    const onboardA = await fetch(`${baseUrl}/api/onboarding`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        companyName: 'Northstar Foods',
        industry: 'Food & Beverage',
      }),
    });
    assert.equal(onboardA.status, 200);

    const goalCreateA = await fetch(`${baseUrl}/api/goals`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        category: 'revenue',
        title: 'Hit $25k Monthly Sales',
        unit: 'USD',
        targetValue: 25000,
        currentValue: 12000,
        deadline: '2026-12-31',
      }),
    });
    assert.equal(goalCreateA.status, 201);
    const goalIdA = ((await goalCreateA.json()) as any).goal.id;

    // Returning login with mixed-case/whitespace email preserves same ID & saved data
    const wrongPwRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@northstar.biz',
        password: 'WrongPassword999',
      }),
    });
    assert.equal(wrongPwRes.status, 401);
    assert.equal(((await wrongPwRes.json()) as any).error, 'Incorrect email or password.');

    const returnLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: '  OWNER@NorthStar.biz ',
        password: 'InitialPassword123!',
      }),
    });
    assert.equal(returnLogin.status, 200);
    const returnJson = (await returnLogin.json()) as any;
    assert.equal(returnJson.user.id, jsonA.user.id);
    assert.equal(returnJson.user.onboardingCompleted, true);
    assert.equal(returnJson.user.loginCount, 2);

    const overviewA = await fetch(`${baseUrl}/api/overview`, {
      headers: { Authorization: `Bearer ${returnJson.token}` },
    });
    const overviewAJson = (await overviewA.json()) as any;
    assert.equal(overviewAJson.profile.companyName, 'Northstar Foods');
    assert.equal(overviewAJson.goals.length, 1);

    // Register User B and verify strict cross-user isolation
    const signupB = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Other Founder',
        email: 'other@rival.io',
        password: 'OtherPassword123!',
      }),
    });
    assert.equal(signupB.status, 201);
    const tokenB = ((await signupB.json()) as any).token as string;

    const overviewB = await fetch(`${baseUrl}/api/overview`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    const overviewBJson = (await overviewB.json()) as any;
    assert.equal(overviewBJson.goals.length, 0);

    const crossDelete = await fetch(`${baseUrl}/api/goals/${goalIdA}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(crossDelete.status, 404);

    // Forgot-password never leaks token in HTTP response; admin issues one-time recovery code
    const forgotRes = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@northstar.biz' }),
    });
    assert.equal(forgotRes.status, 200);
    const forgotJson = (await forgotRes.json()) as any;
    assert.equal(forgotJson.token, undefined);

    // Login as existing admin from first test to issue recovery code & inspect systemHealth
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@eminex.ai',
        password: 'AdminPassword123!',
      }),
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = ((await adminLogin.json()) as any).token as string;

    const adminOverview = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminOverview.status, 200);
    const adminOverviewJson = (await adminOverview.json()) as any;
    assert.equal(typeof adminOverviewJson.systemHealth.geminiConfigured, 'boolean');
    assert.equal(typeof adminOverviewJson.systemHealth.flutterwaveConfigured, 'boolean');

    const issueRecRes = await fetch(`${baseUrl}/api/admin/users/${jsonA.user.id}/recovery-token`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(issueRecRes.status, 200);
    const recoveryCode = ((await issueRecRes.json()) as any).recoveryCode as string;
    assert.ok(recoveryCode.length >= 16);

    // Wait 5ms so passwordUpdatedAt strictly post-dates oldTokenA.iat
    await new Promise((r) => setTimeout(r, 10));

    // Reset password using recovery code
    const resetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: recoveryCode,
        newPassword: 'RotatedPassword456!',
      }),
    });
    assert.equal(resetRes.status, 200);

    // Reuse of same recovery code must fail
    const reuseRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: recoveryCode,
        newPassword: 'AnotherPassword789!',
      }),
    });
    assert.equal(reuseRes.status, 400);

    // Older session tokens issued before password reset must be rejected immediately
    const staleMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${oldTokenA}` },
    });
    assert.equal(staleMe.status, 401);

    // Login with new password succeeds; old password fails
    const oldPwLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@northstar.biz',
        password: 'InitialPassword123!',
      }),
    });
    assert.equal(oldPwLogin.status, 401);

    const newPwLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@northstar.biz',
        password: 'RotatedPassword456!',
      }),
    });
    assert.equal(newPwLogin.status, 200);
    const newTokenA = ((await newPwLogin.json()) as any).token as string;

    // Settings password change rotates token & invalidates previous token
    await new Promise((r) => setTimeout(r, 10));
    const changePwRes = await fetch(`${baseUrl}/api/settings/password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${newTokenA}`,
      },
      body: JSON.stringify({
        currentPassword: 'RotatedPassword456!',
        newPassword: 'FinalPassword789!',
      }),
    });
    assert.equal(changePwRes.status, 200);
    const rotatedToken = ((await changePwRes.json()) as any).token as string;
    assert.ok(rotatedToken);

    const invalidatedOld = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${newTokenA}` },
    });
    assert.equal(invalidatedOld.status, 401);

    const validRotated = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${rotatedToken}` },
    });
    assert.equal(validRotated.status, 200);

    // Verify persistent sessionSecretKey was written to DB when SESSION_SECRET isn't set
    const persisted = JSON.parse(
      fs.readFileSync(path.join(TEST_DATA_DIR, 'eminex-db.json'), 'utf8')
    );
    assert.ok(persisted.adminConfig?.sessionSecretKey);
  } finally {
    server.close();
  }
});

test('Phase 2: Business Memory, Health Guard, File/Image Parsers, Analytics, Competitors, Social OAuth, and DE Global Public/Private Isolation', async () => {
  const { publicDeGlobalRouter, phase2Router } = await import('../src/server/routes/phase2.ts');
  const { extractDocumentFromUpload, FileValidationError, validateImageUpload } = await import(
    '../src/server/files/extractor.ts'
  );
  const XLSX = await import('xlsx');
  const { default: JSZip } = await import('jszip');

  // 1. Unit tests for real file extractors (.xlsx, .pptx, extension & size guard, PNG validation)
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Month', 'Revenue', 'Customers'],
    ['2026-01', 12500, 48],
    ['2026-02', 16400, 61],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'KPIs');
  const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const parsedXlsx = await extractDocumentFromUpload({
    fileName: 'monthly-kpis.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    base64Data: xlsxBuf.toString('base64'),
  });
  assert.equal(parsedXlsx.fileType.toLowerCase(), 'xlsx');
  assert.ok(parsedXlsx.extractedText.includes('16400'));

  const zip = new JSZip();
  zip.file(
    'ppt/slides/slide1.xml',
    '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:t>Q3 Expansion Plan</a:t><a:t>Target 25% Margin</a:t></p:sld>'
  );
  const pptxBuf = await zip.generateAsync({ type: 'nodebuffer' });
  const parsedPptx = await extractDocumentFromUpload({
    fileName: 'deck.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    base64Data: pptxBuf.toString('base64'),
  });
  assert.equal(parsedPptx.fileType.toLowerCase(), 'pptx');
  assert.ok(parsedPptx.extractedText.includes('Q3 Expansion Plan'));

  await assert.rejects(
    () =>
      extractDocumentFromUpload({
        fileName: 'malware.exe',
        mimeType: 'application/octet-stream',
        base64Data: Buffer.from('MZ').toString('base64'),
      }),
    (err: unknown) => err instanceof FileValidationError && err.statusCode === 400
  );

  const validPngBase64 = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(32),
  ]).toString('base64');
  const validImg = validateImageUpload({
    fileName: 'dashboard.png',
    mimeType: 'image/png',
    base64Data: `data:image/png;base64,${validPngBase64}`,
  });
  assert.equal(validImg.mimeType, 'image/png');
  assert.ok(validImg.sizeBytes > 8);

  // 2. HTTP integration tests for Phase 2 routes
  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use('/api/auth', authRouter);
  app.use('/api', publicAndBillingRouter);
  app.use('/api', publicDeGlobalRouter);
  app.use('/api', workspaceRouter);
  app.use('/api', phase2Router);
  app.use('/api/admin', adminRouter);

  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // Public DE Global Info check: motto, contacts, 4 canonical divisions, zero crypto/DGC, zero private items
    const pubInfoRes = await fetch(`${baseUrl}/api/deglobal/public-info`);
    assert.equal(pubInfoRes.status, 200);
    const pubInfo = (await pubInfoRes.json()) as any;
    assert.equal(pubInfo.motto, 'Global standard for Excellence.');
    assert.equal(pubInfo.contacts.phone1, '09166819337');
    assert.equal(pubInfo.contacts.phone2, '07073621582');
    const pubText = JSON.stringify(pubInfo).toLowerCase();
    assert.equal(pubText.includes('cryptocurrency'), false);
    assert.equal(pubText.includes('dgc'), false);
    assert.equal(pubText.includes('confidential'), false);
    assert.ok(pubInfo.items.every((i: any) => !String(i.id).includes('private')));

    // Register normal customer User C & rival User D
    const signupC = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Phase Two Owner',
        email: 'phase2@venture.io',
        password: 'Phase2Password123!',
      }),
    });
    assert.equal(signupC.status, 201);
    const userC = (await signupC.json()) as any;
    const headersC = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userC.token}`,
    };

    const signupD = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Rival User',
        email: 'rival@other.io',
        password: 'RivalPassword123!',
      }),
    });
    assert.equal(signupD.status, 201);
    const tokenD = ((await signupD.json()) as any).token as string;

    // Business Memory expanded fields + Reset + Health Score <3 coverage guard
    const saveMemRes = await fetch(`${baseUrl}/api/business-profile`, {
      method: 'PUT',
      headers: headersC,
      body: JSON.stringify({
        companyName: 'Venture Labs',
        industry: 'SaaS',
        strengths: 'Strong engineering',
        weaknesses: 'Small sales team',
        opportunities: 'Regional enterprise demand',
        priorities: 'Close 10 B2B logos',
      }),
    });
    assert.equal(saveMemRes.status, 200);
    const savedMem = ((await saveMemRes.json()) as any).profile;
    assert.equal(savedMem.strengths, 'Strong engineering');
    assert.equal(savedMem.priorities, 'Close 10 B2B logos');

    const healthLowRes = await fetch(`${baseUrl}/api/health-score`, {
      method: 'PUT',
      headers: headersC,
      body: JSON.stringify({
        dimensions: [
          { key: 'revenue', label: 'Revenue', score: 75, metricNote: 'Self reported' },
          { key: 'sales', label: 'Sales', score: 62, metricNote: 'Pipeline growing' },
        ],
      }),
    });
    assert.equal(healthLowRes.status, 200);
    const healthLow = ((await healthLowRes.json()) as any).health;
    assert.equal(healthLow.overallScore, null);
    assert.ok(
      String(healthLow.confidenceNote).includes(
        'More business data is required to calculate a reliable health score.'
      )
    );

    const resetMemRes = await fetch(`${baseUrl}/api/business-profile`, {
      method: 'DELETE',
      headers: headersC,
    });
    assert.equal(resetMemRes.status, 200);
    assert.equal(((await resetMemRes.json()) as any).profile.companyName, '');

    // Analytics metrics: explain without data returns 400; manual + CSV import work cleanly
    const explainEmptyRes = await fetch(`${baseUrl}/api/analytics/explain`, {
      method: 'POST',
      headers: headersC,
      body: JSON.stringify({}),
    });
    assert.equal(explainEmptyRes.status, 400);

    const addMetricRes = await fetch(`${baseUrl}/api/analytics/metrics`, {
      method: 'POST',
      headers: headersC,
      body: JSON.stringify({
        period: '2026-02-01',
        granularity: 'monthly',
        revenue: 18500,
        expenses: 9200,
        salesCount: 34,
        customersCount: 30,
      }),
    });
    assert.equal(addMetricRes.status, 201);
    const addedMetric = ((await addMetricRes.json()) as any).metric;
    assert.equal(addedMetric.profit, 9300);

    const csvPayload = Buffer.from(
      'period,granularity,revenue,expenses,salesCount,leadsCount,customersCount\n2026-03-01,monthly,22000,10000,40,120,38\n'
    ).toString('base64');
    const importCsvRes = await fetch(`${baseUrl}/api/analytics/import`, {
      method: 'POST',
      headers: headersC,
      body: JSON.stringify({
        fileName: 'march.csv',
        mimeType: 'text/csv',
        base64Data: csvPayload,
      }),
    });
    assert.equal(importCsvRes.status, 201);
    assert.equal(((await importCsvRes.json()) as any).importedCount, 1);

    const metricsListRes = await fetch(`${baseUrl}/api/analytics/metrics`, { headers: headersC });
    assert.equal(metricsListRes.status, 200);
    const metricsList = (await metricsListRes.json()) as any;
    assert.equal(metricsList.metrics.length, 2);
    assert.equal(metricsList.summary.totalRevenue, 40500);

    // Competitor CRUD + cross-user isolation
    const compCreateRes = await fetch(`${baseUrl}/api/competitors`, {
      method: 'POST',
      headers: headersC,
      body: JSON.stringify({
        name: 'Rival Corp',
        positioning: 'Low-cost incumbent',
        strengths: 'Distribution',
        weaknesses: 'Slow onboarding',
      }),
    });
    assert.equal(compCreateRes.status, 201);
    const compId = ((await compCreateRes.json()) as any).competitor.id;

    const rivalDeleteComp = await fetch(`${baseUrl}/api/competitors/${compId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenD}` },
    });
    assert.equal(rivalDeleteComp.status, 404);

    // Social zero-key direct mode + Handle & Metrics + Post Draft/Publish CRUD
    const oauthUrlRes = await fetch(`${baseUrl}/api/social/oauth/linkedin/url`, { headers: headersC });
    assert.equal(oauthUrlRes.status, 200);
    const oauthJson = (await oauthUrlRes.json()) as any;
    assert.equal(oauthJson.configured, false);
    assert.equal(oauthJson.mode, 'direct_profile_and_share');
    assert.deepEqual(oauthJson.requiredEnvVars, []);

    const manualSocialRes = await fetch(`${baseUrl}/api/social/connections/manual`, {
      method: 'POST',
      headers: headersC,
      body: JSON.stringify({
        platform: 'linkedin',
        accountHandle: 'eminex-founder',
        displayName: 'Eminex Founder',
        followers: 1850,
        engagementRatePct: 4.1,
      }),
    });
    assert.equal(manualSocialRes.status, 201);
    const socialConnId = ((await manualSocialRes.json()) as any).connection.id;

    const metricsUpdateRes = await fetch(`${baseUrl}/api/social/connections/${socialConnId}/metrics`, {
      method: 'PATCH',
      headers: headersC,
      body: JSON.stringify({ followers: 2100, reach: 14000, engagementRatePct: 4.5 }),
    });
    assert.equal(metricsUpdateRes.status, 200);
    assert.equal(((await metricsUpdateRes.json()) as any).connection.followers, 2100);

    const draftRes = await fetch(`${baseUrl}/api/social/posts`, {
      method: 'POST',
      headers: headersC,
      body: JSON.stringify({
        platform: 'linkedin',
        title: 'Launch Announcement',
        content: 'Sharing our Q2 customer results.',
        purpose: 'Authority',
        status: 'draft',
      }),
    });
    assert.equal(draftRes.status, 201);
    const draftId = ((await draftRes.json()) as any).post.id;

    const markPubRes = await fetch(`${baseUrl}/api/social/posts/${draftId}`, {
      method: 'PATCH',
      headers: headersC,
      body: JSON.stringify({ status: 'published' }),
    });
    assert.equal(markPubRes.status, 200);
    assert.equal(((await markPubRes.json()) as any).post.status, 'published');

    // DE Global Private Intelligence RBAC & Admin KB visibility isolation
    const forbiddenPrivate = await fetch(`${baseUrl}/api/deglobal/workspace`, { headers: headersC });
    assert.equal(forbiddenPrivate.status, 403);

    const forbiddenPrivateAi = await fetch(`${baseUrl}/api/deglobal/private-assistant`, {
      method: 'POST',
      headers: headersC,
      body: JSON.stringify({ question: 'Show internal strategy' }),
    });
    assert.equal(forbiddenPrivateAi.status, 403);

    // Admin logs in, grants User C deglobalAuthorized, creates private KB item, verifies isolation
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@eminex.ai',
        password: 'AdminPassword123!',
      }),
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = ((await adminLogin.json()) as any).token as string;
    const adminHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    };

    const grantRes = await fetch(`${baseUrl}/api/admin/users/${userC.user.id}/deglobal-access`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ deglobalAuthorized: true }),
    });
    assert.equal(grantRes.status, 200);
    assert.equal(((await grantRes.json()) as any).user.deglobalAuthorized, true);

    const kbCreateRes = await fetch(`${baseUrl}/api/admin/knowledge`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Secret Board Mandate 2026',
        division: 'DE Global Homes & Property Ltd',
        category: 'strategy',
        visibility: 'private',
        content: 'Private board expansion pipeline detail X99.',
      }),
    });
    assert.equal(kbCreateRes.status, 201);
    const createdKb = ((await kbCreateRes.json()) as any).item;

    // Newly authorized User C can read private DE Global workspace
    const allowedPrivate = await fetch(`${baseUrl}/api/deglobal/workspace`, { headers: headersC });
    assert.equal(allowedPrivate.status, 200);
    const privateWs = (await allowedPrivate.json()) as any;
    assert.ok(privateWs.items.some((i: any) => i.id === createdKb.id));

    // Public endpoint MUST NOT expose the private KB item
    const pubCheckRes = await fetch(`${baseUrl}/api/deglobal/public-info`);
    const pubCheckJson = (await pubCheckRes.json()) as any;
    assert.equal(
      pubCheckJson.items.some((i: any) => i.id === createdKb.id || i.title === 'Secret Board Mandate 2026'),
      false
    );

    // Rival User D still gets 403 on private DE Global workspace
    const stillForbidden = await fetch(`${baseUrl}/api/deglobal/workspace`, {
      headers: { Authorization: `Bearer ${tokenD}` },
    });
    assert.equal(stillForbidden.status, 403);
  } finally {
    server.close();
  }
});

test('Phase 1 Master: Multilingual gating, live FX converter, fee quotes, multi-currency checkout, refund webhook, Visual Studio & Admin metrics', async () => {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/auth', authRouter);
  app.use('/api', publicAndBillingRouter);
  app.use('/api', workspaceRouter);
  app.use('/api', phase2Router);
  app.use('/api/admin', adminRouter);

  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const originalFetch = globalThis.fetch;
  process.env.FLUTTERWAVE_SECRET_KEY = 'FLWSECK_TEST-mock';
  process.env.FLUTTERWAVE_WEBHOOK_HASH = 'flw-webhook-secret-hash';
  const prevTaxEnv = process.env.EMINEX_TAX_RATE_PERCENT;

  try {
    // 1. Live Exchange Rate Converter: upstream outage returns 503 (never hardcoded rates)
    clearExchangeRateCache();
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('open.er-api.com')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return originalFetch(input, init);
    };
    const fxDownRes = await originalFetch(`${baseUrl}/api/currency/rates?base=USD`);
    assert.equal(fxDownRes.status, 503);

    // Invalid currency returns 400
    const badCurrencyRes = await originalFetch(`${baseUrl}/api/currency/rates?base=ZZZ`);
    assert.equal(badCurrencyRes.status, 400);

    // Live FX mock returns live rates cleanly
    clearExchangeRateCache();
    let mockFxUsdToNgn = 1600;
    let mockVerifyAmount = 33300;
    let mockVerifyCurrency = 'NGN';
    let lastTxRef = '';

    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('open.er-api.com')) {
        return new Response(
          JSON.stringify({
            result: 'success',
            base_code: 'USD',
            time_last_update_utc: '2026-11-27T12:00:00Z',
            rates: {
              USD: 1,
              NGN: mockFxUsdToNgn,
              GHS: 15.5,
              KES: 129,
              GBP: 0.79,
              EUR: 0.92,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://api.flutterwave.com/v3/transactions/fee')) {
        return new Response(
          JSON.stringify({
            status: 'success',
            data: { fee: 1250, stamp_duty: 50 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://api.flutterwave.com/v3/payments')) {
        return new Response(
          JSON.stringify({
            status: 'success',
            data: { link: 'https://checkout.flutterwave.com/v3/hosted/pay/ngn-mock' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/transactions/verify_by_reference') || url.includes('/transactions/888001/verify')) {
        const refMatch = url.match(/tx_ref=([^&]+)/);
        const txRef = refMatch ? decodeURIComponent(refMatch[1]) : lastTxRef;
        return new Response(
          JSON.stringify({
            status: 'success',
            data: {
              id: 888001,
              status: 'successful',
              amount: mockVerifyAmount,
              currency: mockVerifyCurrency,
              tx_ref: txRef,
              customer: { email: 'local@lagos.ng' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input, init);
    };

    const fxLiveRes = await originalFetch(`${baseUrl}/api/currency/rates?base=USD`);
    assert.equal(fxLiveRes.status, 200);
    const fxJson = (await fxLiveRes.json()) as any;
    assert.equal(fxJson.rates.NGN, 1600);
    assert.equal(fxJson.provider, 'open.er-api.com');

    // 2. Register FREE user & verify strict server-side language tier enforcement
    const signupRes = await originalFetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Tunde Local',
        email: 'local@lagos.ng',
        password: 'LagosPassword123!',
      }),
    });
    assert.equal(signupRes.status, 201);
    const token = ((await signupRes.json()) as any).token as string;
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    // FREE allows 'pcm' and country/currency preference
    const allowPcmRes = await originalFetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        preferences: { language: 'pcm', country: 'NG', preferredCurrency: 'NGN' },
      }),
    });
    assert.equal(allowPcmRes.status, 200);
    const pcmUser = ((await allowPcmRes.json()) as any).user;
    assert.equal(pcmUser.preferences.language, 'pcm');
    assert.equal(pcmUser.preferences.country, 'NG');
    assert.equal(pcmUser.preferences.preferredCurrency, 'NGN');

    // FREE blocks Hausa ('ha'), French ('fr'), Arabic ('ar'), and Custom Enterprise language with 403
    for (const lockedLang of ['ha', 'fr', 'ar', 'custom']) {
      const lockedRes = await originalFetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ preferences: { language: lockedLang } }),
      });
      assert.equal(lockedRes.status, 403);
    }

    // 3. Fee Quote Breakdown in NGN for STARTER with EMINEX_TAX_RATE_PERCENT=0 (passthrough stamp_duty test: 32,000 + 1250 fee + 50 stamp_duty = 33,300)
    process.env.EMINEX_TAX_RATE_PERCENT = '0';
    const quoteRes = await originalFetch(
      `${baseUrl}/api/billing/fee-quote?tier=STARTER&billingCycle=monthly&currency=NGN`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    assert.equal(quoteRes.status, 200);
    const quoteJson = (await quoteRes.json()) as any;
    assert.equal(quoteJson.canonicalUsdPrice, 20);
    assert.equal(quoteJson.convertedBaseAmount, 32000);
    assert.equal(quoteJson.processingFee, 1250);
    assert.equal(quoteJson.applicableTax, 50);
    assert.equal(quoteJson.totalPayable, 33300);
    assert.equal(quoteJson.currency, 'NGN');

    // 4. Multi-currency NGN checkout -> tamper check -> valid verify -> language unlock -> refund webhook
    const ngnCheckoutRes = await originalFetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        tier: 'STARTER',
        billingCycle: 'monthly',
        currency: 'NGN',
        country: 'NG',
      }),
    });
    assert.equal(ngnCheckoutRes.status, 200);
    const ngnCheckout = (await ngnCheckoutRes.json()) as any;
    assert.equal(ngnCheckout.totalPayable, 33300);
    lastTxRef = ngnCheckout.txRef;

    // Tampered underpayment must NOT activate STARTER
    mockVerifyAmount = 1000;
    const tamperedVerifyRes = await originalFetch(`${baseUrl}/api/billing/verify`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ txRef: lastTxRef, transactionId: '888001' }),
    });
    const tamperedVerify = (await tamperedVerifyRes.json()) as any;
    assert.equal(tamperedVerify.verified, false);

    // Tampered currency mismatch must NOT activate STARTER
    mockVerifyAmount = 33300;
    mockVerifyCurrency = 'USD';
    const mismatchCurrRes = await originalFetch(`${baseUrl}/api/billing/verify`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ txRef: lastTxRef, transactionId: '888001' }),
    });
    assert.equal(((await mismatchCurrRes.json()) as any).verified, false);

    // Exact NGN amount + NGN currency activates STARTER
    mockVerifyAmount = 33300;
    mockVerifyCurrency = 'NGN';
    const validNgnVerify = await originalFetch(`${baseUrl}/api/billing/verify`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ txRef: lastTxRef, transactionId: '888001' }),
    });
    assert.equal(validNgnVerify.status, 200);
    const validNgnJson = (await validNgnVerify.json()) as any;
    assert.equal(validNgnJson.verified, true);
    assert.equal(validNgnJson.user.subscriptionTier, 'STARTER');
    assert.equal(validNgnJson.payment.transactionCurrency, 'NGN');
    assert.equal(validNgnJson.payment.processingFee, 1250);
    assert.equal(validNgnJson.payment.applicableTax, 50);

    // Now on STARTER, Hausa ('ha') is unlocked while Yoruba ('yo') remains 403
    const haOkRes = await originalFetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ preferences: { language: 'ha' } }),
    });
    assert.equal(haOkRes.status, 200);
    const yoBlockedRes = await originalFetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ preferences: { language: 'yo' } }),
    });
    assert.equal(yoBlockedRes.status, 403);

    // 5. Visual Studio: Brand Kit update, Saved PNG Asset CRUD & cross-user isolation
    const brandPutRes = await originalFetch(`${baseUrl}/api/brand-kit`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        brandName: 'Lagos Fresh Market',
        tagline: 'Farm-fresh groceries daily',
        primaryColor: '#1E3A8A',
        secondaryColor: '#0F172A',
        accentColor: '#F59E0B',
      }),
    });
    assert.equal(brandPutRes.status, 200);
    assert.equal(((await brandPutRes.json()) as any).brandKit.brandName, 'Lagos Fresh Market');

    const validPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(48),
    ]).toString('base64');
    const saveVisualRes = await originalFetch(`${baseUrl}/api/visuals`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        category: 'Marketing Flyer',
        platformPreset: 'Instagram',
        aspectRatio: '1:1',
        userPrompt: 'Weekend promo 20% off fresh produce',
        headline: 'Weekend Fresh Sale',
        ctaText: 'Order Today',
        imageDataUrl: `data:image/png;base64,${validPng}`,
      }),
    });
    assert.equal(saveVisualRes.status, 201);
    const visualId = ((await saveVisualRes.json()) as any).visual.id;

    const listVisualsRes = await originalFetch(`${baseUrl}/api/visuals`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(listVisualsRes.status, 200);
    assert.ok(((await listVisualsRes.json()) as any).visuals.some((v: any) => v.id === visualId));

    // Other user cannot delete this visual (404)
    const otherLogin = await originalFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'rival@other.io',
        password: 'RivalPassword123!',
      }),
    });
    const otherToken = ((await otherLogin.json()) as any).token as string;
    const crossDeleteVisual = await originalFetch(`${baseUrl}/api/visuals/${visualId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    assert.equal(crossDeleteVisual.status, 404);

    // Owner deletes visual cleanly
    const ownerDeleteVisual = await originalFetch(`${baseUrl}/api/visuals/${visualId}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(ownerDeleteVisual.status, 200);

    // 6. Refund webhook marks payment refunded and returns account safely to FREE
    const refundWebhook = await originalFetch(`${baseUrl}/api/billing/webhook/flutterwave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'verif-hash': 'flw-webhook-secret-hash',
      },
      body: JSON.stringify({
        event: 'charge.refunded',
        data: { id: 888001, tx_ref: lastTxRef, status: 'refunded' },
      }),
    });
    assert.equal(refundWebhook.status, 200);

    const historyAfterRefund = await originalFetch(`${baseUrl}/api/billing/history`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const histRefundJson = (await historyAfterRefund.json()) as any;
    assert.equal(histRefundJson.payments[0].status, 'refunded');
    assert.equal(histRefundJson.payments[0].refundStatus, 'refunded');
    assert.equal(histRefundJson.subscription.tier, 'FREE');

    // 7. Admin Localization, Revenue Breakdown & Security Metrics
    const metrics = computeAdminMetrics(loadDb(), '30d');
    assert.ok(metrics.localization);
    assert.ok(metrics.localization.languageDistribution.ha >= 1);
    assert.ok(metrics.localization.currencyDistribution.NGN >= 1);
    assert.ok(metrics.localization.countryDistribution.NG >= 1);
    assert.ok(metrics.subscriptionsAndRevenue.revenueByPlan);
    assert.ok(metrics.subscriptionsAndRevenue.revenueByPlan.PRO >= 200);
    assert.ok(metrics.subscriptionsAndRevenue.revenueByCurrency);
    assert.ok(metrics.subscriptionsAndRevenue.revenueByCurrency.USD >= 200);
    assert.ok((metrics.subscriptionsAndRevenue.refundedPaymentsCount ?? 0) >= 1);
    assert.ok(metrics.security);
    assert.ok(metrics.security.securityEventsCount >= 1);
  } finally {
    if (prevTaxEnv === undefined) {
      delete process.env.EMINEX_TAX_RATE_PERCENT;
    } else {
      process.env.EMINEX_TAX_RATE_PERCENT = prevTaxEnv;
    }
    globalThis.fetch = originalFetch;
    clearExchangeRateCache();
    server.close();
  }
});

test('Authentication Security, Non-Enumeration, Cookie Persistence & RBAC (Scenarios A-P)', async () => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api', publicAndBillingRouter);
  app.use('/api', workspaceRouter);
  app.use('/api/admin', adminRouter);

  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const originalFetch = globalThis.fetch;

  try {
    // Provider capability endpoint exposes zero secrets
    const provRes = await originalFetch(`${baseUrl}/api/auth/providers`);
    assert.equal(provRes.status, 200);
    const provJson = (await provRes.json()) as any;
    assert.equal(provJson.provider, 'custom_express_scrypt');
    assert.equal(provJson.passwordAuthEnabled, true);
    assert.equal(provJson.workspaceHasAccounts, true);
    assert.equal('googleOAuthConfigured' in provJson, false);

    // D1: Blank-only password rejected; role escalation attempt ignored
    const blankPwRes = await originalFetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Space Tester',
        email: 'space@eminex-test.com',
        password: '        ',
      }),
    });
    assert.equal(blankPwRes.status, 400);

    // D2: Signup with password containing leading/trailing spaces (must NOT be mutated/trimmed!)
    const exactSpacePassword = '  My Space Pass 2026!  ';
    const signupRes = await originalFetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-proto': 'https, http',
      },
      body: JSON.stringify({
        name: 'Michael Test',
        email: 'Michael.Test@Gmail.com ',
        password: exactSpacePassword,
        role: 'super_admin',
        subscriptionTier: 'ENTERPRISE',
      }),
    });
    assert.equal(signupRes.status, 201);
    const setCookieHeader = signupRes.headers.get('set-cookie') || '';
    assert.ok(setCookieHeader.includes('HttpOnly'));
    assert.ok(setCookieHeader.includes('SameSite=None'));
    assert.ok(setCookieHeader.includes('Partitioned'));
    const signupJson = (await signupRes.json()) as any;
    assert.equal(signupJson.user.email, 'michael.test@gmail.com');
    assert.equal(signupJson.user.role, 'user', 'Signup must ignore client-supplied role');
    assert.equal(signupJson.user.subscriptionTier, 'FREE', 'Signup must ignore client-supplied tier');
    assert.deepEqual(signupJson.user.authProviders, ['password']);

    const initialCookie = extractCookieToken(setCookieHeader);

    // E: Duplicate email signup blocked cleanly with 409
    const dupRes = await originalFetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Duplicate',
        email: 'michael.test@gmail.com',
        password: 'AnotherPassword123!',
      }),
    });
    assert.equal(dupRes.status, 409);

    // A: Valid login preserves exact password spaces & normalizes email
    const trimmedSpaceFail = await originalFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'michael.test@gmail.com',
        password: exactSpacePassword.trim(),
      }),
    });
    assert.equal(trimmedSpaceFail.status, 401, 'Server must never trim passwords');

    const validLogin = await originalFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: '  MICHAEL.TEST@gmail.com ',
        password: exactSpacePassword,
      }),
    });
    assert.equal(validLogin.status, 200);
    const validLoginJson = (await validLogin.json()) as any;
    assert.equal(validLoginJson.user.id, signupJson.user.id);

    // Save business profile data before OAuth linking to confirm preservation
    const onboardRes = await originalFetch(`${baseUrl}/api/onboarding`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${validLoginJson.token}`,
      },
      body: JSON.stringify({
        companyName: 'Eminex Preserved Co',
        industry: 'Consulting',
      }),
    });
    assert.equal(onboardRes.status, 200);

    // B & C: Wrong password and non-existent email return IDENTICAL non-enumerating error
    const wrongPw = await originalFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'michael.test@gmail.com',
        password: 'DefinitelyWrongPassword!',
      }),
    });
    assert.equal(wrongPw.status, 401);
    const wrongPwBody = (await wrongPw.json()) as any;

    const missingUser = await originalFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'nobody-here-999@gmail.com',
        password: 'DefinitelyWrongPassword!',
      }),
    });
    assert.equal(missingUser.status, 401);
    const missingUserBody = (await missingUser.json()) as any;
    assert.equal(wrongPwBody.error, missingUserBody.error);
    assert.equal(wrongPwBody.code, missingUserBody.code);

    // L: Session persistence across simulated page refresh / browser reopen via HttpOnly cookie
    const refreshMeRes = await originalFetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `eminex_session=${encodeURIComponent(initialCookie)}` },
    });
    assert.equal(refreshMeRes.status, 200);
    const refreshMeJson = (await refreshMeRes.json()) as any;
    assert.equal(refreshMeJson.user.id, signupJson.user.id);
    assert.equal(refreshMeJson.user.onboardingCompleted, true);

    // N: Settings cannot promote role or tier; admin endpoints return 403 for standard user
    await originalFetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${refreshMeJson.token}`,
      },
      body: JSON.stringify({
        role: 'super_admin',
        subscriptionTier: 'ENTERPRISE',
        preferences: { theme: 'dark' },
      }),
    });
    const afterSettingsMe = await originalFetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${refreshMeJson.token}` },
    });
    const afterSettingsUser = ((await afterSettingsMe.json()) as any).user;
    assert.equal(afterSettingsUser.role, 'user');
    assert.equal(afterSettingsUser.subscriptionTier, 'FREE');

    const adminBlocked = await originalFetch(`${baseUrl}/api/admin/customers`, {
      headers: { Authorization: `Bearer ${refreshMeJson.token}` },
    });
    assert.equal(adminBlocked.status, 403);

    // H & I: Verify Google OAuth client endpoint is removed
    const googleRemovedRes = await originalFetch(`${baseUrl}/api/auth/google/url`, {
      headers: { Authorization: `Bearer ${refreshMeJson.token}` },
    });
    assert.equal(googleRemovedRes.status, 404);

    // J & K: Logout clears cookie & re-login works cleanly
    const logoutRes = await originalFetch(`${baseUrl}/api/auth/logout`, { method: 'POST' });
    assert.equal(logoutRes.status, 200);
    const clearedCookieHdr = logoutRes.headers.get('set-cookie') || '';
    assert.ok(clearedCookieHdr.includes('Max-Age=0'));

    // F, G & P: Rate-limiting after 8 failures, then password reset clears throttling cleanly
    const throttleIp = '203.0.113.77';
    for (let i = 0; i < 8; i++) {
      await originalFetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': throttleIp,
        },
        body: JSON.stringify({
          email: 'michael.test@gmail.com',
          password: `WrongAttempt_${i}`,
        }),
      });
    }
    const throttledRes = await originalFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': throttleIp,
      },
      body: JSON.stringify({
        email: 'michael.test@gmail.com',
        password: exactSpacePassword,
      }),
    });
    assert.equal(throttledRes.status, 429);

    // Forgot password non-enumerating for unknown email too
    const forgotMissing = await originalFetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': throttleIp,
      },
      body: JSON.stringify({ email: 'doesnotexist-abc@gmail.com' }),
    });
    assert.equal(forgotMissing.status, 200);
    const forgotReal = await originalFetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': throttleIp,
      },
      body: JSON.stringify({ email: 'michael.test@gmail.com' }),
    });
    assert.equal(forgotReal.status, 200);

    // Admin issues recovery code -> reset password -> login succeeds immediately (throttle cleared)
    const adminLoginRes = await originalFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': '203.0.113.88',
      },
      body: JSON.stringify({
        email: 'admin@eminex.ai',
        password: 'AdminPassword123!',
      }),
    });
    const adminToken = ((await adminLoginRes.json()) as any).token as string;
    const recRes = await originalFetch(`${baseUrl}/api/admin/users/${signupJson.user.id}/recovery-token`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const recoveryCode = ((await recRes.json()) as any).recoveryCode as string;

    const resetPwRes = await originalFetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': throttleIp,
      },
      body: JSON.stringify({
        token: recoveryCode,
        newPassword: 'BrandNewSecurePassword!99',
      }),
    });
    assert.equal(resetPwRes.status, 200);

    const postResetLogin = await originalFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': throttleIp,
      },
      body: JSON.stringify({
        email: 'michael.test@gmail.com',
        password: 'BrandNewSecurePassword!99',
      }),
    });
    assert.equal(postResetLogin.status, 200);

    // O & M: Unauthenticated and tampered token rejected with 401
    assert.equal((await originalFetch(`${baseUrl}/api/overview`)).status, 401);
    assert.equal(
      (
        await originalFetch(`${baseUrl}/api/auth/me`, {
          headers: { Authorization: 'Bearer invalid.tampered.token' },
        })
      ).status,
      401
    );
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
  }
});

test('Master Build: Light default theme, Business Memory CRUD/isolation/scrubbing/superseding, Health delta, Subscription expiry, Feature status, and Action continuation', async () => {
  const { containsSensitiveCredentialData, retrieveRelevantBusinessMemory, upsertBusinessMemory } =
    await import('../src/server/ai/memory.ts');

  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api', publicAndBillingRouter);
  app.use('/api', workspaceRouter);

  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const testIpHeader = { 'x-forwarded-for': '203.0.113.105' };

    // 1. Default theme for new user must be 'light'
    const signupA = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...testIpHeader },
      body: JSON.stringify({
        name: 'Master Build Founder',
        email: 'master-a@eminex.test',
        password: 'MasterPassword123!',
      }),
    });
    assert.equal(signupA.status, 201);
    const jsonA = (await signupA.json()) as any;
    assert.equal(jsonA.user.preferences.theme, 'light');
    const tokenA = jsonA.token as string;
    const headersA = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tokenA}`,
      ...testIpHeader,
    };

    // Theme switching persists light -> system -> dark -> light
    const themeSys = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({ preferences: { theme: 'system' } }),
    });
    assert.equal(themeSys.status, 200);
    assert.equal(((await themeSys.json()) as any).user.preferences.theme, 'system');

    // 2. Onboarding creates profile & syncs business memories
    const onboardRes = await fetch(`${baseUrl}/api/onboarding`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        companyName: 'Apex Retail Co',
        industry: 'Retail & E-Commerce',
        location: 'Lagos, Nigeria',
        needHelpWith: ['Increase sales', 'Improve marketing'],
        biggestProblem: 'Low repeat orders from first-time buyers',
      }),
    });
    assert.equal(onboardRes.status, 200);

    // 3. Credential scrubbing checks
    assert.equal(containsSensitiveCredentialData('AIzaSyA1234567890abcdefghijklmnopqr').sensitive, true);
    assert.equal(containsSensitiveCredentialData('my password=SuperSecret123').sensitive, true);
    assert.equal(containsSensitiveCredentialData('We operate in Lagos and Abuja').sensitive, false);

    const secretRejectRes = await fetch(`${baseUrl}/api/memories`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        category: 'preferences',
        title: 'API Key',
        content: 'sk-1234567890abcdefghijklmnop',
      }),
    });
    assert.equal(secretRejectRes.status, 400);

    // 4. Memory CRUD + superseding + user isolation + selective retrieval
    const mem1Res = await fetch(`${baseUrl}/api/memories`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        category: 'business',
        title: 'Operating Market',
        content: 'Nigeria primary market',
      }),
    });
    assert.equal(mem1Res.status, 201);
    const mem1 = ((await mem1Res.json()) as any).memory;

    const mem2Res = await fetch(`${baseUrl}/api/memories`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        category: 'business',
        title: 'Operating Market',
        content: 'Expanded to Ghana and Kenya',
      }),
    });
    assert.equal(mem2Res.status, 201);
    const mem2 = ((await mem2Res.json()) as any).memory;
    assert.equal(mem2.id, mem1.id, 'Conflicting memory on same topicKey must supersede/update existing entry');

    const memListRes = await fetch(`${baseUrl}/api/memories`, { headers: headersA });
    const memListJson = (await memListRes.json()) as any;
    const marketEntries = memListJson.memories.filter((m: any) => m.title === 'Operating Market');
    assert.equal(marketEntries.length, 1);
    assert.equal(marketEntries[0].content, 'Expanded to Ghana and Kenya');

    // User B cannot view, edit, or delete User A memory
    const signupB = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.106' },
      body: JSON.stringify({
        name: 'Other Owner',
        email: 'master-b@eminex.test',
        password: 'MasterPassword123!',
      }),
    });
    assert.equal(signupB.status, 201);
    const tokenB = ((await signupB.json()) as any).token as string;
    const crossPatch = await fetch(`${baseUrl}/api/memories/${mem1.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ content: 'Tampered' }),
    });
    assert.equal(crossPatch.status, 404);
    const crossDel = await fetch(`${baseUrl}/api/memories/${mem1.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(crossDel.status, 404);

    // Memory selective retrieval ranks relevant entries and respects includeBusinessMemory=false
    const dbSnapshot = loadDb();
    upsertBusinessMemory(dbSnapshot, jsonA.user.id, {
      category: 'strategies',
      title: 'Retention Playbook',
      content: 'Use WhatsApp VIP loyalty broadcast after first order',
      source: 'manual',
    });
    saveDb(dbSnapshot);
    const storedUserA = dbSnapshot.users.find((u) => u.id === jsonA.user.id)!;
    const relevantContext = retrieveRelevantBusinessMemory({
      user: storedUserA,
      queryText: 'How do I improve buyer retention on WhatsApp?',
      taskMode: 'counselor',
    });
    assert.ok(relevantContext.includes('Retention Playbook'));

    const disabledContext = retrieveRelevantBusinessMemory({
      user: { ...storedUserA, preferences: { ...storedUserA.preferences, includeBusinessMemory: false } },
      queryText: 'Any question',
      taskMode: 'counselor',
    });
    assert.ok(disabledContext.includes('turned OFF'));

    // Export includes memories + bulk-delete + clear-all
    const exportRes = await fetch(`${baseUrl}/api/memory/export`, { headers: headersA });
    const exportJson = (await exportRes.json()) as any;
    assert.ok(Array.isArray(exportJson.memories) && exportJson.memories.length >= 2);

    const bulkRes = await fetch(`${baseUrl}/api/memories/bulk-delete`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ ids: [mem1.id] }),
    });
    assert.equal(bulkRes.status, 200);

    const clearAllRes = await fetch(`${baseUrl}/api/memories`, {
      method: 'DELETE',
      headers: headersA,
    });
    assert.equal(clearAllRes.status, 200);
    const afterClearList = ((await (await fetch(`${baseUrl}/api/memories`, { headers: headersA })).json()) as any)
      .memories;
    assert.equal(afterClearList.length, 0);

    // 5. Business Health historical snapshot comparison (requires >= 3 scored dimensions)
    const health1Res = await fetch(`${baseUrl}/api/health-score`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({
        dimensions: [
          { key: 'revenue', label: 'Revenue', score: 50, metricNote: 'Baseline' },
          { key: 'sales', label: 'Sales', score: 50, metricNote: 'Baseline' },
          { key: 'marketing', label: 'Marketing', score: 50, metricNote: 'Baseline' },
        ],
      }),
    });
    const h1 = ((await health1Res.json()) as any).health;
    assert.equal(h1.overallScore, 50);
    assert.equal(h1.previousOverallScore, null);

    const health2Res = await fetch(`${baseUrl}/api/health-score`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({
        dimensions: [
          { key: 'revenue', label: 'Revenue', score: 68, metricNote: 'Improved' },
          { key: 'sales', label: 'Sales', score: 68, metricNote: 'Improved' },
          { key: 'marketing', label: 'Marketing', score: 68, metricNote: 'Improved' },
        ],
      }),
    });
    const h2 = ((await health2Res.json()) as any).health;
    assert.equal(h2.overallScore, 68);
    assert.equal(h2.previousOverallScore, 50);
    assert.equal(h2.scoreDelta, 18);

    // 6. Action Plan Continuation gating
    const convCreate = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ title: 'Growth Check', mode: 'advisor' }),
    });
    const convId = ((await convCreate.json()) as any).conversation.id;
    const msgsBefore = ((await (await fetch(`${baseUrl}/api/conversations/${convId}/messages`, { headers: headersA })).json()) as any);
    assert.equal(msgsBefore.actionContinuation.hasIncompletePlan, false);

    await fetch(`${baseUrl}/api/action-plans`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        domain: 'marketing',
        task: 'Launch customer reactivation SMS',
        priority: 'High',
        status: 'Not started',
      }),
    });
    const msgsAfter = ((await (await fetch(`${baseUrl}/api/conversations/${convId}/messages`, { headers: headersA })).json()) as any);
    assert.equal(msgsAfter.actionContinuation.hasIncompletePlan, true);
    assert.equal(msgsAfter.actionContinuation.title, 'marketing');
    assert.ok(msgsAfter.actionContinuation.prompt.includes('continue'));

    // 7. Feature Status Registry
    const featuresRes = await fetch(`${baseUrl}/api/features/status`, { headers: headersA });
    assert.equal(featuresRes.status, 200);
    const featuresJson = (await featuresRes.json()) as any;
    assert.ok(Array.isArray(featuresJson.features) && featuresJson.features.length >= 5);
    const docsFeature = featuresJson.features.find((f: any) => f.id === 'documents');
    assert.equal(docsFeature.status, 'premium');

    // 8. Subscription Expiry Enforcement (expired cancelled & expired past_due -> FREE while preserving data)
    const dbForExpiry = loadDb();
    const userObjA = dbForExpiry.users.find((u) => u.id === jsonA.user.id)!;
    userObjA.subscriptionTier = 'PRO';
    userObjA.subscriptionStatus = 'cancelled';
    const subObjA = dbForExpiry.subscriptions.find((s) => s.userId === jsonA.user.id)!;
    subObjA.tier = 'PRO';
    subObjA.status = 'cancelled';
    subObjA.renewalDate = new Date(Date.now() - 86_400_000).toISOString();
    saveDb(dbForExpiry);

    const meAfterExpiryRes = await fetch(`${baseUrl}/api/auth/me`, { headers: headersA });
    assert.equal(meAfterExpiryRes.status, 200);
    const meAfterExpiry = (await meAfterExpiryRes.json()) as any;
    assert.equal(meAfterExpiry.user.subscriptionTier, 'FREE');
    assert.equal(meAfterExpiry.user.subscriptionStatus, 'expired');

    // Verify past_due grace expiry also downgrades cleanly without deleting profile
    const dbForPastDue = loadDb();
    const userObjA2 = dbForPastDue.users.find((u) => u.id === jsonA.user.id)!;
    userObjA2.subscriptionTier = 'GROWTH';
    userObjA2.subscriptionStatus = 'past_due';
    const subObjA2 = dbForPastDue.subscriptions.find((s) => s.userId === jsonA.user.id)!;
    subObjA2.tier = 'GROWTH';
    subObjA2.status = 'past_due';
    subObjA2.gracePeriodEndsAt = new Date(Date.now() - 60_000).toISOString();
    saveDb(dbForPastDue);

    const meAfterGrace = ((await (await fetch(`${baseUrl}/api/auth/me`, { headers: headersA })).json()) as any);
    assert.equal(meAfterGrace.user.subscriptionTier, 'FREE');
    assert.equal(meAfterGrace.user.subscriptionStatus, 'expired');

    const preservedOverview = ((await (await fetch(`${baseUrl}/api/overview`, { headers: headersA })).json()) as any);
    assert.equal(preservedOverview.profile.companyName, 'Apex Retail Co');
  } finally {
    server.close();
  }
});

test('Adaptive UX & Engagement Upgrade: adaptive tone routing, explicit overrides, cross-thread continuity isolation, consent-filtered engagement snapshot & settings persistence', async () => {
  const { buildContextualFollowUps, inferAdaptiveCommunicationProfile } = await import(
    '../src/server/ai/adaptive.ts'
  );
  const { generateEngagementSnapshot, retrieveRelevantBusinessMemory } = await import(
    '../src/server/ai/memory.ts'
  );

  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api', publicAndBillingRouter);
  app.use('/api', workspaceRouter);

  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 1. Register User E (new user defaults to adaptive tone & light theme)
    const signupE = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.210' },
      body: JSON.stringify({
        name: 'Adaptive Founder',
        email: 'adaptive-e@eminex.test',
        password: 'AdaptivePassword123!',
      }),
    });
    assert.equal(signupE.status, 201);
    const jsonE = (await signupE.json()) as any;
    assert.equal(jsonE.user.preferences.aiTone, 'adaptive');
    const headersE = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${jsonE.token}`,
      'x-forwarded-for': '203.0.113.210',
    };

    // Persist new tone preferences through PUT /api/settings
    for (const tone of ['professional', 'friendly', 'expert', 'beginner', 'strategic', 'adaptive']) {
      const saveTone = await fetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: headersE,
        body: JSON.stringify({ preferences: { aiTone: tone } }),
      });
      assert.equal(saveTone.status, 200);
      assert.equal(((await saveTone.json()) as any).user.preferences.aiTone, tone);
    }

    // Reject unknown tone silently without corrupting saved value
    const badTone = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: headersE,
      body: JSON.stringify({ preferences: { aiTone: 'invalid_tone' } }),
    });
    assert.equal(badTone.status, 200);
    assert.equal(((await badTone.json()) as any).user.preferences.aiTone, 'adaptive');

    // 2. Unit tests for adaptive communication routing
    const dbNow = loadDb();
    const storedE = dbNow.users.find((u) => u.id === jsonE.user.id)!;

    const greetingProfile = inferAdaptiveCommunicationProfile({
      user: storedE,
      message: 'Good morning!',
      history: [],
    });
    assert.equal(greetingProfile.style, 'friendly');
    assert.equal(greetingProfile.complexity, 'simple');
    assert.ok(greetingProfile.instruction.includes('NEVER announce your tone/mode'));
    assert.ok(greetingProfile.instruction.includes('Answer directly, clearly, and concisely'));

    const complexProfile = inferAdaptiveCommunicationProfile({
      user: storedE,
      message:
        'Our monthly revenue dropped 22% after raising prices. Diagnose the root causes and build a turnaround growth plan covering acquisition, retention, and cash flow.',
      history: [],
    });
    assert.equal(complexProfile.complexity, 'complex');
    assert.ok(complexProfile.instruction.includes('UNDERSTAND'));
    assert.ok(complexProfile.instruction.includes('ANALYZE'));
    assert.ok(complexProfile.instruction.includes('DIAGNOSE'));
    assert.ok(complexProfile.instruction.includes('STRATEGIZE'));
    assert.ok(complexProfile.instruction.includes('RECOMMEND'));
    assert.ok(complexProfile.instruction.includes('IMPLEMENT'));
    assert.ok(complexProfile.instruction.includes('MEASURE'));

    const expertProfile = inferAdaptiveCommunicationProfile({
      user: storedE,
      message: 'Analyze our LTV to CAC payback period, gross margin, and NRR cohort churn dynamics.',
      history: [],
    });
    assert.equal(expertProfile.style, 'expert');

    const beginnerOverride = inferAdaptiveCommunicationProfile({
      user: { ...storedE, preferences: { ...storedE.preferences, aiTone: 'expert' } },
      message: 'Explain cash flow margin like I am a beginner with simple examples please.',
      history: [],
    });
    assert.equal(beginnerOverride.style, 'beginner');
    assert.equal(beginnerOverride.explicitOverride, true);

    const followUps = buildContextualFollowUps({
      message: 'How should I adjust my pricing and margin?',
      reply: 'Test a tiered bundle and monitor gross margin.',
      hasOpenActions: true,
    });
    assert.equal(followUps.length, 3);
    assert.ok(followUps[0].toLowerCase().includes('pricing'));

    // 3. Cross-thread continuity & strict user isolation
    const signupF = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.211' },
      body: JSON.stringify({
        name: 'Isolated User',
        email: 'isolated-f@eminex.test',
        password: 'IsolatedPassword123!',
      }),
    });
    assert.equal(signupF.status, 201);
    const jsonF = (await signupF.json()) as any;

    const dbForConv = loadDb();
    dbForConv.conversations.push(
      {
        id: 'conv-e-1',
        userId: jsonE.user.id,
        title: 'Lagos Wholesale Distribution Plan',
        category: 'sales',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'conv-e-2',
        userId: jsonE.user.id,
        title: 'Current Active Thread',
        category: 'counselor',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
    );
    dbForConv.messages.push({
      id: 'msg-e-1',
      conversationId: 'conv-e-1',
      userId: jsonE.user.id,
      role: 'user',
      content: 'We decided to pilot wholesale distribution in Ikeja with 10 retailers.',
      createdAt: new Date().toISOString(),
    });
    dbForConv.messages.push({
      id: 'msg-e-2',
      conversationId: 'conv-e-1',
      userId: jsonE.user.id,
      role: 'assistant',
      content: 'Start with 10 high-turnover Ikeja stores and track weekly reorder rate.',
      createdAt: new Date().toISOString(),
    });
    saveDb(dbForConv);

    const contextE = retrieveRelevantBusinessMemory({
      user: storedE,
      queryText: 'Follow up on our wholesale rollout in Ikeja',
      taskMode: 'sales',
      excludeConversationId: 'conv-e-2',
    });
    assert.ok(contextE.includes('Lagos Wholesale Distribution Plan'));
    assert.ok(contextE.includes('Ikeja'));
    assert.equal(contextE.includes('Current Active Thread'), false);

    const storedF = loadDb().users.find((u) => u.id === jsonF.user.id)!;
    const contextF = retrieveRelevantBusinessMemory({
      user: storedF,
      queryText: 'wholesale distribution Ikeja',
      taskMode: 'sales',
    });
    assert.equal(contextF.includes('Ikeja'), false);
    assert.equal(contextF.includes('Lagos Wholesale Distribution Plan'), false);

    // 4. Engagement Snapshot: honest empty milestones + earned achievements + strict reminder consent
    const freshSnap = generateEngagementSnapshot(loadDb(), storedF);
    assert.equal(freshSnap.achievements.length, 0, 'New user with zero completed work must have zero fabricated achievements');
    assert.equal(freshSnap.consentedReminders.length, 0);
    assert.ok(freshSnap.dailyInsights.length >= 1);

    // Seed real completed action, active goal w/ deadline, due action, and improving health snapshots for User E
    const dbEng = loadDb();
    dbEng.actionPlans.push(
      {
        id: 'act-e-done',
        userId: jsonE.user.id,
        domain: 'sales',
        task: 'Sign first 3 wholesale partners',
        description: '',
        priority: 'High',
        owner: 'Founder',
        deadline: '2026-12-28',
        status: 'Completed',
        notes: '',
        kpi: '3 stores',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'act-e-open',
        userId: jsonE.user.id,
        domain: 'marketing',
        task: 'Launch Ikeja retailer promo flyer',
        description: '',
        priority: 'High',
        owner: 'Founder',
        deadline: '2026-12-30',
        status: 'In progress',
        notes: '',
        kpi: '10 inquiries',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
    );
    dbEng.goals.push({
      id: 'goal-e-1',
      userId: jsonE.user.id,
      category: 'revenue',
      title: 'Reach 10 wholesale accounts',
      unit: 'accounts',
      targetValue: 10,
      currentValue: 4,
      deadline: '2027-01-31',
      notes: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    dbEng.healthHistory.push(
      {
        id: 'hh-e-1',
        userId: jsonE.user.id,
        overallScore: 52,
        coverageCount: 4,
        recordedAt: new Date(Date.now() - 20 * 86_400_000).toISOString(),
      },
      {
        id: 'hh-e-2',
        userId: jsonE.user.id,
        overallScore: 67,
        coverageCount: 4,
        recordedAt: new Date().toISOString(),
      }
    );
    saveDb(dbEng);

    const overviewEngRes = await fetch(`${baseUrl}/api/overview`, { headers: headersE });
    assert.equal(overviewEngRes.status, 200);
    const overviewEngJson = (await overviewEngRes.json()) as any;
    assert.ok(overviewEngJson.engagement);
    assert.ok(overviewEngJson.engagement.achievements.some((a: any) => a.id === 'ach-actions-completed'));
    assert.ok(overviewEngJson.engagement.achievements.some((a: any) => a.id === 'ach-health-up'));
    assert.ok(overviewEngJson.engagement.consentedReminders.some((r: any) => r.type === 'action_deadline'));
    assert.ok(overviewEngJson.engagement.consentedReminders.some((r: any) => r.type === 'goal_check_in'));

    // Disable reminder preferences -> reminders must disappear immediately
    const disableRemindersRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: headersE,
      body: JSON.stringify({
        preferences: {
          notifications: {
            goalReminders: false,
            actionDeadlines: false,
            reviewReminders: false,
            subscriptionEvents: true,
          },
        },
      }),
    });
    assert.equal(disableRemindersRes.status, 200);

    const overviewNoRem = (await (await fetch(`${baseUrl}/api/overview`, { headers: headersE })).json()) as any;
    assert.equal(overviewNoRem.engagement.consentedReminders.length, 0);
  } finally {
    server.close();
  }
});

test('Admin & Super Admin Feature Controller: RBAC, create/update/disable/restore/remove, live /api/features/status, audit logs', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api', publicAndBillingRouter);
  app.use('/api/admin', adminRouter);

  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // Seed regular user, super_admin, and admin directly (production auth rate limits remain untouched)
    const dbSeed = loadDb();
    const now = new Date().toISOString();
    const mkUser = (id: string, name: string, email: string, role: 'user' | 'admin' | 'super_admin') => {
      dbSeed.users.push({
        id,
        email,
        name,
        passwordHash: hashPassword('StrongPass123!'),
        role,
        accountStatus: 'active',
        emailVerified: true,
        onboardingCompleted: true,
        subscriptionTier: 'FREE',
        subscriptionStatus: 'free',
        billingCycle: 'monthly',
        preferences: {
          theme: 'light',
          aiTone: 'adaptive',
          includeBusinessMemory: true,
          language: 'en',
          customLanguage: '',
          country: 'NG',
          preferredCurrency: 'USD',
          notifications: {
            goalReminders: true,
            actionDeadlines: true,
            reviewReminders: true,
            subscriptionEvents: true,
          },
        },
        loginCount: 1,
        createdAt: now,
        lastLoginAt: now,
        lastActiveAt: now,
      });
      return createSessionToken(id);
    };

    const userToken = mkUser('fc-user-1', 'Regular Customer', 'regular-fc@eminex.test', 'user');
    const superToken = mkUser('fc-super-1', 'Super Controller', 'super-fc@eminex.test', 'super_admin');
    const adminToken = mkUser('fc-admin-1', 'Ops Admin', 'admin-fc@eminex.test', 'admin');
    saveDb(dbSeed);

    const userHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userToken}`,
    };
    const superHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${superToken}`,
    };
    const adminHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    };

    // Normal user cannot access /api/admin/features
    for (const [method, endpoint] of [
      ['GET', '/api/admin/features'],
      ['POST', '/api/admin/features'],
      ['PATCH', '/api/admin/features/strategy'],
      ['DELETE', '/api/admin/features/strategy'],
    ] as const) {
      const denied = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: userHeaders,
        body: method === 'POST' || method === 'PATCH' ? JSON.stringify({ name: 'Nope' }) : undefined,
      });
      assert.equal(denied.status, 403);
    }

    // Regular admin STILL cannot change user roles (super_admin only)
    const adminRoleChangeDenied = await fetch(
      `${baseUrl}/api/admin/users/fc-super-1/role`,
      {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ role: 'user' }),
      }
    );
    assert.equal(adminRoleChangeDenied.status, 403);

    // Regular admin CAN list & create a custom feature
    const listRes = await fetch(`${baseUrl}/api/admin/features`, { headers: adminHeaders });
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as any;
    assert.ok(listJson.features.length >= 8);

    const invalidCreate = await fetch(`${baseUrl}/api/admin/features`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'A' }),
    });
    assert.equal(invalidCreate.status, 400);

    const createRes = await fetch(`${baseUrl}/api/admin/features`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'Investor Pitch Builder',
        category: 'Planning',
        section: 'strategy',
        status: 'coming_soon',
        requiredTier: 'GROWTH',
        description: 'Build structured investor decks from your Business Memory.',
        reason: 'Beta launching next week',
      }),
    });
    assert.equal(createRes.status, 201);
    const createdFeat = ((await createRes.json()) as any).feature;
    assert.equal(createdFeat.id, 'investor-pitch-builder');
    assert.equal(createdFeat.isCore, false);

    // Duplicate ID rejected with 409
    const dupRes = await fetch(`${baseUrl}/api/admin/features`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Investor Pitch Builder' }),
    });
    assert.equal(dupRes.status, 409);

    // Live customer /api/features/status includes the new custom feature
    const liveStatus1 = (await (
      await fetch(`${baseUrl}/api/features/status`, { headers: userHeaders })
    ).json()) as any;
    const pitchStatus = liveStatus1.features.find((f: any) => f.id === 'investor-pitch-builder');
    assert.ok(pitchStatus);
    assert.equal(pitchStatus.status, 'coming_soon');
    assert.equal(pitchStatus.reason, 'Beta launching next week');

    // Super Admin puts core feature 'strategy' into maintenance and verifies live reflection
    const patchCore = await fetch(`${baseUrl}/api/admin/features/strategy`, {
      method: 'PATCH',
      headers: superHeaders,
      body: JSON.stringify({
        status: 'maintenance',
        reason: 'Scheduled engine upgrade',
      }),
    });
    assert.equal(patchCore.status, 200);
    const liveStatus2 = (await (
      await fetch(`${baseUrl}/api/features/status`, { headers: userHeaders })
    ).json()) as any;
    const stratStatus = liveStatus2.features.find((f: any) => f.id === 'strategy');
    assert.equal(stratStatus.status, 'maintenance');
    assert.equal(stratStatus.reason, 'Scheduled engine upgrade');

    // DELETE on core feature safely disables (recoverable)
    const disableCore = await fetch(`${baseUrl}/api/admin/features/strategy`, {
      method: 'DELETE',
      headers: superHeaders,
    });
    assert.equal(disableCore.status, 200);
    const disabledBody = (await disableCore.json()) as any;
    assert.equal(disabledBody.mode, 'disabled');
    assert.equal(disabledBody.feature.enabled, false);

    // Restore core feature
    const restoreCore = await fetch(`${baseUrl}/api/admin/features/strategy`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ enabled: true, status: 'available', reason: '' }),
    });
    assert.equal(restoreCore.status, 200);
    assert.equal(((await restoreCore.json()) as any).feature.enabled, true);

    // DELETE on custom feature removes permanently
    const deleteCustom = await fetch(`${baseUrl}/api/admin/features/investor-pitch-builder`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    assert.equal(deleteCustom.status, 200);
    assert.equal(((await deleteCustom.json()) as any).mode, 'deleted');

    const liveStatus3 = (await (
      await fetch(`${baseUrl}/api/features/status`, { headers: userHeaders })
    ).json()) as any;
    assert.equal(
      liveStatus3.features.some((f: any) => f.id === 'investor-pitch-builder'),
      false
    );

    // Verify all governance actions are recorded in auditLogs
    const events = loadDb().auditLogs.map((l) => l.event);
    assert.ok(events.includes('admin_feature_created'));
    assert.ok(events.includes('admin_feature_updated'));
    assert.ok(events.includes('admin_feature_disabled'));
    assert.ok(events.includes('admin_feature_removed'));
  } finally {
    server.close();
  }
});

test('stripDataUrlPrefix handles mobile audio data URLs with codecs parameters cleanly', async () => {
  const { stripDataUrlPrefix } = await import('../src/server/files/extractor.ts');
  const samplePayload = Buffer.alloc(1024, 0x42).toString('base64');
  const dataUrl = `data:audio/webm;codecs=opus;base64,${samplePayload}`;
  const parsed = stripDataUrlPrefix(dataUrl);
  assert.equal(parsed.mime, 'audio/webm');
  assert.equal(Buffer.from(parsed.base64, 'base64').length, 1024);

  const plainDataUrl = `data:audio/mp4;base64,${samplePayload}`;
  const parsedPlain = stripDataUrlPrefix(plainDataUrl);
  assert.equal(parsedPlain.mime, 'audio/mp4');
  assert.equal(Buffer.from(parsedPlain.base64, 'base64').length, 1024);
});

test('extractInteractionText reads output_text and falls back to model_output step text blocks', async () => {
  const { extractInteractionText } = await import('../src/server/ai/provider.ts');
  assert.equal(extractInteractionText({ output_text: '  Hello Eminex AI  ' }), 'Hello Eminex AI');
  assert.equal(
    extractInteractionText({
      steps: [
        { type: 'user_input', content: [{ type: 'text', text: 'Ignored' }] },
        {
          type: 'model_output',
          content: [
            { type: 'text', text: 'Good morning,' },
            { type: 'text', text: 'how are sales today?' },
          ],
        },
      ],
    }),
    'Good morning, how are sales today?'
  );
  assert.equal(extractInteractionText({}), '');
});

test('Command Center: admin full language bypass, voice locales, site config controls & safe multi-file website uploads', async () => {
  const { getVoiceLocaleForLanguage, SUPPORTED_LANGUAGES } = await import(
    '../src/shared/entitlements.ts'
  );

  // Admin & Super Admin bypass subscription tier language locks; regular FREE user stays gated
  for (const lang of SUPPORTED_LANGUAGES) {
    assert.equal(canAccessLanguage('FREE', lang.code, 'super_admin'), true);
    assert.equal(canAccessLanguage('FREE', lang.code, 'admin'), true);
  }
  assert.equal(canAccessLanguage('FREE', 'ar', 'user'), false);
  assert.equal(canAccessLanguage('FREE', 'custom', 'user'), false);
  assert.equal(getVoiceLocaleForLanguage('fr'), 'fr-FR');
  assert.equal(getVoiceLocaleForLanguage('sw'), 'sw-KE');
  assert.equal(getVoiceLocaleForLanguage('ar'), 'ar-SA');
  assert.equal(getVoiceLocaleForLanguage('am'), 'am-ET');
  assert.equal(getVoiceLocaleForLanguage('ha'), 'ha-NG');
  assert.equal(getVoiceLocaleForLanguage('yo'), 'yo-NG');
  assert.equal(getVoiceLocaleForLanguage('ig'), 'ig-NG');

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/auth', authRouter);
  app.use('/api', publicAndBillingRouter);
  app.use('/api/admin', adminRouter);
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // Sign up regular user & verify blocked from admin site control / uploads
    const userRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.105' },
      body: JSON.stringify({
        name: 'Regular User',
        email: 'regular.cmd@eminex.test',
        password: 'StrongPassword!123',
      }),
    });
    assert.equal(userRes.status, 201);
    const userToken = ((await userRes.json()) as any).token as string;

    const deniedCfg = await fetch(`${baseUrl}/api/admin/site/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ siteName: 'Hacked' }),
    });
    assert.equal(deniedCfg.status, 403);

    // Log in as Super Admin created in earlier tests
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.99' },
      body: JSON.stringify({ email: 'admin@eminex.ai', password: 'AdminPassword123!' }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminToken = ((await adminLoginRes.json()) as any).token as string;

    // Reject javascript: URL in site config
    const badUrlRes = await fetch(`${baseUrl}/api/admin/site/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ logoUrl: 'javascript:alert(1)' }),
    });
    assert.equal(badUrlRes.status, 400);

    // Save valid site config + global AI directive (kept private from public endpoint)
    const patchCfgRes = await fetch(`${baseUrl}/api/admin/site/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        siteName: 'Eminex Global',
        announcementEnabled: true,
        announcementText: 'Multilingual voice AI is live!',
        aiGlobalDirective: 'Always stay concise and executive-ready.',
      }),
    });
    assert.equal(patchCfgRes.status, 200);

    const publicCfgRes = await fetch(`${baseUrl}/api/site/config`);
    assert.equal(publicCfgRes.status, 200);
    const publicCfgJson = (await publicCfgRes.json()) as any;
    assert.equal(publicCfgJson.config.siteName, 'Eminex Global');
    assert.equal(publicCfgJson.config.announcementText, 'Multilingual voice AI is live!');
    assert.equal('aiGlobalDirective' in publicCfgJson.config, false);

    // Multi-file upload: 1 valid PNG (public), 1 valid TXT (private), 1 blocked HTML
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    ).toString('base64');
    const uploadRes = await fetch(`${baseUrl}/api/admin/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        files: [
          {
            originalName: 'banner.png',
            mimeType: 'image/png',
            dataBase64: `data:image/png;base64,${tinyPng}`,
            category: 'hero_banner',
            visibility: 'public',
          },
          {
            originalName: 'internal-notes.txt',
            mimeType: 'text/plain',
            dataBase64: Buffer.from('Private strategy notes').toString('base64'),
            category: 'knowledge',
            visibility: 'private',
          },
          {
            originalName: 'unsafe.html',
            mimeType: 'text/html',
            dataBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
            category: 'general',
            visibility: 'public',
          },
        ],
      }),
    });
    assert.equal(uploadRes.status, 201);
    const uploadJson = (await uploadRes.json()) as any;
    assert.equal(uploadJson.assets.length, 2);
    assert.equal(uploadJson.errors.length, 1);

    const publicAsset = uploadJson.assets.find((a: any) => a.originalName === 'banner.png');
    const privateAsset = uploadJson.assets.find((a: any) => a.originalName === 'internal-notes.txt');
    assert.ok(publicAsset && privateAsset);

    // Public asset is served with nosniff
    const pubFileRes = await fetch(`${baseUrl}${publicAsset.url}`);
    assert.equal(pubFileRes.status, 200);
    assert.equal(pubFileRes.headers.get('x-content-type-options'), 'nosniff');

    // Private asset rejects unauthenticated & regular users, allows admin
    assert.equal((await fetch(`${baseUrl}${privateAsset.url}`)).status, 401);
    assert.equal(
      (await fetch(`${baseUrl}${privateAsset.url}`, { headers: { Authorization: `Bearer ${userToken}` } })).status,
      403
    );
    assert.equal(
      (await fetch(`${baseUrl}${privateAsset.url}`, { headers: { Authorization: `Bearer ${adminToken}` } })).status,
      200
    );

    // Delete both uploaded assets cleanly
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/assets/${publicAsset.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      })).status,
      200
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/assets/${privateAsset.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      })).status,
      200
    );

    // Per-transaction tax & fee quote (default 7.5% on $20 STARTER = $1.50 tax -> $21.50 total)
    const defaultTaxRes = await fetch(
      `${baseUrl}/api/billing/fee-quote?tier=STARTER&billingCycle=monthly&currency=USD`,
      { headers: { Authorization: `Bearer ${userToken}` } }
    );
    assert.equal(defaultTaxRes.status, 200);
    const defaultTaxJson = (await defaultTaxRes.json()) as any;
    assert.equal(defaultTaxJson.taxRatePercent, 7.5);
    assert.equal(defaultTaxJson.applicableTax, 1.5);
    assert.equal(defaultTaxJson.totalPayable, 21.5);

    // Admin updates per-transaction tax to 10% and verifies checkout fee quote reflects it immediately
    const updateTaxRes = await fetch(`${baseUrl}/api/admin/site/config`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        taxEnabled: true,
        taxRatePercent: 10,
        taxLabel: 'Digital VAT',
      }),
    });
    assert.equal(updateTaxRes.status, 200);
    const updatedTaxRes = await fetch(
      `${baseUrl}/api/billing/fee-quote?tier=STARTER&billingCycle=monthly&currency=USD`,
      { headers: { Authorization: `Bearer ${userToken}` } }
    );
    assert.equal(updatedTaxRes.status, 200);
    const updatedTaxJson = (await updatedTaxRes.json()) as any;
    assert.equal(updatedTaxJson.taxRatePercent, 10);
    assert.equal(updatedTaxJson.taxLabel, 'Digital VAT');
    assert.equal(updatedTaxJson.applicableTax, 2);
    assert.equal(updatedTaxJson.totalPayable, 22);

    // Live tax news lookup (without external API keys) parses RSS headlines & applies rate to checkout
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://news.google.com/rss/search')) {
        const rssXml = `<?xml version="1.0" encoding="UTF-8"?><rss><channel>
          <item>
            <title>Nigeria Tax Act retains 7.5% VAT rate on digital services in 2026 - BusinessDay</title>
            <link>https://businessday.ng/tax-act-2026</link>
            <pubDate>Mon, 28 Dec 2026 08:00:00 GMT</pubDate>
            <source url="https://businessday.ng">BusinessDay</source>
          </item>
        </channel></rss>`;
        return new Response(rssXml, { status: 200, headers: { 'Content-Type': 'application/xml' } });
      }
      return realFetch(input, init);
    }) as typeof fetch;

    try {
      const taxNewsRes = await realFetch(`${baseUrl}/api/admin/tax/research-latest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ country: 'NG', applyToConfig: true }),
      });
      assert.equal(taxNewsRes.status, 200);
      const taxNewsJson = (await taxNewsRes.json()) as any;
      assert.equal(taxNewsJson.report.recommendedRatePercent, 7.5);
      assert.ok(taxNewsJson.report.headlines.length >= 1);
      assert.equal(taxNewsJson.config.taxRatePercent, 7.5);
    } finally {
      globalThis.fetch = realFetch;
    }

    // Verified phone self-service password recovery works without RESEND_API_KEY
    const phoneReqRes = await fetch(`${baseUrl}/api/auth/phone/verify-request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ phone: '+2348091112233' }),
    });
    assert.equal(phoneReqRes.status, 200);
    const phoneCode = ((await phoneReqRes.json()) as any).verificationPreviewCode;

    const phoneConfirmRes = await fetch(`${baseUrl}/api/auth/phone/verify-confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ code: phoneCode }),
    });
    assert.equal(phoneConfirmRes.status, 200);

    const forgotRes = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'regular.cmd@eminex.test', verifiedPhone: '+2348091112233' }),
    });
    assert.equal(forgotRes.status, 200);
    const forgotJson = (await forgotRes.json()) as any;
    assert.equal(forgotJson.phoneVerifiedRecovery, true);
    assert.ok(forgotJson.recoveryToken);
  } finally {
    server.close();
  }
});

test('Centralized AI API, Subscription Tiers (Free, Growth, Pro+), Voice Conversations, Speed & Three-Dot UI, and 10-Min Inactivity Logout', async () => {
  const {
    getAIProvider,
    getCentralizedApiConfigStatus,
    getSTTProvider,
  } = await import('../src/server/ai/provider.ts');
  const { clearLivePlanCache } = await import('../src/server/routes/billingAndAdmin.ts');
  const {
    INACTIVITY_TIMEOUT_MS,
    setSessionLastActivityForTest,
  } = await import('../src/server/security.ts');
  const { getTierRateLimitPerMinute } = await import('../src/shared/entitlements.ts');

  assert.equal(INACTIVITY_TIMEOUT_MS, 10 * 60 * 1000);

  // 1. Verify centralized single-gateway AI provider architecture & singleton identity
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  const prevFlwSecret = process.env.FLUTTERWAVE_SECRET_KEY;
  const prevPlanGrowth = process.env.FLW_PLAN_BUSINESS_MONTHLY;
  const originalFetch = globalThis.fetch;

  process.env.GEMINI_API_KEY = 'test-centralized-gemini-key';
  const apiStatus = getCentralizedApiConfigStatus();
  assert.equal(apiStatus.configured, true);
  assert.equal(apiStatus.architecture, 'centralized_single_gateway');
  assert.equal(apiStatus.powersAllSubscriptions, true);
  assert.strictEqual(getAIProvider('gemini'), getAIProvider());
  assert.strictEqual(getAIProvider('gemini'), getSTTProvider('gemini'));

  // Verify rate limits scale per subscription tier while powered by the single API
  assert.equal(getTierRateLimitPerMinute('FREE'), 10);
  assert.equal(getTierRateLimitPerMinute('STARTER'), 14);
  assert.equal(getTierRateLimitPerMinute('GROWTH'), 18);
  assert.equal(getTierRateLimitPerMinute('PRO'), 25);
  assert.equal(getTierRateLimitPerMinute('EXPERTISE'), 40);
  assert.equal(getTierRateLimitPerMinute('ENTERPRISE'), 40);

  // Stub centralized AI generate & STT transcribe on the singleton provider so we can assert
  // lowLatency, voice transcription, and per-tier quotas without external network dependency.
  const provider = getAIProvider('gemini') as any;
  const sttProvider = getSTTProvider('gemini') as any;
  const origGenerate = provider.generate.bind(provider);
  const origTranscribe = sttProvider.transcribe.bind(sttProvider);
  const recordedGenerateReqs: Array<any> = [];

  provider.generate = async (req: any) => {
    recordedGenerateReqs.push(req);
    return {
      text: `Centralized AI response (lowLatency=${Boolean(req.lowLatency)})`,
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      inputTokens: 42,
      outputTokens: 28,
    };
  };
  sttProvider.transcribe = async (req: any) => {
    return {
      transcript: `Voice question in ${req.languageName || 'English'}: how can I boost weekly cash flow?`,
      provider: 'gemini',
      model: 'gemini-3.5-transcribe',
      inputTokens: 120,
      outputTokens: 16,
    };
  };

  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/auth', authRouter);
  app.use('/api', publicAndBillingRouter);
  app.use('/api', workspaceRouter);
  app.use('/api', phase2Router);
  app.use('/api/admin', adminRouter);

  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 2. Verify /api/plans syncs env plan price overrides & exposes centralized apiArchitecture metadata
    process.env.FLUTTERWAVE_SECRET_KEY = 'FLWSECK_TEST-mock';
    process.env.FLW_PLAN_BUSINESS_MONTHLY = '99123';
    clearLivePlanCache();

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://api.flutterwave.com/v3/payment-plans/99123')) {
        return new Response(
          JSON.stringify({
            status: 'success',
            data: { id: 99123, name: 'Eminex Growth Monthly', amount: 65, currency: 'USD' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const syncedPlansRes = await originalFetch(`${baseUrl}/api/plans?refresh=1`);
    assert.equal(syncedPlansRes.status, 200);
    const syncedPlansJson = (await syncedPlansRes.json()) as any;
    assert.equal(syncedPlansJson.apiArchitecture.mode, 'centralized_single_gateway');
    assert.equal(syncedPlansJson.apiArchitecture.configured, true);
    const growthSynced = syncedPlansJson.allPlans.find((p: any) => p.tier === 'GROWTH');
    assert.equal(growthSynced.monthlyPriceUsd, 65);
    assert.equal(growthSynced.syncedFromEnv, true);

    // Clear env override back to default catalog ($50 Growth)
    delete process.env.FLW_PLAN_BUSINESS_MONTHLY;
    clearLivePlanCache();
    globalThis.fetch = originalFetch;

    // 3. FREE SUBSCRIPTION TEST
    const freeSignup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.11' },
      body: JSON.stringify({
        name: 'Free Tier Tester',
        email: 'free-tier@eminex.test',
        password: 'FreeTierPassword123!',
      }),
    });
    assert.equal(freeSignup.status, 201);
    const freeJson = (await freeSignup.json()) as any;
    const freeToken = freeJson.token as string;
    const freeUserId = freeJson.user.id as string;
    assert.equal(freeJson.user.subscriptionTier, 'FREE');
    assert.equal(freeJson.entitlements.dailyAiRequests, 15);
    assert.equal(freeJson.entitlements.maxStrategies, 2);
    assert.equal(freeJson.entitlements.maxGoals, 3);
    assert.equal(freeJson.entitlements.maxActionItems, 8);
    const freeHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${freeToken}`,
      'x-forwarded-for': '198.51.100.11',
    };

    // Free user can create conversation + send fast counselor chat (verifies lowLatency: true for speed!)
    const convCreate = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: freeHeaders,
      body: JSON.stringify({ title: 'Speed & Voice Check', category: 'counselor' }),
    });
    assert.equal(convCreate.status, 201);
    const convId = ((await convCreate.json()) as any).conversation.id;

    const chatRes = await fetch(`${baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST',
      headers: freeHeaders,
      body: JSON.stringify({ content: 'Give me one fast tip to improve customer retention.' }),
    });
    assert.equal(chatRes.status, 200);
    const chatJson = (await chatRes.json()) as any;
    assert.ok(chatJson.assistantMessage.content.includes('Centralized AI response'));
    assert.equal(recordedGenerateReqs[0]?.lowLatency, true);
    assert.equal(chatJson.dailyAiUsed, 1);

    // 4. VOICE CONVERSATION TEST (STT transcription + voice turn to Counselor)
    // Short audio rejects with 400
    const badAudioRes = await fetch(`${baseUrl}/api/voice/transcribe`, {
      method: 'POST',
      headers: freeHeaders,
      body: JSON.stringify({
        audioBase64: Buffer.from('tiny').toString('base64'),
        mimeType: 'audio/webm',
      }),
    });
    assert.equal(badAudioRes.status, 400);

    // Valid audio transcribes cleanly through centralized STT provider and feeds Counselor
    const sampleAudioBase64 = `data:audio/webm;codecs=opus;base64,${Buffer.alloc(2048, 0x55).toString('base64')}`;
    const voiceSttRes = await fetch(`${baseUrl}/api/voice/transcribe`, {
      method: 'POST',
      headers: freeHeaders,
      body: JSON.stringify({
        audioBase64: sampleAudioBase64,
        mimeType: 'audio/webm',
        dialect: 'en-NG',
        language: 'en',
      }),
    });
    assert.equal(voiceSttRes.status, 200);
    const voiceSttJson = (await voiceSttRes.json()) as any;
    assert.ok(voiceSttJson.transcript.includes('boost weekly cash flow'));
    assert.equal(voiceSttJson.dailyAiUsed, 2);

    const voiceTurnRes = await fetch(`${baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST',
      headers: freeHeaders,
      body: JSON.stringify({ content: voiceSttJson.transcript }),
    });
    assert.equal(voiceTurnRes.status, 200);
    assert.equal(((await voiceTurnRes.json()) as any).dailyAiUsed, 3);

    // Free user is blocked (403) from Social Intelligence, Market Intelligence, Document Intelligence, Research & Reports, and locked languages
    assert.equal(
      (
        await fetch(`${baseUrl}/api/social/content/generate`, {
          method: 'POST',
          headers: freeHeaders,
          body: JSON.stringify({ platform: 'linkedin', topic: 'Launch', goal: 'Leads' }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/market-research`, {
          method: 'POST',
          headers: freeHeaders,
          body: JSON.stringify({ query: 'West Africa B2B retail trends' }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/documents`, {
          method: 'POST',
          headers: freeHeaders,
          body: JSON.stringify({
            title: 'Test Doc',
            fileName: 'notes.txt',
            mimeType: 'text/plain',
            base64Data: Buffer.from('Sample document text').toString('base64'),
          }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/reports/generate`, {
          method: 'POST',
          headers: freeHeaders,
          body: JSON.stringify({ mode: 'report', topic: 'Q3 performance' }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/settings`, {
          method: 'PUT',
          headers: freeHeaders,
          body: JSON.stringify({ preferences: { language: 'fr' } }),
        })
      ).status,
      403
    );

    // Enforce Free tier resource cap (maxGoals = 3) & daily AI request cap (15/day)
    for (let i = 0; i < 3; i++) {
      const gRes = await fetch(`${baseUrl}/api/goals`, {
        method: 'POST',
        headers: freeHeaders,
        body: JSON.stringify({
          category: 'revenue',
          title: `Goal ${i + 1}`,
          unit: 'USD',
          targetValue: 1000 * (i + 1),
          currentValue: 100,
          deadline: '2026-12-31',
        }),
      });
      assert.equal(gRes.status, 201);
    }
    const fourthGoalRes = await fetch(`${baseUrl}/api/goals`, {
      method: 'POST',
      headers: freeHeaders,
      body: JSON.stringify({
        category: 'revenue',
        title: 'Blocked 4th Goal',
        unit: 'USD',
        targetValue: 5000,
        currentValue: 0,
        deadline: '2026-12-31',
      }),
    });
    assert.equal(fourthGoalRes.status, 403);

    // Top up Free user today AI usage to 15/15 and confirm 16th request hits 429 quota
    const dbQuota = loadDb();
    const todayIso = new Date().toISOString();
    while (dbQuota.aiUsage.filter((u) => u.userId === freeUserId && u.createdAt.startsWith(todayIso.slice(0, 10))).length < 15) {
      dbQuota.aiUsage.unshift({
        id: crypto.randomUUID(),
        userId: freeUserId,
        feature: 'test_seed',
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
        inputTokens: 10,
        outputTokens: 10,
        subscriptionTier: 'FREE',
        createdAt: todayIso,
      });
    }
    saveDb(dbQuota);

    const freeQuotaHit = await fetch(`${baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST',
      headers: freeHeaders,
      body: JSON.stringify({ content: 'Exceed free daily cap' }),
    });
    assert.equal(freeQuotaHit.status, 429);

    // 5. GROWTH SUBSCRIPTION TEST (unlocks Social + Market Intelligence + Yo/Ig/Ha + 150/day, keeps Pro docs locked)
    const dbTierUpgrade = loadDb();
    const freeStoredUser = dbTierUpgrade.users.find((u) => u.id === freeUserId)!;
    freeStoredUser.subscriptionTier = 'GROWTH';
    freeStoredUser.subscriptionStatus = 'active';
    saveDb(dbTierUpgrade);

    // Daily quota immediately expands from 15 -> 150 under same centralized API
    const growthChatRes = await fetch(`${baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST',
      headers: freeHeaders,
      body: JSON.stringify({ content: 'Now running on Growth plan.' }),
    });
    assert.equal(growthChatRes.status, 200);

    // Growth unlocks Yoruba language + Market Research + Social Content
    const yoSettingRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: freeHeaders,
      body: JSON.stringify({ preferences: { language: 'yo' } }),
    });
    assert.equal(yoSettingRes.status, 200);

    const growthMarketRes = await fetch(`${baseUrl}/api/market-research`, {
      method: 'POST',
      headers: freeHeaders,
      body: JSON.stringify({ query: 'SME demand in Lagos', sector: 'Retail', region: 'Nigeria' }),
    });
    assert.equal(growthMarketRes.status, 201);

    const growthSocialRes = await fetch(`${baseUrl}/api/social/content/generate`, {
      method: 'POST',
      headers: freeHeaders,
      body: JSON.stringify({ platform: 'instagram', topic: 'Weekend sale', goal: 'Orders' }),
    });
    assert.equal(growthSocialRes.status, 200);

    // Growth still blocks Pro-only Document Intelligence & Research Reports (403)
    assert.equal(
      (
        await fetch(`${baseUrl}/api/documents`, {
          method: 'POST',
          headers: freeHeaders,
          body: JSON.stringify({
            title: 'Growth Blocked Doc',
            fileName: 'notes.txt',
            mimeType: 'text/plain',
            base64Data: Buffer.from('Sample document text').toString('base64'),
          }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/reports/generate`, {
          method: 'POST',
          headers: freeHeaders,
          body: JSON.stringify({ mode: 'report', topic: 'Growth Q3 Review' }),
        })
      ).status,
      403
    );

    // 6. PRO & HIGHER SUBSCRIPTIONS TEST (PRO -> EXPERTISE -> ENTERPRISE)
    for (const [tier, expectedDaily, expectedCustomLangStatus] of [
      ['PRO', 500, 403],
      ['EXPERTISE', 2000, 403],
      ['ENTERPRISE', 10000, 200],
    ] as const) {
      const dbUp = loadDb();
      dbUp.users.find((u) => u.id === freeUserId)!.subscriptionTier = tier;
      saveDb(dbUp);

      const overviewRes = await fetch(`${baseUrl}/api/overview`, { headers: freeHeaders });
      assert.equal(overviewRes.status, 200);
      const overviewJson = (await overviewRes.json()) as any;
      assert.equal(overviewJson.entitlements.tier, tier);
      assert.equal(overviewJson.entitlements.dailyAiRequests, expectedDaily);

      // Pro+ unlocks French & Research/Reports + Document Intelligence
      const frRes = await fetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: freeHeaders,
        body: JSON.stringify({ preferences: { language: 'fr' } }),
      });
      assert.equal(frRes.status, 200);

      const docUploadRes = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: freeHeaders,
        body: JSON.stringify({
          title: `${tier} Quarterly Brief`,
          fileName: 'brief.txt',
          mimeType: 'text/plain',
          contentText: 'Revenue increased 18% quarter-over-quarter.',
        }),
      });
      assert.equal(docUploadRes.status, 201);

      const reportRes = await fetch(`${baseUrl}/api/reports/generate`, {
        method: 'POST',
        headers: freeHeaders,
        body: JSON.stringify({ mode: 'report', topic: `${tier} executive report` }),
      });
      assert.equal(reportRes.status, 200);

      // Custom language only allowed on ENTERPRISE
      const customLangRes = await fetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: freeHeaders,
        body: JSON.stringify({ preferences: { language: 'custom', customLanguage: 'Portuguese' } }),
      });
      assert.equal(customLangRes.status, expectedCustomLangStatus);
    }

    // 7. VERIFY THREE-DOT ANIMATION MARKERS IN COUNSELOR VIEW SOURCE & 10-MIN INACTIVITY IN APP.TSX
    const counselorSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/workspace/CounselorView.tsx'),
      'utf8'
    );
    assert.ok(counselorSrc.includes('data-testid="counselor-typing-indicator"'));
    assert.ok(counselorSrc.includes('animate-bounce [animation-delay:-0.3s]'));
    assert.ok(counselorSrc.includes('animate-bounce [animation-delay:-0.15s]'));

    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    assert.ok(appSrc.includes('INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000'));
    assert.ok(appSrc.includes('forceInactivityLogout'));

    // 8. SERVER-SIDE 10-MINUTE INACTIVITY AUTO-LOGOUT TEST
    // Still active at 9m55s idle -> succeeds (200)
    setSessionLastActivityForTest(freeToken, Date.now() - (9 * 60 * 1000 + 55_000));
    const activeAt9m55s = await fetch(`${baseUrl}/api/auth/me`, { headers: freeHeaders });
    assert.equal(activeAt9m55s.status, 200);

    // Idle > 10m01s -> automatically rejected with 401 inactivity_timeout
    setSessionLastActivityForTest(freeToken, Date.now() - (10 * 60 * 1000 + 1_000));
    const expiredAt10m = await fetch(`${baseUrl}/api/auth/me`, { headers: freeHeaders });
    assert.equal(expiredAt10m.status, 401);
    const expiredJson = (await expiredAt10m.json()) as any;
    assert.equal(expiredJson.code, 'inactivity_timeout');
    assert.ok(expiredJson.error.includes('10 minutes'));
  } finally {
    provider.generate = origGenerate;
    sttProvider.transcribe = origTranscribe;
    globalThis.fetch = originalFetch;
    clearLivePlanCache();
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    if (prevFlwSecret === undefined) delete process.env.FLUTTERWAVE_SECRET_KEY;
    else process.env.FLUTTERWAVE_SECRET_KEY = prevFlwSecret;
    if (prevPlanGrowth === undefined) delete process.env.FLW_PLAN_BUSINESS_MONTHLY;
    else process.env.FLW_PLAN_BUSINESS_MONTHLY = prevPlanGrowth;
    server.close();
  }
});

test('Unified EMINEX_BILLING_API_KEY Control API, Fast SSE Chat Streaming, Gemini TTS Voice Speak, and On-Demand Mic UI', async () => {
  const { getAIProvider, getTTSProvider } = await import('../src/server/ai/provider.ts');
  const { clearLivePlanCache } = await import('../src/server/routes/billingAndAdmin.ts');

  const prevBillingKey = process.env.EMINEX_BILLING_API_KEY;
  const prevFlwSecret = process.env.FLUTTERWAVE_SECRET_KEY;
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  const originalFetch = globalThis.fetch;

  const provider = getAIProvider('gemini') as any;
  const ttsProvider = getTTSProvider('gemini') as any;
  const origGenerate = provider.generate.bind(provider);
  const origGenerateStream = provider.generateStream?.bind(provider);
  const origSynthesize = ttsProvider.synthesize.bind(ttsProvider);

  process.env.GEMINI_API_KEY = 'test-centralized-gemini-key';
  delete process.env.FLUTTERWAVE_SECRET_KEY;
  // A single unified control key powers Flutterwave & all subscription controls
  process.env.EMINEX_BILLING_API_KEY = 'FLWSECK_TEST-unified-control-key';

  let recordedFlwAuthHeader = '';
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('https://api.flutterwave.com/v3/payment-plans')) {
      recordedFlwAuthHeader = String((init?.headers as any)?.Authorization || '');
      return new Response(
        JSON.stringify({
          status: 'success',
          data: [
            { id: 7001, name: 'Eminex Starter Monthly', amount: 22, currency: 'USD', interval: 'monthly', status: 'active' },
            { id: 7002, name: 'Eminex Pro Monthly', amount: 99, currency: 'USD', interval: 'monthly', status: 'active' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith('https://api.flutterwave.com/v3/transactions/fee')) {
      return new Response(
        JSON.stringify({ status: 'success', data: { fee: 0, stamp_duty: 0 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith('https://api.flutterwave.com/v3/payments')) {
      recordedFlwAuthHeader = String((init?.headers as any)?.Authorization || '');
      return new Response(
        JSON.stringify({
          status: 'success',
          data: { link: 'https://checkout.flutterwave.com/v3/hosted/pay/unified-ctrl' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return originalFetch(input, init);
  };

  provider.generateStream = async (_req: any, onDelta: (chunk: string) => void) => {
    onDelta('To stabilize revenue quickly, ');
    onDelta('segment your top 20% repeat buyers and launch a 14-day retention cadence.');
    return {
      text: 'To stabilize revenue quickly, segment your top 20% repeat buyers and launch a 14-day retention cadence.',
      provider: 'gemini',
      model: 'gemini-helium',
      inputTokens: 32,
      outputTokens: 21,
    };
  };

  let capturedTtsVoice = '';
  let capturedTtsLang = '';
  ttsProvider.synthesize = async (req: any) => {
    capturedTtsVoice = req.voice;
    capturedTtsLang = req.language;
    return {
      audioBase64: Buffer.from('RIFF_MOCK_WAV_AUDIO').toString('base64'),
      mimeType: 'audio/wav',
      provider: 'gemini',
      model: 'gemini-3.8-flash-lite-tts',
    };
  };

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api', publicAndBillingRouter);
  app.use('/api', workspaceRouter);
  app.use('/api/admin', adminRouter);

  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    clearLivePlanCache();

    // 1. /api/plans syncs Flutterwave payment plans & exposes unified billing architecture
    const plansRes = await originalFetch(`${baseUrl}/api/plans`);
    assert.equal(plansRes.status, 200);
    const plansJson = (await plansRes.json()) as any;
    assert.equal(plansJson.billingArchitecture.mode, 'unified_billing_control');
    assert.equal(plansJson.billingArchitecture.configured, true);
    assert.equal(plansJson.billingArchitecture.flutterwaveConnected, true);
    const starterPlan = (plansJson.plans as any[]).find((p) => p.tier === 'STARTER');
    const proPlan = (plansJson.plans as any[]).find((p) => p.tier === 'PRO');
    assert.equal(starterPlan?.monthlyPriceUsd, 22);
    assert.equal(proPlan?.monthlyPriceUsd, 99);
    assert.equal(recordedFlwAuthHeader, 'Bearer FLWSECK_TEST-unified-control-key');

    // 2. Unauthorized /api/control/* calls reject cleanly
    const unauthControl = await originalFetch(`${baseUrl}/api/control/status`);
    assert.equal(unauthControl.status, 401);

    const wrongKeyControl = await originalFetch(`${baseUrl}/api/control/status`, {
      headers: { Authorization: 'Bearer wrong-control-key' },
    });
    assert.equal(wrongKeyControl.status, 403);

    // 3. Authorized /api/control/* calls manage all subscriptions & sync Flutterwave
    const controlHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer FLWSECK_TEST-unified-control-key',
    };

    const statusRes = await originalFetch(`${baseUrl}/api/control/status`, {
      headers: controlHeaders,
    });
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as any;
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.activeEnvVar, 'EMINEX_BILLING_API_KEY');
    assert.equal(statusJson.flutterwave.connected, true);

    const signupRes = await originalFetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.77' },
      body: JSON.stringify({
        name: 'Stream Tester',
        email: 'stream-tts@eminex.test',
        password: 'StreamPassword123!',
      }),
    });
    assert.equal(signupRes.status, 201);
    const signupJson = (await signupRes.json()) as any;
    const userId = signupJson.user.id as string;
    const userHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${signupJson.token}`,
      'x-forwarded-for': '198.51.100.77',
    };

    // Upgrade user tier via unified Control API
    const patchTierRes = await originalFetch(`${baseUrl}/api/control/subscriptions/${userId}/tier`, {
      method: 'PATCH',
      headers: controlHeaders,
      body: JSON.stringify({ tier: 'GROWTH', billingCycle: 'annual', status: 'active' }),
    });
    assert.equal(patchTierRes.status, 200);
    assert.equal(((await patchTierRes.json()) as any).user.subscriptionTier, 'GROWTH');

    const subsListRes = await originalFetch(`${baseUrl}/api/control/subscriptions`, {
      headers: controlHeaders,
    });
    assert.equal(subsListRes.status, 200);
    const subsList = ((await subsListRes.json()) as any).subscriptions as any[];
    assert.ok(subsList.some((u) => u.userId === userId && u.tier === 'GROWTH'));

    const syncFlwRes = await originalFetch(`${baseUrl}/api/control/sync-flutterwave`, {
      method: 'POST',
      headers: controlHeaders,
    });
    assert.equal(syncFlwRes.status, 200);
    assert.equal(((await syncFlwRes.json()) as any).ok, true);

    // Flutterwave checkout uses EMINEX_BILLING_API_KEY automatically even when FLUTTERWAVE_SECRET_KEY is unset
    const checkoutRes = await originalFetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({ tier: 'PRO', billingCycle: 'monthly' }),
    });
    assert.equal(checkoutRes.status, 200);
    const checkoutJson = (await checkoutRes.json()) as any;
    assert.equal(checkoutJson.configured, true);
    assert.ok(checkoutJson.checkoutUrl.includes('unified-ctrl'));

    // 4. Fast SSE Chat Streaming endpoint emits incremental delta + done events & persists
    const convRes = await originalFetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({ title: 'Fast Stream Test', category: 'counselor' }),
    });
    assert.equal(convRes.status, 201);
    const convId = ((await convRes.json()) as any).conversation.id;

    const streamRes = await originalFetch(`${baseUrl}/api/conversations/${convId}/messages/stream`, {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({ content: 'How can we lift repeat orders this month?' }),
    });
    assert.equal(streamRes.status, 200);
    assert.ok((streamRes.headers.get('content-type') || '').includes('text/event-stream'));

    const sseBody = await streamRes.text();
    const events = sseBody
      .split('\n\n')
      .map((blk) => blk.trim())
      .filter((blk) => blk.startsWith('data:'))
      .map((blk) => JSON.parse(blk.slice(5).trim()));

    const deltas = events.filter((e) => e.type === 'delta');
    const doneEvt = events.find((e) => e.type === 'done');
    assert.ok(deltas.length >= 2);
    assert.ok(doneEvt);
    assert.ok(doneEvt.assistantMessage.content.includes('14-day retention cadence'));
    assert.equal(doneEvt.dailyAiUsed, 1);

    // 5. Server-side Audible Gemini TTS endpoint returns audio/wav cleanly
    const ttsRes = await originalFetch(`${baseUrl}/api/voice/speak`, {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({
        text: '**Key Priority:** Call your top 10 clients today at `https://example.com`.',
        dialect: 'en-GB',
        language: 'en',
        voice: 'Charon',
      }),
    });
    assert.equal(ttsRes.status, 200);
    const ttsJson = (await ttsRes.json()) as any;
    assert.equal(ttsJson.mimeType, 'audio/wav');
    assert.equal(ttsJson.model, 'gemini-3.8-flash-lite-tts');
    assert.ok(ttsJson.audioBase64.length > 8);
    assert.equal(capturedTtsVoice, 'Charon');
    assert.equal(capturedTtsLang, 'en-GB');
    assert.equal(ttsJson.dailyAiUsed, 2);

    // 6. Verify CounselorView.tsx wires SSE stream, /api/voice/speak, ChatGPT composer, and direct getUserMedia
    const counselorSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/workspace/CounselorView.tsx'),
      'utf8'
    );
    assert.ok(counselorSrc.includes('/messages/stream'));
    assert.ok(counselorSrc.includes('/api/voice/speak'));
    assert.ok(counselorSrc.includes('navigator.mediaDevices.getUserMedia'));
    assert.equal(counselorSrc.includes('isPolicyDisallowingMic'), false);
  } finally {
    provider.generate = origGenerate;
    if (origGenerateStream) provider.generateStream = origGenerateStream;
    else delete provider.generateStream;
    ttsProvider.synthesize = origSynthesize;
    globalThis.fetch = originalFetch;
    clearLivePlanCache();
    if (prevBillingKey === undefined) delete process.env.EMINEX_BILLING_API_KEY;
    else process.env.EMINEX_BILLING_API_KEY = prevBillingKey;
    if (prevFlwSecret === undefined) delete process.env.FLUTTERWAVE_SECRET_KEY;
    else process.env.FLUTTERWAVE_SECRET_KEY = prevFlwSecret;
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    server.close();
  }
});

test('Single FLUTTERWAVE_SECRET_KEY Alone Diversifies Across Subscriptions, Checkout, Auto Plan Sync, Webhooks & Control API', async () => {
  const { clearLivePlanCache, getUnifiedBillingControlConfig } = await import(
    '../src/server/routes/billingAndAdmin.ts'
  );

  const prevBillingKey = process.env.EMINEX_BILLING_API_KEY;
  const prevFlwSecret = process.env.FLUTTERWAVE_SECRET_KEY;
  const prevFlwApiAlias = process.env.FLUTTERWAVE_API_KEY;
  const prevWebhookHash = process.env.FLUTTERWAVE_WEBHOOK_HASH;
  const originalFetch = globalThis.fetch;

  delete process.env.EMINEX_BILLING_API_KEY;
  delete process.env.FLUTTERWAVE_WEBHOOK_HASH;
  delete process.env.FLUTTERWAVE_API_KEY;
  process.env.FLUTTERWAVE_SECRET_KEY = 'MY_FLUTTERWAVE_SECRET_KEY';
  assert.equal(getUnifiedBillingControlConfig().configured, false);
  process.env.FLUTTERWAVE_API_KEY = 'FLWSECK_TEST-alias-key';
  assert.equal(getUnifiedBillingControlConfig().configured, true);
  assert.equal(getUnifiedBillingControlConfig().activeEnvVar, 'FLUTTERWAVE_API_KEY');
  delete process.env.FLUTTERWAVE_API_KEY;
  process.env.FLUTTERWAVE_SECRET_KEY = 'FLWSECK_TEST-single-master-key';

  let capturedCheckoutPayload: any = null;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('https://api.flutterwave.com/v3/payment-plans')) {
      return new Response(
        JSON.stringify({
          status: 'success',
          meta: { page_info: { total_pages: 1 } },
          data: [
            { id: 8101, name: 'Eminex Growth Monthly', amount: 55, currency: 'USD', interval: 'monthly', status: 'active' },
            { id: 8102, name: 'Eminex Expertise Monthly', amount: 210, currency: 'USD', interval: 'monthly', status: 'active' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith('https://api.flutterwave.com/v3/transactions/fee')) {
      return new Response(
        JSON.stringify({ status: 'success', data: { fee: 0, stamp_duty: 0 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith('https://api.flutterwave.com/v3/payments')) {
      capturedCheckoutPayload = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          status: 'success',
          data: { link: 'https://checkout.flutterwave.com/v3/hosted/pay/single-key' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/transactions/') && url.includes('/verify')) {
      const txRef = capturedCheckoutPayload?.tx_ref || '';
      const totalPayable = capturedCheckoutPayload?.amount || 55;
      return new Response(
        JSON.stringify({
          status: 'success',
          data: {
            id: 998877,
            status: 'successful',
            tx_ref: txRef,
            currency: 'USD',
            amount: totalPayable,
            customer: { email: 'singlekey@eminex.test' },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return originalFetch(input, init);
  };

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api', publicAndBillingRouter);

  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    clearLivePlanCache();

    // 1. /api/plans reflects single key powering Flutterwave & subscription control
    const plansRes = await originalFetch(`${baseUrl}/api/plans?refresh=1`);
    assert.equal(plansRes.status, 200);
    const plansJson = (await plansRes.json()) as any;
    assert.equal(plansJson.billingArchitecture.configured, true);
    assert.equal(plansJson.billingArchitecture.activeEnvVar, 'FLUTTERWAVE_SECRET_KEY');
    assert.equal(plansJson.billingArchitecture.flutterwaveConnected, true);
    const growthPlan = (plansJson.plans as any[]).find((p) => p.tier === 'GROWTH');
    const expertisePlan = (plansJson.plans as any[]).find((p) => p.tier === 'EXPERTISE');
    assert.equal(growthPlan?.monthlyPriceUsd, 55);
    assert.equal(expertisePlan?.monthlyPriceUsd, 210);

    // 2. Single key grants access to /api/control/* subscription & billing APIs
    const ctrlHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer FLWSECK_TEST-single-master-key',
    };
    const ctrlStatusRes = await originalFetch(`${baseUrl}/api/control/status`, { headers: ctrlHeaders });
    assert.equal(ctrlStatusRes.status, 200);
    const ctrlStatusJson = (await ctrlStatusRes.json()) as any;
    assert.equal(ctrlStatusJson.activeEnvVar, 'FLUTTERWAVE_SECRET_KEY');
    assert.equal(ctrlStatusJson.flutterwave.connected, true);

    // 3. Signup user, checkout automatically uses discovered Flutterwave plan ID 8101 without FLW_PLAN_* env vars
    const signupRes = await originalFetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.88' },
      body: JSON.stringify({
        name: 'Single Key User',
        email: 'singlekey@eminex.test',
        password: 'SingleKeyPassword123!',
      }),
    });
    assert.equal(signupRes.status, 201);
    const signupJson = (await signupRes.json()) as any;

    const checkoutRes = await originalFetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signupJson.token}`,
        'x-forwarded-for': '198.51.100.88',
      },
      body: JSON.stringify({ tier: 'GROWTH', billingCycle: 'monthly', currency: 'USD' }),
    });
    assert.equal(checkoutRes.status, 200);
    const checkoutJson = (await checkoutRes.json()) as any;
    assert.equal(capturedCheckoutPayload?.payment_plan, '8101');

    // 4. Webhook verifies cleanly with the single key when FLUTTERWAVE_WEBHOOK_HASH is unset, while rejecting bad signatures
    const badWebhook = await originalFetch(`${baseUrl}/api/billing/webhook/flutterwave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'verif-hash': 'wrong-key' },
      body: JSON.stringify({ event: 'charge.completed', data: { id: 998877, tx_ref: checkoutJson.txRef, status: 'successful' } }),
    });
    assert.equal(badWebhook.status, 401);

    const goodWebhook = await originalFetch(`${baseUrl}/api/billing/webhook/flutterwave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'verif-hash': 'FLWSECK_TEST-single-master-key',
      },
      body: JSON.stringify({
        event: 'charge.completed',
        data: { id: 998877, tx_ref: checkoutJson.txRef, status: 'successful' },
      }),
    });
    assert.equal(goodWebhook.status, 200);

    const meRes = await originalFetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Authorization: `Bearer ${signupJson.token}`,
        'x-forwarded-for': '198.51.100.88',
      },
    });
    assert.equal(meRes.status, 200);
    assert.equal(((await meRes.json()) as any).user.subscriptionTier, 'GROWTH');
  } finally {
    globalThis.fetch = originalFetch;
    clearLivePlanCache();
    if (prevBillingKey === undefined) delete process.env.EMINEX_BILLING_API_KEY;
    else process.env.EMINEX_BILLING_API_KEY = prevBillingKey;
    if (prevFlwSecret === undefined) delete process.env.FLUTTERWAVE_SECRET_KEY;
    else process.env.FLUTTERWAVE_SECRET_KEY = prevFlwSecret;
    if (prevFlwApiAlias === undefined) delete process.env.FLUTTERWAVE_API_KEY;
    else process.env.FLUTTERWAVE_API_KEY = prevFlwApiAlias;
    if (prevWebhookHash === undefined) delete process.env.FLUTTERWAVE_WEBHOOK_HASH;
    else process.env.FLUTTERWAVE_WEBHOOK_HASH = prevWebhookHash;
    server.close();
  }
});

test('No Startup Mic Frame Permission, In-Chat Mic Gate, Single Login Create Account, Remembered User Details & Password, and Repeated 10-Min Inactivity Logouts', async () => {
  const { setSessionLastActivityForTest } = await import('../src/server/security.ts');

  // 1. Verify metadata.json does NOT trigger AI Studio startup Microphone access request on login screen
  const metadataJson = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'metadata.json'), 'utf8')
  ) as { requestFramePermissions?: string[] };
  assert.deepEqual(metadataJson.requestFramePermissions || [], []);

  // 2. Verify CounselorView shows Accept/Reject microphone permission gate in the chat interface
  const counselorSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/workspace/CounselorView.tsx'),
    'utf8'
  );
  assert.ok(counselorSrc.includes('data-testid="counselor-mic-permission-prompt"'));
  assert.ok(counselorSrc.includes('data-testid="counselor-mic-accept"'));
  assert.ok(counselorSrc.includes('data-testid="counselor-mic-reject"'));

  // 3. Verify AuthView has only ONE Create Account trigger on login & remembers user details and password
  const authSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AuthView.tsx'), 'utf8');
  const createAccountMatches = authSrc.match(/>\s*Create Account\s*</g) || [];
  // Only the signup submit/title + single footer button should exist (none in top header on login)
  assert.ok(createAccountMatches.length <= 3);
  assert.equal(authSrc.includes('Kept signed in for 90 days'), false);
  assert.ok(authSrc.includes('autoComplete="on"'));
  assert.ok(authSrc.includes("'current-password'"));
  assert.ok(authSrc.includes('requestSavedBrowserCredential'));
  assert.ok(authSrc.includes('saveCredentialsToBrowser'));
  assert.ok(authSrc.includes('loadSavedAccounts'));
  assert.ok(authSrc.includes('Remembered User Details'));

  // 3. Verify repeated 10-minute inactivity logouts require logging in again multiple consecutive times
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);

  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.99' },
      body: JSON.stringify({
        name: 'Idle Repeat User',
        email: 'repeat-idle@eminex.test',
        password: 'RepeatIdlePassword123!',
      }),
    });
    assert.equal(signupRes.status, 201);
    const token1 = ((await signupRes.json()) as any).token as string;

    // First 10-minute idle period expires session 1
    setSessionLastActivityForTest(token1, Date.now() - (10 * 60 * 1000 + 2_000));
    const expired1 = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token1}` },
    });
    assert.equal(expired1.status, 401);
    assert.equal(((await expired1.json()) as any).code, 'inactivity_timeout');

    // User logs in a 2nd time
    const login2 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.99' },
      body: JSON.stringify({
        email: 'repeat-idle@eminex.test',
        password: 'RepeatIdlePassword123!',
      }),
    });
    assert.equal(login2.status, 200);
    const token2 = ((await login2.json()) as any).token as string;
    assert.notEqual(token2, token1);

    // Second 10-minute idle period expires session 2 as well
    setSessionLastActivityForTest(token2, Date.now() - (10 * 60 * 1000 + 2_000));
    const expired2 = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token2}` },
    });
    assert.equal(expired2.status, 401);
    assert.equal(((await expired2.json()) as any).code, 'inactivity_timeout');

    // User logs in a 3rd time cleanly
    const login3 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.99' },
      body: JSON.stringify({
        email: 'repeat-idle@eminex.test',
        password: 'RepeatIdlePassword123!',
      }),
    });
    assert.equal(login3.status, 200);
  } finally {
    server.close();
  }
});

test('Admin-Only Netlify Drop & Full Project ZIP Export Endpoint Excludes Secrets and Runtime DBs', async () => {
  const JSZip = (await import('jszip')).default;
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);

  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 1. Unauthenticated request is rejected
    const unauthRes = await fetch(`${baseUrl}/api/admin/deploy/zip?type=project`);
    assert.equal(unauthRes.status, 401);

    // 2. Regular user is rejected
    const userSignup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.111' },
      body: JSON.stringify({
        name: 'Zip Regular User',
        email: 'zip-regular@eminex.test',
        password: 'ZipRegularPassword123!',
      }),
    });
    assert.equal(userSignup.status, 201);
    const regularToken = ((await userSignup.json()) as any).token as string;
    const nonAdminRes = await fetch(`${baseUrl}/api/admin/deploy/zip?type=project`, {
      headers: { Authorization: `Bearer ${regularToken}` },
    });
    assert.equal(nonAdminRes.status, 403);

    // 3. Admin downloads valid clean project ZIP containing netlify.toml & package.json, no .env or DB
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.112' },
      body: JSON.stringify({
        email: 'admin@eminex.ai',
        password: 'AdminPassword123!',
      }),
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = ((await adminLogin.json()) as any).token as string;

    const projZipRes = await fetch(`${baseUrl}/api/admin/deploy/zip?type=project`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(projZipRes.status, 200);
    assert.equal(projZipRes.headers.get('content-type'), 'application/zip');
    const projZip = await JSZip.loadAsync(Buffer.from(await projZipRes.arrayBuffer()));
    const projFiles = Object.keys(projZip.files);
    assert.ok(projFiles.includes('netlify.toml'));
    assert.ok(projFiles.includes('package.json'));
    assert.ok(projFiles.includes('server.ts'));
    assert.equal(projFiles.some((f) => f === '.env' || f.endsWith('eminex-db.json')), false);

    // 4. Admin downloads Netlify Drop ZIP containing index.html and _redirects
    const dropZipRes = await fetch(`${baseUrl}/api/admin/deploy/zip?type=netlify-drop`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(dropZipRes.status, 200);
    const dropZip = await JSZip.loadAsync(Buffer.from(await dropZipRes.arrayBuffer()));
    const dropFiles = Object.keys(dropZip.files);
    assert.ok(dropFiles.includes('index.html'));
    assert.ok(dropFiles.includes('_redirects'));
  } finally {
    server.close();
  }
});





