import { App, TFile } from "obsidian";
import { FileWriter } from "./file-writer";
import { GTDResponseValidationError, ValidationError } from "./errors";
import { EditableItem } from "./inbox-types";
import { GTDProcessingResult, PluginSettings, FocusItem } from "./types";
import { ActionLineFinder } from "./action-line-finder";
import { validateReminderDate, validateInboxItem } from "./validation";
import { updateFocusItems } from "./focus-persistence";
import { generateCoverImage } from "./cover-image-generator";
import { runAsync } from "./async-utils";

const ACTIONS_REQUIRING_NEXT_STEP: readonly string[] = [
  "create-project",
  "add-to-project",
  "next-actions-file",
];

const ACTIONS_REQUIRING_SPHERES: readonly string[] = [
  "create-project",
  "next-actions-file",
  "someday-file",
];

function flattenToSingleLine(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(" ");
}

export class InboxItemPersistenceService {
  constructor(
    private readonly writer: FileWriter,
    private readonly app?: App,
    private readonly settings?: PluginSettings,
    private readonly saveSettings?: () => Promise<void>
  ) {}

  async persist(item: EditableItem): Promise<void> {
    const finalNextActions = this.resolveFinalNextActions(item);
    this.validateFinalNextActions(item, finalNextActions);
    this.validateSphereSelection(item);
    const result = this.buildResultForSaving(item, finalNextActions);
    const writtenFilePath = await this.writeResult(item, finalNextActions, result);

    // Add to focus if any action is marked for focus and dependencies are available
    // Completed items are added with completedAt set so they appear in "Completed Today"
    const hasAnyFocusAction = item.addToFocus?.some((f) => f) ?? false;
    if (hasAnyFocusAction && writtenFilePath && this.app && this.settings && this.saveSettings) {
      await this.addActionsToFocus(writtenFilePath, finalNextActions, item);
    }
  }

  private resolveFinalNextActions(item: EditableItem): string[] {
    let finalNextActions: string[] = [];

    if (item.editedNames && item.editedNames.length > 0) {
      finalNextActions = item.editedNames.filter(
        (action) => action != null && action.trim().length > 0
      );
    } else if (item.editedName && item.editedName.trim().length > 0) {
      finalNextActions = [item.editedName.trim()];
    }

    if (finalNextActions.length === 0) {
      finalNextActions = [item.original];
    }

    // Each next action must occupy a single line in the destination file, so
    // collapse any multi-line content (e.g. a captured note used as the action).
    return finalNextActions.map(flattenToSingleLine);
  }

  private validateFinalNextActions(item: EditableItem, finalNextActions: string[]): void {
    if (
      ACTIONS_REQUIRING_NEXT_STEP.includes(item.selectedAction) &&
      finalNextActions.every((action) => action != null && action.trim().length === 0)
    ) {
      throw new GTDResponseValidationError("Next action cannot be empty when saving this item.");
    }

    // Validate each next action for length limits
    for (const action of finalNextActions) {
      if (action && action.trim().length > 0) {
        const validation = validateInboxItem(action);
        if (!validation.valid) {
          throw new GTDResponseValidationError(validation.error || "Invalid next action");
        }
      }
    }
  }

  private validateSphereSelection(item: EditableItem): void {
    if (
      ACTIONS_REQUIRING_SPHERES.includes(item.selectedAction) &&
      (!item.selectedSpheres || item.selectedSpheres.length === 0)
    ) {
      throw new GTDResponseValidationError("At least one sphere must be selected for this action.");
    }

    // Validate date format for someday items
    if (item.selectedAction === "someday-file" && item.dueDate) {
      const validation = validateReminderDate(item.dueDate);
      if (!validation.valid) {
        throw new GTDResponseValidationError(
          `Invalid reminder date: ${validation.error || "Unknown error"}`
        );
      }
    }
  }

  private buildResultForSaving(
    item: EditableItem,
    finalNextActions: string[]
  ): GTDProcessingResult {
    const primaryNextAction = finalNextActions[0] || item.original;
    const resultForSaving: GTDProcessingResult = {
      isActionable: true,
      category: "next-action",
      nextAction: primaryNextAction,
      nextActions: finalNextActions,
      reasoning: item.original,
      suggestedProjects: [],
      recommendedAction: item.selectedAction,
      recommendedActionReasoning: "User selection",
      recommendedSpheres: item.selectedSpheres,
      recommendedSpheresReasoning: "",
      projectOutcome: item.editedProjectTitle,
    };

    if (item.projectPriority !== undefined) {
      resultForSaving.projectPriority = item.projectPriority;
    }

    return resultForSaving;
  }

