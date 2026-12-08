// ABOUTME: Writes Flow projects, actions, someday items and person notes to the vault.
// ABOUTME: Formats new action lines, completing done ones through the shared action completion.

import type { App } from "obsidian";
import { TFile, normalizePath } from "obsidian";
import { FlowProject, GTDProcessingResult, PluginSettings, PersonNote } from "./types";
import { GTDResponseValidationError, FileNotFoundError, ValidationError } from "./errors";
import { EditableItem } from "./inbox-types";
import { sanitizeFileName } from "./validation";
import { Frontmatter, getFrontmatterTags } from "./frontmatter";
import { completeActionLine } from "./action-completion";
import { formatLocalDate } from "./local-date";

interface TemplaterPlugin {
  templater?: {
    overwrite_file_commands?: (file: TFile) => Promise<void>;
  };
}

interface AppWithPlugins {
  plugins?: {
    plugins?: Record<string, TemplaterPlugin | undefined>;
  };
}

export class FileWriter {
  constructor(
    private app: App,
    private settings: PluginSettings
  ) {}

  /**
   * Create a new Flow project file
   */
  async createProject(
    result: GTDProcessingResult,
    originalItem: string,
    spheres: string[] = [],
    waitingFor: boolean[] = [],
    parentProject?: string,
    markAsDone: boolean[] = [],
    dueDate?: string,
    sourceNoteLink?: string
  ): Promise<TFile> {
    if (!result.nextAction || result.nextAction.trim().length === 0) {
      throw new GTDResponseValidationError(
        "Cannot create a project without a defined next action."
      );
    }

    if (!result.reasoning || result.reasoning.trim().length === 0) {
      throw new GTDResponseValidationError("Cannot create a project without supporting reasoning.");
    }

    const fileName = this.generateFileName(result.projectOutcome || originalItem);
    const folderPath = normalizePath(this.settings.projectsFolderPath);
    await this.ensureFolderExists(folderPath);
    const filePath = normalizePath(`${folderPath}/${fileName}.md`);

    // Check if file already exists
    const existingFile = this.app.vault.getAbstractFileByPath(filePath);
    if (existingFile) {
      throw new ValidationError(`File ${filePath} already exists`);
    }

    const content = await this.buildProjectContent(
      filePath,
      result,
      originalItem,
      spheres,
      waitingFor,
      parentProject,
      markAsDone,
      dueDate,
      sourceNoteLink
    );
    const file = await this.app.vault.create(filePath, content);
    await this.processWithTemplater(file);

    return file;
  }

  private async ensureFolderExists(folderPath: string): Promise<void> {
    const normalizedPath = normalizePath(folderPath);
    const existing = this.app.vault.getAbstractFileByPath(normalizedPath);

    if (existing) {
      return;
    }

    const lastSlashIndex = normalizedPath.lastIndexOf("/");
    if (lastSlashIndex > 0) {
      const parentPath = normalizedPath.slice(0, lastSlashIndex);
      await this.ensureFolderExists(parentPath);
    }

    await this.app.vault.createFolder(normalizedPath);
  }

  private async ensureParentFolderExists(filePath: string): Promise<void> {
    const normalizedPath = normalizePath(filePath);
    const lastSlashIndex = normalizedPath.lastIndexOf("/");

    if (lastSlashIndex > 0) {
      const parentPath = normalizedPath.slice(0, lastSlashIndex);
      await this.ensureFolderExists(parentPath);
    }
  }

  /**
   * Add an action to the Next Actions file
   *
   * @param actions - Single action or array of actions to add
   * @param spheres - Sphere tags to apply (e.g., ["personal", "work"])
   * @param waitingFor - Array of booleans indicating which actions are waiting-for items
   * @param markAsDone - Array of booleans indicating which actions should be marked as complete
   * @param dueDate - Optional due date in YYYY-MM-DD format (e.g., "2025-11-15")
   * @param sourceNoteLink - Optional wikilink to source note (e.g., "[[note-name|source]]")
   */
  async addToNextActionsFile(
    actions: string | string[],
    spheres: string[] = [],
    waitingFor: boolean[] = [],
    markAsDone: boolean[] = [],
    dueDate?: string,
    sourceNoteLink?: string
  ): Promise<void> {
    const actionsArray = Array.isArray(actions) ? actions : [actions];
    const sphereTags = spheres.map((s) => `#sphere/${s}`).join(" ");
    const sourceSuffix = sourceNoteLink ? ` (${sourceNoteLink})` : "";

    for (let i = 0; i < actionsArray.length; i++) {
      const action = actionsArray[i];
      const isDone = markAsDone[i] || false;
      const isWaiting = waitingFor[i] || false;

      const dateSuffix = this.formatDateFields(dueDate, isDone);
      const text = sphereTags
        ? `${action}${dateSuffix}${sourceSuffix} ${sphereTags}`
        : `${action}${dateSuffix}${sourceSuffix}`;
      const lines = this.formatActionLines(
        text,
        this.settings.nextActionsFilePath,
        isWaiting,
        isDone
      );
      if (lines.length > 0) {
        await this.appendToFile(this.settings.nextActionsFilePath, lines.join("\n"));
      }
    }
  }

