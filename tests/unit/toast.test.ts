import { test } from "node:test";
import assert from "node:assert/strict";
import { toastDuration } from "../../src/components/toast";

test("pop-up messages stay between 5 and 8 seconds: errors and messages with a button longest", () => {
  assert.equal(toastDuration("success"), 5500);
  assert.equal(toastDuration("error"), 8000);
  assert.equal(toastDuration("warning"), 7000);
  assert.equal(toastDuration("success", undefined, true), 8000, "a message with an Undo button gets the longest");
  assert.equal(toastDuration("info", 1000), 5000, "never shorter than 5 seconds");
  assert.equal(toastDuration("info", 60_000), 8000, "never longer than 8 seconds, so messages do not wait to be closed");
  assert.equal(toastDuration("success", Infinity), 8000);
});
