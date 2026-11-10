'use strict';

const argon2 = require('argon2');

// Argon2id (OWASP recommended). Raise memoryCost on stronger servers.
const OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456, // ~19 MiB
  timeCost: 2,
  parallelism: 1,
};

const hash = (plain) => argon2.hash(plain, OPTIONS);

const verify = async (hashed, plain) => {
  try {
    return await argon2.verify(hashed, plain);
  } catch {
    return false;
  }
};

// Burns equal CPU time when the username doesn't exist (prevents user enumeration via timing).
let dummyHashPromise;
const verifyDummy = async (plain) => {
  if (!dummyHashPromise) dummyHashPromise = hash('dummy-password-for-timing');
  await verify(await dummyHashPromise, plain);
};

module.exports = { hash, verify, verifyDummy };