  /**
   * Add one or more items to the Someday/Maybe file
   */
  async addToSomedayFile(
    items: string | string[],
    spheres: string[] = [],
    dueDate?: string,
    sourceNoteLink?: string
  ): Promise<void> {
    const itemsArray = Array.isArray(items) ? items : [items];
    const sphereTags = spheres.map((s) => `#sphere/${s}`).join(" ");
    const sourceSuffix = sourceNoteLink ? ` (${sourceNoteLink})` : "";

    for (const item of itemsArray) {
      const dateSuffix = this.formatDateFields(dueDate);
      const content = sphereTags
        ? `- [ ] ${item}${dateSuffix}${sourceSuffix} ${sphereTags}`
        : `- [ ] ${item}${dateSuffix}${sourceSuffix}`;
      await this.appendToFile(this.settings.somedayFilePath, content);
    }
  }

  /**
   * Find a file by path with case-insensitive matching.
   * Returns the file if found, or null if not found.
   */
  private findFileCaseInsensitive(filePath: string): TFile | null {
    const normalizedPath = normalizePath(filePath);

    // Try exact match first (fastest path)
    const exactMatch = this.app.vault.getAbstractFileByPath(normalizedPath);
    if (exactMatch instanceof TFile) {
      return exactMatch;
    }

    // Fall back to case-insensitive search
    const lowerPath = normalizedPath.toLowerCase();
    const allFiles = this.app.vault.getMarkdownFiles();

    for (const file of allFiles) {
      if (file.path.toLowerCase() === lowerPath) {
        return file;
      }
    }

    return null;
  }

  /**
   * Append content to a file, creating it if it doesn't exist
   */
  private async appendToFile(filePath: string, content: string): Promise<void> {
    const normalizedPath = normalizePath(filePath);
    let file = this.findFileCaseInsensitive(normalizedPath);

    if (!file) {
      // Create the file if it doesn't exist
      try {
        await this.ensureParentFolderExists(normalizedPath);
        file = await this.app.vault.create(normalizedPath, content + "\n");
      } catch (error) {
        // Handle race condition: file was created between findFileCaseInsensitive and create
        if (error instanceof Error && error.message.includes("already exists")) {
          // Retry by fetching the file and modifying it
          file = this.findFileCaseInsensitive(normalizedPath);
          if (file instanceof TFile) {
            const existingContent = await this.app.vault.read(file);
            const newContent = existingContent.trim() + "\n" + content + "\n";
            await this.app.vault.modify(file, newContent);
            return;
          }
        }
        // Re-throw if it's a different error
        throw error;
      }
    } else if (file instanceof TFile) {
      // Append to existing file
      const existingContent = await this.app.vault.read(file);
      const newContent = existingContent.trim() + "\n" + content + "\n";
      await this.app.vault.modify(file, newContent);
    } else {
      throw new FileNotFoundError(filePath);
    }
  }

  /**
   * Add a next action to an existing project
   */
  async addNextActionToProject(
    project: FlowProject,
    actions: string | string[],
    waitingFor: boolean[] = [],
    markAsDone: boolean[] = [],
    dueDate?: string
  ): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(project.file);
    if (!(file instanceof TFile)) {
      throw new FileNotFoundError(project.file);
    }

    const actionsArray = Array.isArray(actions) ? actions : [actions];
    let content = await this.app.vault.read(file);

    for (let i = 0; i < actionsArray.length; i++) {
      const action = actionsArray[i];
      const isWaiting = waitingFor[i] || false;
      const isDone = markAsDone[i] || false;
      content = this.addActionToSection(
        content,
        "## Next actions",
        this.formatActionLines(
          `${action}${this.formatDateFields(dueDate, isDone)}`,
          project.file,
          isWaiting,
          isDone
        )
      );
    }

