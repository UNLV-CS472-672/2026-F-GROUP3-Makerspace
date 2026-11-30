import { validateEmail, validatePassword } from "./utils";

test("validateEmail returns false for non-emails", () => {
  expect(validateEmail(undefined)).toBe(false);
  expect(validateEmail(null)).toBe(false);
  expect(validateEmail("")).toBe(false);
  expect(validateEmail("not-an-email")).toBe(false);
  expect(validateEmail("n@")).toBe(false);
});

test("validateEmail returns true for emails", () => {
  expect(validateEmail("kody@example.com")).toBe(true);
});

test("validatePassword accepts a long password with a letter and a number", () => {
  expect(validatePassword("longenough1")).toBeNull();
  expect(validatePassword("correct horse battery staple 9")).toBeNull();
});

test("validatePassword rejects short passwords", () => {
  expect(validatePassword("")).toMatch(/at least 10/);
  expect(validatePassword("abc123")).toMatch(/at least 10/);
});

test("validatePassword needs a letter and a number", () => {
  expect(validatePassword("onlyletterslong")).toMatch(/letter and one number/);
  expect(validatePassword("1234567890123")).toMatch(/letter and one number/);
});

test("validatePassword rejects passwords bcrypt would cut off", () => {
  expect(validatePassword(`${"a".repeat(72)}1`)).toMatch(/too long/);
  expect(validatePassword(`${"a".repeat(71)}1`)).toBeNull();
  // Multi-byte characters count by bytes, not characters.
  expect(validatePassword(`${"é".repeat(40)}1`)).toMatch(/too long/);
});
