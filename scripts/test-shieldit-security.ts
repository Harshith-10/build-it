import assert from "node:assert/strict";
import {
  clearShieldItChallengeStore,
  computeShieldItHmac,
  createInMemoryShieldItChallengeStore,
  generateShieldItChallenge,
  OFFICIAL_EXTENSION_ID,
  setShieldItChallengeStore,
  verifyShieldItSignature,
} from "../src/lib/shieldit/shieldit-verifier";

const TEST_SECRET = "shieldit_isolated_test_suite_key_2026";
setShieldItChallengeStore(createInMemoryShieldItChallengeStore());

async function testGenuineVerification() {
  await clearShieldItChallengeStore();
  const userId = "usr_alice";
  const examId = "exam_midterm_2026";

  const challenge = await generateShieldItChallenge(userId, examId);
  const signature = computeShieldItHmac(
    userId,
    examId,
    challenge.nonce,
    challenge.timestamp,
    TEST_SECRET,
  );

  const res = await verifyShieldItSignature(
    userId,
    examId,
    {
      extensionId: OFFICIAL_EXTENSION_ID,
      version: "1.0.1",
      nonce: challenge.nonce,
      timestamp: challenge.timestamp,
      signature,
    },
    { secret: TEST_SECRET },
  );

  assert.equal(
    res.valid,
    true,
    "Valid challenge and signature must pass verification",
  );
  console.log("✔ Genuine verification passed");
}

async function testRejectFakeNonce() {
  await clearShieldItChallengeStore();
  const userId = "usr_alice";
  const examId = "exam_midterm_2026";
  const fakeNonce = "attacker_fake_nonce_123456";
  const timestamp = Date.now();
  const signature = computeShieldItHmac(
    userId,
    examId,
    fakeNonce,
    timestamp,
    TEST_SECRET,
  );

  const res = await verifyShieldItSignature(
    userId,
    examId,
    {
      extensionId: OFFICIAL_EXTENSION_ID,
      version: "1.0.1",
      nonce: fakeNonce,
      timestamp,
      signature,
    },
    { secret: TEST_SECRET },
  );

  assert.equal(res.valid, false, "Fake nonce not issued by server must fail");
  assert.match(res.reason || "", /not recognized|expired|already consumed/i);
  console.log("✔ Forged nonce rejected");
}

async function testRejectReplayAttack() {
  await clearShieldItChallengeStore();
  const userId = "usr_alice";
  const examId = "exam_midterm_2026";

  const challenge = await generateShieldItChallenge(userId, examId);
  const signature = computeShieldItHmac(
    userId,
    examId,
    challenge.nonce,
    challenge.timestamp,
    TEST_SECRET,
  );

  const payload = {
    extensionId: OFFICIAL_EXTENSION_ID,
    version: "1.0.1",
    nonce: challenge.nonce,
    timestamp: challenge.timestamp,
    signature,
  };

  const first = await verifyShieldItSignature(userId, examId, payload, {
    secret: TEST_SECRET,
  });
  assert.equal(first.valid, true, "First verification should pass");

  // Replay attempt with same nonce
  const replay = await verifyShieldItSignature(userId, examId, payload, {
    secret: TEST_SECRET,
  });
  assert.equal(replay.valid, false, "Replayed nonce must be rejected");
  assert.match(replay.reason || "", /already consumed/i);
  console.log("✔ Single-use anti-replay verified");
}

async function testRejectCrossUserReuse() {
  await clearShieldItChallengeStore();
  const examId = "exam_midterm_2026";
  const aliceChallenge = await generateShieldItChallenge("usr_alice", examId);
  const bobSignature = computeShieldItHmac(
    "usr_bob",
    examId,
    aliceChallenge.nonce,
    aliceChallenge.timestamp,
    TEST_SECRET,
  );

  const res = await verifyShieldItSignature(
    "usr_bob",
    examId,
    {
      extensionId: OFFICIAL_EXTENSION_ID,
      version: "1.0.1",
      nonce: aliceChallenge.nonce,
      timestamp: aliceChallenge.timestamp,
      signature: bobSignature,
    },
    { secret: TEST_SECRET },
  );

  assert.equal(res.valid, false, "Cross-user nonce reuse must fail");
  assert.match(res.reason || "", /different student account/i);
  console.log("✔ Cross-user reuse rejected");
}

async function testRejectCrossExamReuse() {
  await clearShieldItChallengeStore();
  const userId = "usr_alice";
  const exam1Challenge = await generateShieldItChallenge(userId, "exam_1");
  const signature = computeShieldItHmac(
    userId,
    "exam_2",
    exam1Challenge.nonce,
    exam1Challenge.timestamp,
    TEST_SECRET,
  );

  const res = await verifyShieldItSignature(
    userId,
    "exam_2",
    {
      extensionId: OFFICIAL_EXTENSION_ID,
      version: "1.0.1",
      nonce: exam1Challenge.nonce,
      timestamp: exam1Challenge.timestamp,
      signature,
    },
    { secret: TEST_SECRET },
  );

  assert.equal(res.valid, false, "Cross-exam nonce reuse must fail");
  assert.match(res.reason || "", /different examination session/i);
  console.log("✔ Cross-exam reuse rejected");
}

async function testRejectTamperedSignature() {
  await clearShieldItChallengeStore();
  const userId = "usr_alice";
  const examId = "exam_midterm_2026";
  const challenge = await generateShieldItChallenge(userId, examId);
  const badSignature =
    "deadbeef1234567890abcdef1234567890abcdef1234567890abcdef12345678";

  const res = await verifyShieldItSignature(
    userId,
    examId,
    {
      extensionId: OFFICIAL_EXTENSION_ID,
      version: "1.0.1",
      nonce: challenge.nonce,
      timestamp: challenge.timestamp,
      signature: badSignature,
    },
    { secret: TEST_SECRET },
  );

  assert.equal(res.valid, false, "Tampered signature must be rejected");
  assert.match(res.reason || "", /Invalid cryptographic signature/i);
  console.log("✔ Tampered signature rejected");
}