    await this.app.vault.modify(file, content);
  }

  /**
   * Add reference content to an existing project
   */
  async addReferenceToProject(project: FlowProject, referenceContent: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(project.file);
    if (!(file instanceof TFile)) {
      throw new FileNotFoundError(project.file);
    }

    let content = await this.app.vault.read(file);
    const sectionName = "## Notes + resources";
    content = this.addContentToSection(content, sectionName, referenceContent);

    await this.app.vault.modify(file, content);
  }

  /**
   * Add an item to the "## Discuss next" section of a person note
   */
  async addToPersonDiscussNext(person: PersonNote, item: string, dueDate?: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(person.file);
    if (!(file instanceof TFile)) {
      throw new FileNotFoundError(person.file);
    }

    let content = await this.app.vault.read(file);
    const sectionName = "## Discuss next";
    content = this.addActionToSection(content, sectionName, [
      `- [ ] ${item}${this.formatDateFields(dueDate)}`,
    ]);

    await this.app.vault.modify(file, content);
  }

  /**
   * Create a new person note file and add the discussion item
   */
  async createPerson(
    personName: string,
    discussionItem: string,
    dueDate?: string
  ): Promise<PersonNote> {
    const fileName = this.generateFileName(personName);
    const folderPath = normalizePath(this.settings.personsFolderPath);
    await this.ensureFolderExists(folderPath);
    const filePath = normalizePath(`${folderPath}/${fileName}.md`);

    // Check if file already exists
    const existingFile = this.app.vault.getAbstractFileByPath(filePath);
    if (existingFile) {
      throw new ValidationError(`Person file ${filePath} already exists`);
    }

    const content = await this.buildPersonContent(personName);
    const file = await this.app.vault.create(filePath, content);
    await this.processWithTemplater(file);

    // Create PersonNote structure for the new file
    const newPerson: PersonNote = {
      file: file.path,
      title: personName,
      tags: ["person"],
    };

    // Add discussion item to the new person's "Discuss next" section (if provided)
    if (discussionItem) {
      await this.addToPersonDiscussNext(newPerson, discussionItem, dueDate);
    }

    return newPerson;
  }

  private async buildPersonContent(personName: string): Promise<string> {
    const templateFile = this.app.vault.getAbstractFileByPath(this.settings.personTemplateFilePath);

    if (!templateFile || !(templateFile instanceof TFile)) {
      // Fallback template if template file doesn't exist
      return this.buildPersonContentFallback();
    }

    let templateContent = await this.app.vault.read(templateFile);

    // Replace Templater-style date variables with actual values
    const now = new Date();
    const dateTime = this.formatDateTime(now);
    const date = formatLocalDate(now);
    const time = this.formatTime(now);

    // Replace common Templater date patterns
    templateContent = templateContent.replace(
      /<%\s*tp\.date\.now\s*\(\s*["']YYYY-MM-DD HH:mm["']\s*\)\s*%>/g,
      dateTime
    );
    templateContent = templateContent.replace(
      /<%\s*tp\.date\.now\s*\(\s*["']YYYY-MM-DD["']\s*\)\s*%>/g,
      date
    );
    templateContent = templateContent.replace(
      /<%\s*tp\.date\.now\s*\(\s*["']HH:mm["']\s*\)\s*%>/g,
      time
    );

    // Replace Flow-style variables
    templateContent = templateContent.replace(/\{\{\s*name\s*\}\}/g, personName);
    templateContent = templateContent.replace(/\{\{\s*date\s*\}\}/g, date);
    templateContent = templateContent.replace(/\{\{\s*time\s*\}\}/g, time);
    templateContent = templateContent.replace(/\{\{\s*datetime\s*\}\}/g, dateTime);

    return templateContent;
  }

  private buildPersonContentFallback(): string {
    const now = new Date();
    const dateTime = this.formatDateTime(now);

    return `---
creation-date: ${dateTime}
tags:
  - person
---

## Discuss next

## Notes
`;
  }

  /**
   * Add an action to a person note from an EditableItem
   */
  async addToPersonNote(item: EditableItem): Promise<void> {
    if (!item.selectedPerson) {
      throw new ValidationError("No person selected for person note action");
    }

    if (!item.editedName) {
      throw new ValidationError("No action text provided for person note");
    }

    const file = this.app.vault.getAbstractFileByPath(item.selectedPerson.file);
    if (!(file instanceof TFile)) {
      throw new FileNotFoundError(item.selectedPerson.file);
    }

    let content = await this.app.vault.read(file);
    const sectionName = "## Actions";
    content = this.addActionToSection(content, sectionName, [
      `- [ ] ${item.editedName}${this.formatDateFields(item.dueDate)}`,
    ]);

    await this.app.vault.modify(file, content);
  }

  /**
   * Generate a clean file name from project title
   */
  private generateFileName(title: string): string {
    const cleaned = sanitizeFileName(title).replace(/\.+$/, ""); // Drop trailing dots that Windows forbids

    return cleaned.length > 0 ? cleaned : "Project";
  }

  private formatDescription(
    originalItem: string,
    sourceNoteLink?: string,
    description?: string
  ): string {
    // If a description is explicitly provided, use it directly (for manually created projects)
    if (description && description.length > 0) {
      return description;
    }
    // Otherwise, format as an inbox item reference
    return this.formatOriginalInboxItem(originalItem, sourceNoteLink);
  }

  private formatOriginalInboxItem(originalItem: string, sourceNoteLink?: string): string {
    const normalized = originalItem.replace(/\s+/g, " ").trim();
    const sourceSuffix = sourceNoteLink ? ` (${sourceNoteLink})` : "";
    return normalized.length > 0
      ? `Original inbox item: ${normalized}${sourceSuffix}`
      : "Original inbox item:";
  }

  /**
   * If Templater is installed, process the file to replace any <% %> syntax
   */
  private async processWithTemplater(file: TFile): Promise<void> {
    try {
      const templaterPlugin = (this.app as AppWithPlugins).plugins?.plugins?.["templater-obsidian"];
      if (templaterPlugin?.templater?.overwrite_file_commands) {
        await templaterPlugin.templater.overwrite_file_commands(file);
      }
    } catch (error) {
      console.warn(
        "Flow: Templater processing failed, template syntax may remain unprocessed",
        error
      );
    }
  }

  /**
   * Build the content for a new project file using template
   */
  private async buildProjectContent(
    filePath: string,
    result: GTDProcessingResult,
    originalItem: string,
    spheres: string[] = [],
    waitingFor: boolean[] = [],
    parentProject?: string,
    markAsDone: boolean[] = [],
    dueDate?: string,
    sourceNoteLink?: string
  ): Promise<string> {
    const templateFile = this.app.vault.getAbstractFileByPath(
      this.settings.projectTemplateFilePath
    );

    if (!templateFile || !(templateFile instanceof TFile)) {
      // Fallback to hardcoded template if template file doesn't exist
      return this.buildProjectContentFallback(
        filePath,
        result,
        originalItem,
        spheres,
        waitingFor,
        parentProject,
        markAsDone,
        dueDate,
        sourceNoteLink
      );
    }

    let templateContent = await this.app.vault.read(templateFile);

    // Parse template variables
    const now = new Date();
    const date = formatLocalDate(now);
    const time = this.formatTime(now);
    const sphereTagsForTemplate =
      spheres.length > 0 ? spheres.map((s) => `project/${s}`).join("\n  - ") : "project/personal";

    const projectPriority =
      typeof result.projectPriority === "number" &&
      Number.isInteger(result.projectPriority) &&
      result.projectPriority >= 1 &&
      result.projectPriority <= 5
        ? result.projectPriority
        : this.settings.defaultPriority;

    // Replace template variables
    templateContent = templateContent
      .replace(/{{\s*date\s*}}/g, date)
      .replace(/{{\s*time\s*}}/g, time)
      .replace(/{{\s*priority\s*}}/g, projectPriority.toString())
      .replace(/{{\s*status\s*}}/g, this.settings.defaultStatus)
      .replace(/{{\s*sphere\s*}}/g, sphereTagsForTemplate)
      .replace(
        /{{\s*description\s*}}/g,
        this.formatDescription(originalItem, sourceNoteLink, result.description)
      );

    // Add parent-project to frontmatter if provided
    if (parentProject) {
      // Find the closing --- of the frontmatter
      const frontmatterEndMatch = templateContent.match(/^---\n[\s\S]*?\n---/m);
      if (frontmatterEndMatch) {
        const frontmatterEnd = frontmatterEndMatch[0];
        const frontmatterEndIndex = frontmatterEnd.lastIndexOf("---");
        const beforeEnd = frontmatterEnd.substring(0, frontmatterEndIndex);
        const afterEnd = templateContent.substring(
          frontmatterEndMatch.index! + frontmatterEnd.length
        );

        templateContent = beforeEnd + `parent-project: "${parentProject}"\n---` + afterEnd;
      }
    }

    // Add next actions to the template
    let content = templateContent;

    // Find the "## Next actions" section and add the actions
    const nextActionsRegex = /(## Next actions\s*\n)(\s*)/;
    const match = content.match(nextActionsRegex);

    if (match) {
      let actionsText = "";

      if (result.nextActions && result.nextActions.length > 0) {
        actionsText = result.nextActions
          .flatMap((action, i) =>
            this.formatActionLines(
              `${action}${this.formatDateFields(dueDate, markAsDone[i] || false)}`,
              filePath,
              waitingFor[i] || false,
              markAsDone[i] || false
            )
          )
          .map((line) => `${line}\n`)
          .join("");
      } else if (result.nextAction) {
        actionsText = this.formatActionLines(
          `${result.nextAction}${this.formatDateFields(dueDate, markAsDone[0] || false)}`,
          filePath,
          waitingFor[0] || false,
          markAsDone[0] || false
        )
          .map((line) => `${line}\n`)
          .join("");
      }

      // Replace "## Next actions\n<any whitespace>" with "## Next actions\n<actions>\n"
      // This ensures proper spacing regardless of template whitespace
      // A replacer function keeps "$" in action text literal
      content = content.replace(nextActionsRegex, (_match, heading: string) => {
        return `${heading}${actionsText}\n`;
      });
    }

    return content;
  }

  /**
   * Fallback method for building project content when template file is not available
   */
  private buildProjectContentFallback(
    filePath: string,
    result: GTDProcessingResult,
    originalItem: string,
    spheres: string[] = [],
    waitingFor: boolean[] = [],
    parentProject?: string,
    markAsDone: boolean[] = [],
    dueDate?: string,
    sourceNoteLink?: string
  ): string {
    const now = new Date();
    const dateTime = this.formatDateTime(now);
    const description = this.formatDescription(originalItem, sourceNoteLink, result.description);

    // Format sphere tags for YAML list format
    const sphereTagsList =
      spheres.length > 0
        ? spheres.map((s) => `  - project/${s}`).join("\n")
        : "  - project/personal";

    const projectPriorityFallback =
      typeof result.projectPriority === "number" &&
      Number.isInteger(result.projectPriority) &&
      result.projectPriority >= 1 &&
      result.projectPriority <= 5
        ? result.projectPriority
        : this.settings.defaultPriority;

    let content = `---
creation-date: ${dateTime}
priority:
  ${projectPriorityFallback}
tags:
${sphereTagsList}
status: ${this.settings.defaultStatus}`;

    if (parentProject) {
      content += `\nparent-project: "${parentProject}"`;
    }

    content += `
---

# Description

${description}

## Next actions
`;

    // Handle multiple next actions or single next action
    if (result.nextActions && result.nextActions.length > 0) {
      content += result.nextActions
        .flatMap((action, i) =>
          this.formatActionLines(
            `${action}${this.formatDateFields(dueDate, markAsDone[i] || false)}`,
            filePath,
            waitingFor[i] || false,
            markAsDone[i] || false
          )
        )
        .map((line) => `${line}\n`)
        .join("");
    } else if (result.nextAction && result.nextAction.trim()) {
      content += this.formatActionLines(
        `${result.nextAction}${this.formatDateFields(dueDate, markAsDone[0] || false)}`,
        filePath,
        waitingFor[0] || false,
        markAsDone[0] || false
      )
        .map((line) => `${line}\n`)
        .join("");
    }

    content += `

## Notes + resources
`;
    return content;
  }

  /**
   * Format the Tasks date fields for a new action: today's created date when the user has turned
   * that on (not for actions written already done), then the due date, in the order Tasks writes them.
   */
  private formatDateFields(dueDate?: string, isDone: boolean = false): string {
    const created =
      this.settings.addCreatedDate && !isDone ? ` ➕ ${formatLocalDate(new Date())}` : "";
    const due = dueDate ? ` 📅 ${dueDate}` : "";
    return `${created}${due}`;
  }

  /**
   * Format a new action as the lines to write: open, waiting-for or completed. A completed
   * action goes through the Tasks plugin when it is enabled, so it can become no lines or several.
   */
  private formatActionLines(
    text: string,
    filePath: string,
    isWaiting: boolean,
    isDone: boolean
  ): string[] {
    if (isDone) {
      return completeActionLine(this.app, `- [ ] ${text}`, filePath);
    }
    return [`${isWaiting ? "- [w]" : "- [ ]"} ${text}`];
  }

  /**
   * Add formatted action lines to a specific section
   */
  private addActionToSection(
    content: string,
    sectionHeading: string,
    actionLines: string[]
  ): string {
    if (actionLines.length === 0) {
      return content;
    }

    const lines = content.split("\n");
    const sectionIndex = this.findSectionIndex(lines, sectionHeading);

    if (sectionIndex === -1) {
      // Section doesn't exist, create it at the end
      return this.createSectionWithAction(content, sectionHeading, actionLines);
    }

    // Find where to insert the action (after the heading, before next section)
    let insertIndex = sectionIndex + 1;

    // Skip any empty lines after the heading
    while (insertIndex < lines.length && lines[insertIndex].trim() === "") {
      insertIndex++;
    }

    // Insert the action
    lines.splice(insertIndex, 0, ...actionLines);

    return lines.join("\n");
  }

  /**
   * Add content to a specific section
   */
  private addContentToSection(content: string, sectionHeading: string, newContent: string): string {
    const lines = content.split("\n");
    const sectionIndex = this.findSectionIndex(lines, sectionHeading);

    if (sectionIndex === -1) {
      // Section doesn't exist, create it at the end
      return this.createSectionWithContent(content, sectionHeading, newContent);
    }

    // Find where to insert the content (after the heading, before next section)
    let insertIndex = sectionIndex + 1;

    // Skip any empty lines after the heading
    while (insertIndex < lines.length && lines[insertIndex].trim() === "") {
      insertIndex++;
    }

    // Insert the content (split into lines if it contains newlines)
    const contentLines = newContent.split("\n");
    lines.splice(insertIndex, 0, ...contentLines);

    return lines.join("\n");
  }

  /**
   * Find the index of a section heading
   */
  private findSectionIndex(lines: string[], heading: string): number {
    const normalizedHeading = heading.replace(/^#+\s+/, "").trim();

    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(/^(#{1,6})\s+(.+)$/);
      if (match && match[2].trim() === normalizedHeading) {
        return i;
      }
    }

    return -1;
  }

  /**
   * Create a new section with an action when section doesn't exist
   */
  private createSectionWithAction(
    content: string,
    sectionHeading: string,
    actionLines: string[]
  ): string {
    // Add section at the end of the file
    let newContent = content.trim();

    if (!newContent.endsWith("\n")) {
      newContent += "\n";
    }

    newContent += `\n${sectionHeading}\n${actionLines.join("\n")}\n`;

    return newContent;
  }

  /**
   * Create a new section with content when section doesn't exist
   */
  private createSectionWithContent(
    content: string,
    sectionHeading: string,
    newContent: string
  ): string {
    // Add section at the end of the file
    let fileContent = content.trim();

    if (!fileContent.endsWith("\n")) {
      fileContent += "\n";
    }

    fileContent += `\n${sectionHeading}\n${newContent}\n`;

    return fileContent;
  }

  /**
   * Format a datetime for Flow frontmatter (YYYY-MM-DDTHH:mm:00)
   */
  private formatDateTime(date: Date): string {
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");

    return `${formatLocalDate(date)}T${hours}:${minutes}:00`;
  }

  /**
   * Format a time for Flow frontmatter (HH:mm)
   */
  private formatTime(date: Date): string {
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");

    return `${hours}:${minutes}`;
  }

  /**
   * Update project frontmatter tags
   */
  async updateProjectTags(project: FlowProject, newTags: string[]): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(project.file);
    if (!(file instanceof TFile)) {
      throw new FileNotFoundError(project.file);
    }

    await this.app.fileManager.processFrontMatter(file, (frontmatter: Frontmatter) => {
      // Ensure all project tags are preserved
      const existingTags = getFrontmatterTags(frontmatter);

      const projectTags = existingTags.filter((tag) => tag.startsWith("project/"));
      const otherTags = existingTags.filter((tag) => !tag.startsWith("project/"));

      frontmatter.tags = [...new Set([...projectTags, ...newTags, ...otherTags])];
    });
  }

  /**
   * Update project priority in frontmatter
   */
  async updateProjectPriority(project: FlowProject, newPriority: number): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(project.file);
    if (!(file instanceof TFile)) {
      throw new FileNotFoundError(project.file);
    }

    await this.app.fileManager.processFrontMatter(file, (frontmatter: Frontmatter) => {
      frontmatter.priority = newPriority;
    });
  }
}
