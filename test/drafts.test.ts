import { beforeEach, expect, test } from "bun:test";
// @ts-ignore -- plain JS module of the web client
import { returnDraft, saveDraft, takeDraft } from "../public/js/drafts.js";

const EMPTY = { text: "", replyTo: null, editing: null };
beforeEach(() => { takeDraft("dm"); takeDraft("geral"); });

test("a draft comes back only in its own conversation, once", () => {
  saveDraft("dm", { text: "private", replyTo: 7 });
  expect(takeDraft("geral")).toEqual(EMPTY);
  expect(takeDraft("dm")).toEqual({ text: "private", replyTo: 7, editing: null });
  expect(takeDraft("dm")).toEqual(EMPTY);
});

test("leaving with an empty composer clears the old draft", () => {
  saveDraft("dm", { text: "old" });
  saveDraft("dm", { text: "" });
  expect(takeDraft("dm")).toEqual(EMPTY);
});

test("a failed text returns to its conversation, before anything newer left there", () => {
  expect(returnDraft("dm", { text: "failed", replyTo: 3, editing: null })).toBe(true);
  expect(returnDraft("dm", { text: "failed 2", replyTo: null, editing: null })).toBe(true);
  expect(takeDraft("dm")).toEqual({ text: "failed 2\n\nfailed", replyTo: 3, editing: null });
  expect(takeDraft("geral")).toEqual(EMPTY);
});

test("a failed edit stays an edit and never mixes with a new message", () => {
  returnDraft("dm", { text: "edited", replyTo: null, editing: 5 });
  expect(takeDraft("dm")).toEqual({ text: "edited", replyTo: null, editing: 5 });

  saveDraft("dm", { text: "new message" });
  expect(returnDraft("dm", { text: "edited", replyTo: null, editing: 5 })).toBe(false);
  expect(takeDraft("dm")).toEqual({ text: "new message", replyTo: null, editing: null });

  saveDraft("dm", { text: "editing", editing: 5 });
  returnDraft("dm", { text: "failed", replyTo: null, editing: null });
  expect(takeDraft("dm")).toEqual({ text: "failed", replyTo: null, editing: null });
});
