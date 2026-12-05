'use strict';

const test = require('node:test');
const fs = require('node:fs');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} = require('@firebase/rules-unit-testing');

let testEnv;

test.before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-no-project',
    firestore: {
      rules: fs.readFileSync('firestore.rules', 'utf8'),
      host: '127.0.0.1',
      port: 8085
    }
  });
});

test.after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

test.beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc('services/srv_laptop').set({ title: 'Laptop Repair', active: true });
    await db.doc('businessSettings/public').set({ businessName: 'Fixfly Innovations' });
    await db.doc('adminSecrets/integrations').set({ resendApiKey: 're_super_secret' });
    await db.doc('adminUsers/admin_1').set({ active: true, email: 'owner@fixfly.in' });
    await db.doc('bookings/bk_1').set({
      bookingCode: 'FF-2026-0001',
      customerUid: 'user_alice',
      status: 'New'
    });
    await db.doc('bookings/bk_1/privateAdmin/notes').set({ internalNotes: 'Admin only margin' });
  });
});

test('1. Unauthenticated users can read public services & businessSettings/public, but cannot read private collections or write', async () => {
  const anonDb = testEnv.unauthenticatedContext().firestore();
  await assertSucceeds(anonDb.doc('services/srv_laptop').get());
  await assertSucceeds(anonDb.doc('businessSettings/public').get());
  await assertFails(anonDb.doc('bookings/bk_1').get());
  await assertFails(anonDb.doc('adminSecrets/integrations').get());
  await assertFails(anonDb.doc('users/user_alice/bookings/b1').get());
  await assertFails(anonDb.doc('services/srv_laptop').set({ title: 'Hacked' }));
});

test('2. adminSecrets is strictly denied even for authenticated admins (server-only)', async () => {
  const adminDb = testEnv.authenticatedContext('admin_1', { admin: true, role: 'super_admin' }).firestore();
  await assertFails(adminDb.doc('adminSecrets/integrations').get());
  await assertFails(adminDb.doc('adminSecrets/integrations').set({ resendApiKey: 'stolen' }));
  // Admins CAN read bookings and privateAdmin notes
  await assertSucceeds(adminDb.doc('bookings/bk_1').get());
  await assertSucceeds(adminDb.doc('bookings/bk_1/privateAdmin/notes').get());
});

test('3. Customer owner can read own booking, cannot read privateAdmin or another user booking', async () => {
  const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
  const bobDb = testEnv.authenticatedContext('user_bob').firestore();

  await assertSucceeds(aliceDb.doc('bookings/bk_1').get());
  await assertFails(aliceDb.doc('bookings/bk_1/privateAdmin/notes').get());
  await assertFails(aliceDb.doc('bookings/bk_1').set({ status: 'Completed' }));
  await assertFails(bobDb.doc('bookings/bk_1').get());
});

test('4. Owner-scoped users/{userId}/bookings enforces strict auth, ownership, and schema validation', async () => {
  const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
  const bobDb = testEnv.authenticatedContext('user_bob').firestore();

  await assertSucceeds(
    aliceDb.doc('users/user_alice/bookings/b1').set({
      bookingCode: 'FF-2026-0001',
      status: 'New'
    })
  );
  await assertSucceeds(aliceDb.doc('users/user_alice/bookings/b1').get());

  // Cross-user read & write denied
  await assertFails(bobDb.doc('users/user_alice/bookings/b1').get());
  await assertFails(
    bobDb.doc('users/user_alice/bookings/b2').set({
      bookingCode: 'FF-2026-9999',
      status: 'Hacked'
    })
  );

  // Invalid schema (missing status or oversized bookingCode) denied
  await assertFails(
    aliceDb.doc('users/user_alice/bookings/b_invalid').set({
      bookingCode: ''
    })
  );

  // Owner can delete own subcollection booking
  await assertSucceeds(aliceDb.doc('users/user_alice/bookings/b1').delete());
});
