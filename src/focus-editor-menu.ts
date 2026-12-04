// ABOUTME: Right-click context menu for adding/removing actions from focus.
// ABOUTME: Provides menu items when right-clicking checkbox lines in editor.

import { App, Editor, Menu, MarkdownView, TFile } from "obsidian";
import { FocusItem, PluginSettings } from "./types";
import { FOCUS_VIEW_TYPE } from "./focus-view";
import { updateFocusItems } from "./focus-persistence";
import { isOpenFocusItemAtLine, isVaultFocusItem } from "./focus-item";
import { isCheckboxLine, isCompletedCheckbox, extractActionText } from "./checkbox-utils";
import { runAsync } from "./async-utils";
import { revealLeaf } from "./obsidian-platform";
import { getProjectSphere } from "./frontmatter";

/**
 * Determine the sphere for an action based on file context and inline tags
 * Returns null if no sphere can be determined
 */
export async function determineActionSphere(
  app: App,
  filePath: string,
  line: string
): Promise<string | null> {
  const file = app.vault.getAbstractFileByPath(filePath);
  if (!(file instanceof TFile)) {
    return null;
  }

  // First check if this is a project file (has project/* tags)
  const cache = app.metadataCache.getFileCache(file);
  const projectSphere = getProjectSphere(cache?.frontmatter);
  if (projectSphere) {
    return projectSphere;
  }

  // Check for inline #sphere/X tag in the line
  const sphereTagMatch = line.match(/#sphere\/([^\s]+)/i);
  if (sphereTagMatch) {
    return sphereTagMatch[1];
  }

  return null;
}

/**
 * Check whether a Focus item belongs to the action on this editor line. On an open line only
 * open items count, since a completed item's old line may now hold another action; on a done
 * line its completed item counts too, so the menu can still take it off the focus.
 */
function isFocusItemAtEditorLine(
  item: FocusItem,
  filePath: string,
  lineNumber: number,
  line: string
): boolean {
  if (isCompletedCheckbox(line)) {
    return isVaultFocusItem(item) && item.file === filePath && item.lineNumber === lineNumber;
  }
  return isOpenFocusItemAtLine(item, filePath, lineNumber);
}

/**
 * Check if the action on this editor line is already on the focus
 */
export function isActionOnFocus(
  filePath: string,
  lineNumber: number,
  line: string,
  focus: FocusItem[]
): boolean {
  return focus.some((item) => isFocusItemAtEditorLine(item, filePath, lineNumber, line));
}

/**
 * Register the editor menu handler
 */
export function registerFocusEditorMenu(
  app: App,
  settings: PluginSettings,
  refreshFocusView: () => Promise<void>
) {
  return app.workspace.on("editor-menu", (menu: Menu, editor: Editor, view: MarkdownView) => {
    const cursor = editor.getCursor();
    const line = editor.getLine(cursor.line);

    // Only show menu item if this is a checkbox line
    if (!isCheckboxLine(line)) {
      return;
    }

    const file = view.file;
    if (!file) {
      return;
    }

    const filePath = file.path;
    const lineNumber = cursor.line + 1; // Convert to 1-indexed

    // Determine the sphere synchronously
    const cache = app.metadataCache.getFileCache(file);
    // Check if this is a project file (has project/* tags)
    let sphere = getProjectSphere(cache?.frontmatter);

    // Check for inline #sphere/X tag in the line
    if (!sphere) {
      const sphereTagMatch = line.match(/#sphere\/([^\s]+)/i);
      if (sphereTagMatch) {
        sphere = sphereTagMatch[1];
      }
    }

    if (!sphere) {
      // No sphere found, can't add to focus
      return;
    }

    // Add menu item (load focus asynchronously in onClick)
    menu.addItem((item) => {
      item
        .setTitle("Toggle focus")
        .setIcon("list-checks")
        .onClick(() => {
          runAsync(
            toggleFocusFromMenu(
              app,
              filePath,
              lineNumber,
              line,
              sphere,
              settings,
              refreshFocusView
            ),
            "Failed to toggle focus from editor menu"
          );
        });
    });
  });
}

async function toggleFocusFromMenu(
  app: App,
  filePath: string,
  lineNumber: number,
  line: string,
  sphere: string,
  settings: PluginSettings,
  refreshFocusView: () => Promise<void>
): Promise<void> {
  const focusFilePath = settings.focusFilePath;
  const actionText = extractActionText(line);
  if (!actionText) return;

  await updateFocusItems(
    app.vault,
    (items) => {
      if (isActionOnFocus(filePath, lineNumber, line, items)) {
        return items.filter((item) => !isFocusItemAtEditorLine(item, filePath, lineNumber, line));
      }
      return [
        ...items,
        {
          file: filePath,
          lineNumber,
          lineContent: line,
          text: actionText,
          sphere,
          isGeneral: filePath === (settings.nextActionsFilePath?.trim() || "Next actions.md"),
          addedAt: Date.now(),
        },
      ];
    },
    focusFilePath
  );
  await activateFocusView(app);
  await refreshFocusView();
}

/**
 * Activate (open/reveal) the focus view in the right sidebar
 */
async function activateFocusView(app: App): Promise<void> {
  const { workspace } = app;

  let leaf = workspace.getLeavesOfType(FOCUS_VIEW_TYPE)[0];

  if (!leaf) {
    const rightLeaf = workspace.getRightLeaf(false);
    if (rightLeaf) {
      await rightLeaf.setViewState({
        type: FOCUS_VIEW_TYPE,
        active: true,
      });
      leaf = rightLeaf;
    }
  }

  if (leaf) {
    await revealLeaf(workspace, leaf);
  }
}
