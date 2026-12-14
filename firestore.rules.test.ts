import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');

test('Firestore rules enforce Dirty Dozen security invariants', () => {
  const rules = fs.readFileSync(rulesPath, 'utf-8');

  // 1. Default deny catch-all
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);

  // 2. Strict path ID guard & email verification
  assert.match(rules, /function isValidId\(id\)/);
  assert.match(rules, /request\.auth\.token\.email_verified == true/);

  // 3. No blanket list on users and strict owner list on briefings
  assert.match(rules, /match \/users\/\{userId\}[\s\S]*allow list: if false;/);
  assert.match(rules, /match \/users\/\{userId\}[\s\S]*match \/briefings\/\{briefingId\}[\s\S]*allow list: if isSignedIn\(\) && isOwner\(userId\) && existing\(\)\.ownerId == request\.auth\.uid;/);

  // 4. Schema allowlist & immutable temporal integrity
  assert.match(rules, /keys\(\)\.hasAll\(/);
  assert.match(rules, /keys\(\)\.hasOnly\(/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(/);
  assert.match(rules, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rules, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);

  // 5. Bounded chapters array & parent Master Gate
  assert.match(rules, /data\.chapters\.size\(\) <= 20/);
  assert.match(rules, /exists\(\/databases\/\$\(database\)\/documents\/users\/\$\(userId\)\)/);

  // 6. Non-existent owner get checks guard against null resource
  assert.match(rules, /\(resource == null \|\| existing\(\)\.uid == request\.auth\.uid\)/);
  assert.match(rules, /\(resource == null \|\| existing\(\)\.ownerId == request\.auth\.uid\)/);
});
