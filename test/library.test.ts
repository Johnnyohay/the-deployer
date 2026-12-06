import { test } from "node:test";
import assert from "node:assert/strict";
import { tidyLesson } from "../src/learn.ts";
import { coverTitle, formAnswer, toPassages, withoutDocuments } from "../src/library.ts";

test("lessons: definition labels dropped, one block split into paragraphs", () => {
  const t = "TEU stands for Twenty-foot Equivalent Unit [Definitions on the site]. Port congestion delays ships [RMT 2024, p. 139]. Freight swings fast. ".repeat(6) + "The end [WTO, p. 4].";
  const out = tidyLesson(t);
  assert.ok(!out.includes("Definitions on the site"));
  assert.ok(out.includes("[RMT 2024, p. 139]"));
  assert.equal(out.split("\n\n").length, 7);
  assert.ok(out.split("\n\n").every((p) => (p.match(/\[/g) ?? []).length === (p.match(/\]/g) ?? []).length));
});

test("issue forms: documents go to the library, the rest to the AI", () => {
  const body = "### What should change?\n\nAlso follow nearshoring.\n\n### Documents to add (optional)\n\n[report.pdf](https://github.com/user-attachments/files/1/report.pdf)\nhttps://example.org/paper.pdf\n";
  const rest = withoutDocuments(body);
  assert.ok(rest.includes("nearshoring") && !rest.includes("example.org") && !rest.includes("user-attachments"));
  assert.equal(formAnswer("### What do you want to learn, or be able to do? (optional)\n\nHow tariffs work\n\n### Documents\n\nx", /What do you want to learn/), "How tariffs work");
  assert.equal(formAnswer("### What do you want to learn?\n\n_No response_\n", /What do you want to learn/), "");
});

test("passages keep their page and stay near the size limit", () => {
  const p = toPassages("doc-x", ["First page. ".repeat(200), "Second page has text that is long enough."], true);
  assert.ok(p.length >= 3 && p.every((x) => x.text.length <= 1300));
  assert.equal(p.at(-1)!.page, 2);
});

test("a PDF without a title takes one from its cover page", () => {
  assert.equal(coverTitle("Global Trade Outlook\nand Statistics\nApril 2024"), "Global Trade Outlook and Statistics April 2024");
  assert.equal(coverTitle("x".repeat(700)), undefined);
});
