// ABOUTME: Tests cycling a task line between [ ], [w] and [x], and the editor command.
// ABOUTME: Moving to done goes through the shared action completion, so Tasks can apply.

import { App, Editor, EditorPosition } from "obsidian";
import {
  cycleTaskStatus,
  cycleTaskStatusInEditor,
  getTaskStatusAtLine,
} from "../src/task-status-cycler";
import { formatLocalDate } from "../src/local-date";

const app = {} as App;
const today = () => formatLocalDate(new Date());

function appWithTasks(result: string): App {
  return {
    plugins: {
      plugins: {
        "obsidian-tasks-plugin": { apiV1: { executeToggleTaskDoneCommand: () => result } },
      },
    },
  } as unknown as App;
}

/** A minimal editor over the given text, with the cursor on cursorLine. */
function fakeEditor(text: string, cursorLine: number) {
  let lines = text.split("\n");
  const offset = (pos: EditorPosition) =>
    lines.slice(0, pos.line).reduce((sum, line) => sum + line.length + 1, 0) + pos.ch;
  const editor = {
    getCursor: () => ({ line: cursorLine, ch: 0 }),
    getLine: (line: number) => lines[line],
    lastLine: () => lines.length - 1,
    setLine: (line: number, value: string) => {
      lines.splice(line, 1, value);
      lines = lines.join("\n").split("\n");
    },
    replaceRange: (replacement: string, from: EditorPosition, to: EditorPosition) => {
      const all = lines.join("\n");
      lines = (all.slice(0, offset(from)) + replacement + all.slice(offset(to))).split("\n");
    },
  };
  return { editor: editor as unknown as Editor, text: () => lines.join("\n") };
}

describe("Task Status Cycler", () => {
  describe("getTaskStatusAtLine", () => {
    test("should detect unchecked task", () => {
      const line = "- [ ] Do something";
      expect(getTaskStatusAtLine(line)).toBe("todo");
    });

    test("should detect waiting-for task", () => {
      const line = "- [w] Wait for John";
      expect(getTaskStatusAtLine(line)).toBe("waiting");
    });

    test("should detect completed task", () => {
      const line = "- [x] Done task";
      expect(getTaskStatusAtLine(line)).toBe("done");
    });

    test("should detect completed task with capital X", () => {
      const line = "- [X] Done task";
      expect(getTaskStatusAtLine(line)).toBe("done");
    });

    test("should return null for non-task line", () => {
      const line = "Just regular text";
      expect(getTaskStatusAtLine(line)).toBeNull();
    });

    test("should handle asterisk bullets", () => {
      const line = "* [w] Wait for response";
      expect(getTaskStatusAtLine(line)).toBe("waiting");
    });
  });

  describe("cycleTaskStatus", () => {
    test("should cycle todo -> waiting", () => {
      const line = "- [ ] Do something";
      const cycled = cycleTaskStatus(app, line, "Next.md");
      expect(cycled).toEqual(["- [w] Do something"]);
    });

    test("should cycle waiting -> done, adding the completion date", () => {
      const line = "- [w] Wait for John";
      const cycled = cycleTaskStatus(app, line, "Next.md");
      expect(cycled).toEqual([`- [x] Wait for John ✅ ${today()}`]);
    });

    test("should cycle done -> todo", () => {
      const line = "- [x] Done task";
      const cycled = cycleTaskStatus(app, line, "Next.md");
      expect(cycled).toEqual(["- [ ] Done task"]);
    });

    test("should remove the completion date when cycling done -> todo", () => {
      const line = "- [x] Done task 📅 2026-12-01 #sphere/work ✅ 2026-12-04";
      const cycled = cycleTaskStatus(app, line, "Next.md");
      expect(cycled).toEqual(["- [ ] Done task 📅 2026-12-01 #sphere/work"]);
    });

    test("should leave no completion date when a task is completed and then reopened by cycling", () => {
      const done = cycleTaskStatus(app, "- [w] Hear back from the bank", "Next.md")!;
      const reopened = cycleTaskStatus(app, done[0], "Next.md");
      expect(reopened).toEqual(["- [ ] Hear back from the bank"]);
    });

    test("should handle capital X in done tasks", () => {
      const line = "- [X] Done task";
      const cycled = cycleTaskStatus(app, line, "Next.md");
      expect(cycled).toEqual(["- [ ] Done task"]);
    });

    test("should preserve indentation", () => {
      const line = "  - [ ] Indented task";
      const cycled = cycleTaskStatus(app, line, "Next.md");
      expect(cycled).toEqual(["  - [w] Indented task"]);
    });

    test("should preserve asterisk bullets", () => {
      const line = "* [w] Wait for response";
      const cycled = cycleTaskStatus(app, line, "Next.md");
      expect(cycled).toEqual([`* [x] Wait for response ✅ ${today()}`]);
    });

    test("should return null for non-task line", () => {
      const line = "Just regular text";
      const cycled = cycleTaskStatus(app, line, "Next.md");
      expect(cycled).toBeNull();
    });

    test("should complete through the Tasks plugin when it is enabled", () => {
      const tasksApp = appWithTasks(
        "- [ ] Water plants 📅 2026-12-11\n- [x] Water plants ✅ 2026-12-04"
      );
      expect(cycleTaskStatus(tasksApp, "- [w] Water plants", "Next.md")).toEqual([
        "- [ ] Water plants 📅 2026-12-11",
        "- [x] Water plants ✅ 2026-12-04",
      ]);
    });
  });

  describe("cycleTaskStatusInEditor", () => {
    test("replaces the cursor line with the cycled line", () => {
      const { editor, text } = fakeEditor("# Notes\n- [ ] Call Sam\nEnd", 1);
      cycleTaskStatusInEditor(app, editor, "Notes.md");
      expect(text()).toBe("# Notes\n- [w] Call Sam\nEnd");
    });

    test("leaves a line that isn't a task alone", () => {
      const { editor, text } = fakeEditor("# Notes\nCall Sam", 1);
      cycleTaskStatusInEditor(app, editor, "Notes.md");
      expect(text()).toBe("# Notes\nCall Sam");
    });

    test("writes every line Tasks returns for a recurring task", () => {
      const { editor, text } = fakeEditor("# Notes\n- [w] Water plants\nEnd", 1);
      cycleTaskStatusInEditor(
        appWithTasks("- [ ] Water plants 📅 2026-12-11\n- [x] Water plants ✅ 2026-12-04"),
        editor,
        "Notes.md"
      );
      expect(text()).toBe(
        "# Notes\n- [ ] Water plants 📅 2026-12-11\n- [x] Water plants ✅ 2026-12-04\nEnd"
      );
    });

    test("removes the line when Tasks deletes the completed task", () => {
      const { editor, text } = fakeEditor("# Notes\n- [w] Take out bins\nEnd", 1);
      cycleTaskStatusInEditor(appWithTasks(""), editor, "Notes.md");
      expect(text()).toBe("# Notes\nEnd");
    });

    test("removes the last line when Tasks deletes it", () => {
      const { editor, text } = fakeEditor("# Notes\n- [w] Take out bins", 1);
      cycleTaskStatusInEditor(appWithTasks(""), editor, "Notes.md");
      expect(text()).toBe("# Notes");
    });

    test("empties a note whose only line Tasks deletes", () => {
      const { editor, text } = fakeEditor("- [w] Take out bins", 0);
      cycleTaskStatusInEditor(appWithTasks(""), editor, "Notes.md");
      expect(text()).toBe("");
    });
  });
});
