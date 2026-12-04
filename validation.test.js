import assert from "node:assert/strict";
import test from "node:test";
import { normalizeBook, parseObjectId } from "./validation.js";

const validBook = {
    title: "The Left Hand of Darkness",
    author: "Ursula K. Le Guin",
    category: "Fiction",
    description: "A book description.",
    totalCopies: 2,
};

test("normalizes valid book fields and ignores client-supplied ownership", () => {
    const book = normalizeBook({
        ...validBook,
        title: "  The Left Hand of Darkness  ",
        userEmail: "someone-else@example.com",
        userName: "Someone Else",
    });

    assert.equal(book.title, validBook.title);
    assert.equal(book.image, "");
    assert.equal("userEmail" in book, false);
    assert.equal("userName" in book, false);
});

test("rejects invalid categories, negative copy counts, and non-HTTP cover URLs", () => {
    assert.throws(() => normalizeBook({ ...validBook, category: "Unknown" }), /valid book category/);
    assert.throws(() => normalizeBook({ ...validBook, totalCopies: -1 }), /non-negative integer/);
    assert.throws(() => normalizeBook({ ...validBook, image: "javascript:alert(1)" }), /HTTP or HTTPS URL/);
});

test("validates partial updates and MongoDB identifiers", () => {
    assert.deepEqual(normalizeBook({ title: "Updated" }, { partial: true }), { title: "Updated" });
    assert.throws(() => parseObjectId("not-an-id", "book"), /Invalid book ID/);
});