  private async writeResult(
    item: EditableItem,
    finalNextActions: string[],
    resultForSaving: GTDProcessingResult
  ): Promise<string | null> {
    // Ensure waitingFor array is properly initialized
    const waitingFor = item.waitingFor || [];
    // Extend or trim to match finalNextActions length
    const finalWaitingFor = finalNextActions.map((_, i) => waitingFor[i] || false);

    // Ensure markAsDone array is properly initialized
    const markAsDone = item.markAsDone || [];
    // Extend or trim to match finalNextActions length
    const finalMarkAsDone = finalNextActions.map((_, i) => markAsDone[i] || false);

    switch (item.selectedAction) {
      case "create-project": {
        // Convert parent project to wikilink format if present
        const parentProjectLink = item.parentProject
          ? `[[${item.parentProject.title}]]`
          : undefined;

        const file = await this.writer.createProject(
          resultForSaving,
          item.original,
          item.selectedSpheres,
          finalWaitingFor,
          parentProjectLink,
          finalMarkAsDone,
          item.dueDate,
          item.sourceNoteLink
        );

        // Auto-create cover image if enabled (fire and forget - don't block processing)
        runAsync(this.maybeGenerateCoverImage(file), "Failed to generate cover image for project");

        return file.path;
      }

      case "add-to-project":
        if (item.selectedProject) {
          await this.writer.addNextActionToProject(
            item.selectedProject,
            finalNextActions,
            finalWaitingFor,
            finalMarkAsDone,
            item.dueDate
          );
          return item.selectedProject.file;
        } else {
          throw new ValidationError("No project selected");
        }

      case "next-actions-file":
        await this.writer.addToNextActionsFile(
          finalNextActions,
          item.selectedSpheres,
          finalWaitingFor,
          finalMarkAsDone,
          item.dueDate,
          item.sourceNoteLink
        );
        return this.settings?.nextActionsFilePath || null;

      case "someday-file":
        await this.writer.addToSomedayFile(
          finalNextActions,
          item.selectedSpheres,
          item.dueDate,
          item.sourceNoteLink
        );
        return null;

      case "reference":
        if (item.selectedProject) {
          const referenceContent = item.original.trim();
          if (referenceContent) {
            await this.writer.addReferenceToProject(item.selectedProject, referenceContent);
          }
        } else {
          throw new ValidationError("No project selected for reference item");
        }
        return null;

      case "person":
        if (item.selectedPerson) {
          const discussionItem = finalNextActions.length > 0 ? finalNextActions[0] : item.original;
          await this.writer.addToPersonDiscussNext(
            item.selectedPerson,
            discussionItem,
            item.dueDate
          );
        } else {
          throw new ValidationError("No person selected for person item");
        }
        return null;

      case "create-person":
        if (item.editedPersonName) {
          const discussionItem = finalNextActions.length > 0 ? finalNextActions[0] : item.original;
          await this.writer.createPerson(item.editedPersonName, discussionItem, item.dueDate);
        } else {
          throw new ValidationError("No person name provided for create-person action");
        }
        return null;

      case "trash":
      case "discard":
        return null;
    }
  }

  private async addActionsToFocus(
    filePath: string,
    actions: string[],
    item: EditableItem
  ): Promise<void> {
    if (!this.app || !this.settings || !this.saveSettings) {
      return;
    }

    const finder = new ActionLineFinder(this.app);
    const primarySphere = item.selectedSpheres[0];
    const isGeneral = filePath === (this.settings.nextActionsFilePath?.trim() || "Next actions.md");

    // Prepare additions before taking the focus lock
    const focusFilePath = this.settings.focusFilePath;
    const focusItems: FocusItem[] = [];

    // Add each action marked for focus
    const addToFocus = item.addToFocus || [];
    const markAsDone = item.markAsDone || [];
    for (let i = 0; i < actions.length; i++) {
      // Only add actions explicitly marked for focus
      if (!addToFocus[i]) {
        continue;
      }

      const action = actions[i];
      const result = await finder.findActionLine(filePath, action);

      if (result.found && result.lineNumber && result.lineContent) {
        const focusItem: FocusItem = {
          file: filePath,
          lineNumber: result.lineNumber,
          lineContent: result.lineContent,
          text: action,
          sphere: primarySphere || "personal",
          isGeneral,
          addedAt: Date.now(),
          completedAt: markAsDone[i] ? Date.now() : undefined,
        };

        focusItems.push(focusItem);
      }
    }

    // Save focus items
    await updateFocusItems(this.app.vault, (items) => [...items, ...focusItems], focusFilePath);
  }

  private async maybeGenerateCoverImage(projectFile: TFile): Promise<void> {
    // Only generate if auto-create is enabled, app and settings are available
    if (!this.app || !this.settings || !this.settings.autoCreateCoverImage) {
      return;
    }

    try {
      await generateCoverImage(this.app.vault, projectFile, this.settings);
    } catch (error) {
      // Log error but don't block project creation
      console.error("Failed to generate cover image for project:", error);
    }
  }
}
