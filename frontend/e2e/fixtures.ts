import { expect, test as base } from "@playwright/test";

/** Fail a test when the page logs a runtime error or an unhandled exception. */
export const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: async ({ page }, provide) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(error.message));
    await provide(errors);
    expect(errors, "browser console errors").toEqual([]);
  },
});

export { expect };