async function testRejectExpiredChallenge() {
  await clearShieldItChallengeStore();
  const userId = "usr_alice";
  const examId = "exam_midterm_2026";
  const challenge = await generateShieldItChallenge(userId, examId);
  const expiredTimestamp = Date.now() - 300_000;
  const signature = computeShieldItHmac(
    userId,
    examId,
    challenge.nonce,
    expiredTimestamp,
    TEST_SECRET,
  );

  const res = await verifyShieldItSignature(
    userId,
    examId,
    {
      extensionId: OFFICIAL_EXTENSION_ID,
      version: "1.0.1",
      nonce: challenge.nonce,
      timestamp: expiredTimestamp,
      signature,
    },
    { secret: TEST_SECRET },
  );

  assert.equal(res.valid, false, "Expired timestamp must fail");
  assert.match(res.reason || "", /expired/i);
  console.log("✔ Expired challenge rejected");
}

async function testRejectExpiredStoredChallenge() {
  await clearShieldItChallengeStore();
  const userId = "usr_alice";
  const examId = "exam_midterm_2026";
  const challenge = await generateShieldItChallenge(userId, examId, -1000);
  const signature = computeShieldItHmac(
    userId,
    examId,
    challenge.nonce,
    challenge.timestamp,
    TEST_SECRET,
  );

  const res = await verifyShieldItSignature(
    userId,
    examId,
    {
      extensionId: OFFICIAL_EXTENSION_ID,
      version: "1.0.1",
      nonce: challenge.nonce,
      timestamp: challenge.timestamp,
      signature,
    },
    { secret: TEST_SECRET },
  );

  assert.equal(res.valid, false, "Expired stored challenge must fail");
  assert.match(res.reason || "", /expired/i);
  console.log("✔ Expired stored challenge rejected");
}

async function testCrossWorkerSharedStore() {
  const sharedBacking = new Map<string, string>();
  const workerAStore = {
    async save(challenge: {
      userId: string;
      examId?: string;
      nonce: string;
      timestamp: number;
      expiresAt: number;
    }) {
      sharedBacking.set(challenge.nonce, JSON.stringify(challenge));
    },
    async consume(nonce: string) {
      const raw = sharedBacking.get(nonce);
      if (!raw) return null;
      sharedBacking.delete(nonce);
      return JSON.parse(raw);
    },
  };
  const workerBStore = {
    async save(challenge: {
      userId: string;
      examId?: string;
      nonce: string;
      timestamp: number;
      expiresAt: number;
    }) {
      sharedBacking.set(challenge.nonce, JSON.stringify(challenge));
    },
    async consume(nonce: string) {
      const raw = sharedBacking.get(nonce);
      if (!raw) return null;
      sharedBacking.delete(nonce);
      return JSON.parse(raw);
    },
  };

  const userId = "usr_alice";
  const examId = "exam_cluster_2026";
  const challenge = await generateShieldItChallenge(
    userId,
    examId,
    120_000,
    workerAStore,
  );
  const signature = computeShieldItHmac(
    userId,
    examId,
    challenge.nonce,
    challenge.timestamp,
    TEST_SECRET,
  );

  const res = await verifyShieldItSignature(
    userId,
    examId,
    {
      extensionId: OFFICIAL_EXTENSION_ID,
      version: "1.0.4",
      nonce: challenge.nonce,
      timestamp: challenge.timestamp,
      signature,
    },
    { secret: TEST_SECRET, store: workerBStore },
  );

  assert.equal(
    res.valid,
    true,
    "Worker B must verify nonce generated by Worker A via shared store",
  );
  console.log("✔ Cross-worker shared challenge store verified");
}

async function testRejectUnofficialExtensionInProduction() {
  const env = process.env as Record<string, string | undefined>;
  const originalEnv = env.NODE_ENV;
  env.NODE_ENV = "production";

  try {
    await clearShieldItChallengeStore();
    const userId = "usr_alice";
    const examId = "exam_midterm_2026";
    const challenge = await generateShieldItChallenge(userId, examId);
    const signature = computeShieldItHmac(
      userId,
      examId,
      challenge.nonce,
      challenge.timestamp,
      TEST_SECRET,
    );

    const res = await verifyShieldItSignature(
      userId,
      examId,
      {
        extensionId: "fake_untrusted_extension_id_9999",
        version: "1.0.1",
        nonce: challenge.nonce,
        timestamp: challenge.timestamp,
        signature,
      },
      { secret: TEST_SECRET },
    );

    assert.equal(
      res.valid,
      false,
      "Unofficial extension in production must fail",
    );
    assert.match(res.reason || "", /Unofficial extension detected/i);
    console.log("✔ Unofficial extension ID in production rejected");
  } finally {
    env.NODE_ENV = originalEnv;
  }
}

async function runAll() {
  console.log("Running ShieldIt Security Integration Tests...\n");
  await testGenuineVerification();
  await testRejectFakeNonce();
  await testRejectReplayAttack();
  await testRejectCrossUserReuse();
  await testRejectCrossExamReuse();
  await testRejectTamperedSignature();
  await testRejectExpiredChallenge();
  await testRejectExpiredStoredChallenge();
  await testCrossWorkerSharedStore();
  await testRejectUnofficialExtensionInProduction();
  console.log("\nAll 10 ShieldIt Security Tests Passed Successfully!");
}

runAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
