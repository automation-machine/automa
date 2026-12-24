// Keeps the generated documents in agreement with the flows they describe.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { documents } from '../src/flows/document.ts';

for (const [path, text] of Object.entries(documents())) {
  test(`${path} is what the code generates; run "npm run docs" after changing a flow`, () => {
    assert.equal(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), text);
  });
}
