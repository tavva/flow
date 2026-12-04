// ABOUTME: Tests for marking action lines done, with and without the Tasks plugin.
// ABOUTME: Covers Tasks' empty, multi-line and unprocessed results and the fallback paths.

import { App } from "obsidian";
import { completeActionLine } from "../src/action-completion";
import { formatLocalDate } from "../src/local-date";

const today = () => formatLocalDate(new Date());

function appWithTasks(toggle?: (line: string, path: string) => string): App {
  const apiV1 = toggle ? { executeToggleTaskDoneCommand: jest.fn(toggle) } : {};
  return {
    plugins: { plugins: { "obsidian-tasks-plugin": { apiV1 } } },
  } as unknown as App;
}

describe("completeActionLine", () => {
  describe("without the Tasks plugin", () => {
    const app = { plugins: { plugins: {} } } as unknown as App;

    it("ticks an open action and adds today's completion date", () => {
      expect(completeActionLine(app, "- [ ] Call the plumber", "Next.md")).toEqual([
        `- [x] Call the plumber ✅ ${today()}`,
      ]);
    });

    it("ticks a waiting-for action and adds today's completion date", () => {
      expect(completeActionLine(app, "  - [w] Hear back from the bank", "Next.md")).toEqual([
        `  - [x] Hear back from the bank ✅ ${today()}`,
      ]);
    });

    it("uses the local date, not the UTC date, just after midnight", () => {
      // Tests run in Europe/London (jest.config.cjs): 00:30 BST on 2 June is 1 June in UTC
      jest.useFakeTimers().setSystemTime(new Date("2026-06-01T23:30:00Z"));
      try {
        expect(completeActionLine(app, "- [ ] Call the plumber", "Next.md")).toEqual([
          "- [x] Call the plumber ✅ 2026-06-02",
        ]);
      } finally {
        jest.useRealTimers();
      }
    });

    it("works when the app exposes no plugin registry", () => {
      expect(completeActionLine({} as App, "- [ ] Call the plumber", "Next.md")).toEqual([
        `- [x] Call the plumber ✅ ${today()}`,
      ]);
    });

    it("falls back when an old Tasks version has no toggle command", () => {
      expect(completeActionLine(appWithTasks(), "- [ ] Call the plumber", "Next.md")).toEqual([
        `- [x] Call the plumber ✅ ${today()}`,
      ]);
    });
  });

  describe("with the Tasks plugin", () => {
    it("asks Tasks to complete the line as an open task, with the file path", () => {
      const toggle = jest.fn((line: string) => line.replace("[ ]", "[x]") + " ✅ 2026-12-04");
      const app = appWithTasks(toggle);

      const result = completeActionLine(app, "- [w] Hear back from the bank 🏁 keep", "A/B.md");

      expect(toggle).toHaveBeenCalledWith("- [ ] Hear back from the bank 🏁 keep", "A/B.md");
      expect(result).toEqual(["- [x] Hear back from the bank 🏁 keep ✅ 2026-12-04"]);
    });

    it("returns no lines when Tasks deletes the completed task", () => {
      const app = appWithTasks(() => "");

      expect(completeActionLine(app, "- [ ] Take out the bins 🏁 delete", "Next.md")).toEqual([]);
    });

    it("returns every line when Tasks adds the next occurrence of a recurring task", () => {
      const app = appWithTasks(
        () =>
          "- [ ] Pay rent 🔁 every month 📅 2027-01-01\n" +
          "- [x] Pay rent 🔁 every month 📅 2026-12-01 ✅ 2026-12-04"
      );

      expect(
        completeActionLine(app, "- [ ] Pay rent 🔁 every month 📅 2026-12-01", "Next.md")
      ).toEqual([
        "- [ ] Pay rent 🔁 every month 📅 2027-01-01",
        "- [x] Pay rent 🔁 every month 📅 2026-12-01 ✅ 2026-12-04",
      ]);
    });

    it("keeps Flow's completion date when Tasks only ticks the checkbox", () => {
      // Tasks does this for lines outside its global filter
      const app = appWithTasks((line) => line.replace("[ ]", "[x]"));

      expect(completeActionLine(app, "- [w] Hear back from the bank", "Next.md")).toEqual([
        `- [x] Hear back from the bank ✅ ${today()}`,
      ]);
    });

    it("completes the action itself when Tasks moves it to a status that isn't done", () => {
      // A user's Tasks statuses can make an open task go to in progress instead of done
      const app = appWithTasks((line) => line.replace("[ ]", "[/]"));

      expect(completeActionLine(app, "- [ ] Draft the report", "Next.md")).toEqual([
        `- [x] Draft the report ✅ ${today()}`,
      ]);
    });

    it("completes the action itself when Tasks moves it to a status that isn't done and reorders it", () => {
      // Tasks moves tags that follow its fields to the end of the description
      const app = appWithTasks(() => "- [/] Draft the report #sphere/work 📅 2026-12-10");

      expect(
        completeActionLine(app, "- [ ] Draft the report 📅 2026-12-10 #sphere/work", "Next.md")
      ).toEqual([`- [x] Draft the report 📅 2026-12-10 #sphere/work ✅ ${today()}`]);
    });

    it("keeps the next occurrence of a dateless recurring task that Tasks deletes on completion", () => {
      // With no dates, the next occurrence is the same as the open line
      const app = appWithTasks((line) => line);

      expect(
        completeActionLine(app, "- [ ] Water plants 🔁 every week 🏁 delete", "Next.md")
      ).toEqual(["- [ ] Water plants 🔁 every week 🏁 delete"]);
    });

    it("writes the next occurrence alone when Tasks deletes a completed recurring task", () => {
      const app = appWithTasks(() => "- [ ] Pay rent 🔁 every month 📅 2027-01-01");

      expect(
        completeActionLine(app, "- [ ] Pay rent 🔁 every month 📅 2026-12-01 🏁 delete", "N.md")
      ).toEqual(["- [ ] Pay rent 🔁 every month 📅 2027-01-01"]);
    });

    it("falls back to Flow's own completion when Tasks throws", () => {
      const error = new Error("Tasks failed");
      const app = appWithTasks(() => {
        throw error;
      });
      const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});

      expect(completeActionLine(app, "- [ ] Call the plumber", "Next.md")).toEqual([
        `- [x] Call the plumber ✅ ${today()}`,
      ]);
      expect(consoleError).toHaveBeenCalledWith(
        "Tasks plugin could not complete the action; completing it without Tasks",
        error
      );
      consoleError.mockRestore();
    });
  });
});
