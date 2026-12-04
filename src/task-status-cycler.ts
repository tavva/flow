// ABOUTME: Cycles task checkbox status between [ ], [w], and [x] states.
// ABOUTME: Supports command to cycle task status on the current line in the editor.

import { App, Editor } from "obsidian";
import { CheckboxStatus, extractCheckboxStatus } from "./checkbox-utils";
import { completeActionLine } from "./action-completion";

export type TaskStatus = CheckboxStatus;

const TASK_PATTERN = /^(\s*[-*]\s*)\[([ wWxX])\]\s*(.*)$/;
const COMPLETION_DATE = /\s*✅ \d{4}-\d{2}-\d{2}/;

export function getTaskStatusAtLine(line: string): TaskStatus | null {
  return extractCheckboxStatus(line);
}

/**
 * Returns the lines that replace a task line moved to its next status, or null if the line
 * isn't a task. Moving to done completes the action through the shared action completion, so
 * the Tasks plugin can turn it into no lines (on-completion delete) or several (recurrence).
 */
export function cycleTaskStatus(app: App, line: string, path: string): string[] | null {
  const match = line.match(TASK_PATTERN);
  if (!match) {
    return null;
  }

  const prefix = match[1];
  const currentStatus = match[2].toLowerCase();
  const text = match[3];

  if (currentStatus === " ") {
    return [`${prefix}[w] ${text}`];
  } else if (currentStatus === "w") {
    return completeActionLine(app, line, path);
  } else if (currentStatus === "x") {
    // Reopening drops the completion date that completing added
    return [`${prefix}[ ] ${text.replace(COMPLETION_DATE, "")}`];
  }
  return null;
}

/** Cycles the status of the task on the editor's cursor line. */
export function cycleTaskStatusInEditor(app: App, editor: Editor, path: string): void {
  const lineNumber = editor.getCursor().line;
  const lines = cycleTaskStatus(app, editor.getLine(lineNumber), path);
  if (!lines) {
    return;
  }

  if (lines.length > 0) {
    editor.setLine(lineNumber, lines.join("\n"));
  } else if (lineNumber < editor.lastLine()) {
    // Remove the line along with the line break after it
    editor.replaceRange("", { line: lineNumber, ch: 0 }, { line: lineNumber + 1, ch: 0 });
  } else if (lineNumber > 0) {
    // Last line: remove it along with the line break before it
    const previousLine = lineNumber - 1;
    editor.replaceRange(
      "",
      { line: previousLine, ch: editor.getLine(previousLine).length },
      { line: lineNumber, ch: editor.getLine(lineNumber).length }
    );
  } else {
    editor.setLine(lineNumber, "");
  }
}
