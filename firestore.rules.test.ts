import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesText = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
const blueprint = JSON.parse(fs.readFileSync(path.resolve('firebase-blueprint.json'), 'utf8'));

test('firestore.rules enforces global default deny and rules_version 2', () => {
  assert.match(rulesText, /rules_version\s*=\s*'2'/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
});

test('firestore.rules verifies email_verified and avoids unverified email spoofing', () => {
  assert.match(rulesText, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesText, /function isAdmin\(\) \{\s*return isVerifiedUser\(\)/);
});

test('firestore.rules secures every blueprint collection with validation helpers and path ID hardening', () => {
  for (const colPath of Object.keys(blueprint.firestore)) {
    const cleanSegment = colPath.split('/').filter(Boolean)[0];
    assert.ok(rulesText.includes(`match /${cleanSegment}/`), `Missing match block for ${cleanSegment}`);
  }
  assert.match(rulesText, /function isValidId\(id\)/);
  assert.match(rulesText, /affectedKeys\(\)\.hasOnly\(/);
  assert.match(rulesText, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesText, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rulesText, /existing\(\)\.status != 'archived'/);
});

test('firestore.rules isolates PII and forbids blanket list reads', () => {
  assert.match(rulesText, /match \/private\/\{docId\}/);
  assert.equal(/allow list:\s*if\s*isSignedIn\(\)\s*;/.test(rulesText), false);
  assert.match(rulesText, /resource\.data\.recipientUid == request\.auth\.uid/);
});
