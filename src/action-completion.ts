// ABOUTME: Marks action lines done, letting the Tasks plugin apply recurrence and on-completion
// ABOUTME: actions when it is enabled, and ticking the line with a completion date otherwise.

import { App } from "obsidian";

const TASKS_PLUGIN_ID = "obsidian-tasks-plugin";
const OPEN_OR_WAITING_CHECKBOX = /\[(?: |w)\]/i;

interface TasksApiV1 {
  executeToggleTaskDoneCommand(line: string, path: string): string;
}

interface AppWithPlugins extends App {
  plugins?: {
    plugins?: Record<string, { apiV1?: unknown } | undefined>;
  };
}

/**
 * Returns the lines that replace a completed action line: none when Tasks deletes the task
 * on completion, two when Tasks adds the next occurrence of a recurring task, otherwise one.
 */
export function completeActionLine(app: App, line: string, path: string): string[] {
  const flowCompleted = completeWithoutTasks(line);
  const tasksApi = getTasksApi(app);
  if (!tasksApi) {
    return [flowCompleted];
  }

  // Tasks toggles a waiting-for [w] line it doesn't recognise back to open, so give it an open line
  const openLine = line.replace(OPEN_OR_WAITING_CHECKBOX, "[ ]");
  let result: string;
  try {
    result = tasksApi.executeToggleTaskDoneCommand(openLine, path);
  } catch (error) {
    console.error("Tasks plugin could not complete the action; completing it without Tasks", error);
    return [flowCompleted];
  }

  if (result === "") {
    return [];
  }
  const lines = result.split("\n");
  if (lines.length === 1 && onlyChangedCheckbox(openLine, lines[0])) {
    // Tasks only changed the checkbox: it ticked a line outside its global filter without adding
    // a done date, or the user's Tasks statuses moved it to a status that isn't done (e.g. in
    // progress). Either way, complete it the way Flow does
    return [flowCompleted];
  }
  return lines;
}

function completeWithoutTasks(line: string): string {
  const today = new Date().toISOString().split("T")[0];
  return line.replace(OPEN_OR_WAITING_CHECKBOX, "[x]") + ` ✅ ${today}`;
}

function onlyChangedCheckbox(openLine: string, result: string): boolean {
  const withoutCheckbox = (text: string) => text.replace(/\[.\]/, "[]").replace(/\s+/g, " ").trim();
  return withoutCheckbox(result) === withoutCheckbox(openLine);
}

function getTasksApi(app: App): TasksApiV1 | null {
  const api = (app as AppWithPlugins).plugins?.plugins?.[TASKS_PLUGIN_ID]?.apiV1;
  const toggle = (api as { executeToggleTaskDoneCommand?: unknown } | undefined)
    ?.executeToggleTaskDoneCommand;
  return typeof toggle === "function" ? (api as TasksApiV1) : null;
}
