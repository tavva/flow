import { FileWriter } from "../src/file-writer";
import { GTDProcessingResult, PluginSettings, FlowProject, PersonNote } from "../src/types";
import { EditableItem } from "../src/inbox-types";
import { generateDeterministicFakeApiKey } from "./test-utils";

// Import mocked obsidian
jest.mock("obsidian");
import { App, TFile, Vault, FileManager } from "obsidian";

describe("FileWriter", () => {
  let fileWriter: FileWriter;
  let mockApp: Partial<App>;
  let mockVault: Partial<Vault>;
  let mockFileManager: Partial<FileManager>;
  const mockSettings: PluginSettings = {
    aiEnabled: false,
    openrouterApiKey: "",
    openrouterBaseUrl: "https://openrouter.ai/api/v1",
    openrouterImageModel: "google/gemini-2.5-flash-image",
    defaultPriority: 2,
    defaultStatus: "live",
    inboxFilesFolderPath: "Flow Inbox Files",
    inboxFolderPath: "Flow Inbox Folder",
    processedInboxFolderPath: "Processed Inbox Folder Notes",
    nextActionsFilePath: "Next actions.md",
    somedayFilePath: "Someday.md",
    projectsFolderPath: "Projects",
    projectTemplateFilePath: "Templates/Project.md",
    personsFolderPath: "People",
    personTemplateFilePath: "Templates/Person.md",
    spheres: ["personal", "work"],
  };

  beforeEach(() => {
    mockVault = {
      create: jest.fn(),
      modify: jest.fn(),
      read: jest.fn(),
      getAbstractFileByPath: jest.fn(),
      createFolder: jest.fn().mockResolvedValue(undefined),
      getMarkdownFiles: jest.fn().mockReturnValue([]),
    };

    mockFileManager = {
      processFrontMatter: jest.fn(),
    };

    mockApp = {
      vault: mockVault as Vault,
      fileManager: mockFileManager as FileManager,
    };

    fileWriter = new FileWriter(mockApp as App, mockSettings);
  });

  describe("createProject", () => {
    it("should create a new project file with proper frontmatter", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Website Redesign Complete",
        nextAction: "Meet with designer to discuss requirements",
        reasoning: "This is a multi-step project requiring coordination",
        nextActions: [
          "Meet with designer to discuss requirements",
          "Review mockups",
          "Implement design",
        ],
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Multi-step project",
      };

      const mockFile = new TFile("Website-Redesign-Complete.md", "Website Redesign Complete");
      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue(mockFile);

      const file = await fileWriter.createProject(result, "redesign website");

      expect(mockVault.create).toHaveBeenCalled();
      const [filePath, content] = (mockVault.create as jest.Mock).mock.calls[0];

      expect(filePath).toBe("Projects/Website Redesign Complete.md");
      expect(content).toContain("# Description");
      expect(content).toContain("priority:\n  2");
      expect(content).toContain("status: live");
      expect(content).toContain("tags:\n  - project/personal");
      expect(content).toContain("## Next actions");
      expect(content).toContain("Original inbox item: redesign website");
      expect(content).toContain("- [ ] Meet with designer to discuss requirements");
      expect(content).toContain("- [ ] Review mockups");
      expect(content).toContain("- [ ] Implement design");
      expect(content).not.toContain("Future next actions");
      expect(file).toBe(mockFile);
    });

    it("applies a custom project priority when provided", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Website Redesign Complete",
        nextAction: "Meet with designer to discuss requirements",
        reasoning: "This is a multi-step project requiring coordination",
        nextActions: [
          "Meet with designer to discuss requirements",
          "Review mockups",
          "Implement design",
        ],
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Multi-step project",
        projectPriority: 4,
      };

      const mockFile = new TFile("Website-Redesign-Complete.md", "Website Redesign Complete");
      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue(mockFile);

      await fileWriter.createProject(result, "redesign website");

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain("priority:\n  4");
    });

    it("should strip only disallowed characters while preserving spaces", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "My Cool Project! (v2.0)",
        nextAction: "Start",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue(new TFile("test.md", "test"));

      await fileWriter.createProject(result, "test");

      const [filePath] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(filePath).toBe("Projects/My Cool Project! (v2.0).md");
    });

    it("should include sanitized original inbox description when using template", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Template Based Project",
        nextAction: "Draft plan",
        reasoning: "Requires planning",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Needs structure",
      };

      const templateFile = new TFile("Templates/Project.md", "Project template");
      const templateContent = `---
creation-date: <% tp.date.now("YYYY-MM-DDTHH:mm:00") %>
priority:
  {{ priority }}
tags:
  - {{ sphere }}
status: live
---

# Description

{{ description }}

## Next actions
`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        if (path === "Templates/Project.md") {
          return templateFile;
        }

        return null;
      });
      (mockVault.read as jest.Mock).mockResolvedValue(templateContent);
      (mockVault.create as jest.Mock).mockResolvedValue(
        new TFile("Projects/Template Based Project.md", "Template Based Project")
      );

      await fileWriter.createProject(result, "Call   Bob\nabout the   new contract");

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain("Original inbox item: Call Bob about the new contract");
    });

    it("writes dollar signs in next actions literally when using the project template", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Flat rented",
        nextAction: "Pay $1 deposit and $& fee",
        reasoning: "Requires planning",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Needs structure",
      };
      const templateFile = new TFile("Templates/Project.md", "Project template");
      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") return {};
        if (path === "Templates/Project.md") return templateFile;
        return null;
      });
      (mockVault.read as jest.Mock).mockResolvedValue("# Description\n\n## Next actions\n");
      (mockVault.create as jest.Mock).mockResolvedValue(new TFile("Projects/Flat rented.md", "x"));

      await fileWriter.createProject(result, "Rent a flat");

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain("## Next actions\n- [ ] Pay $1 deposit and $& fee\n");
    });

    it("should keep spaces while stripping disallowed filename characters", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Quarterly / Planning: Q1*",
        nextAction: "Outline agenda",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue(new TFile("test.md", "test"));

      await fileWriter.createProject(result, "fallback");

      const [filePath] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(filePath).toBe("Projects/Quarterly Planning Q1.md");
    });

    it("should throw error if file already exists", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Existing Project",
        nextAction: "Do something",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      const existingFile = new TFile("Projects/Existing Project.md", "Existing Project");
      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        if (path === "Projects/Existing Project.md") {
          return existingFile;
        }

        return null;
      });

      await expect(fileWriter.createProject(result, "test")).rejects.toThrow(
        "File Projects/Existing Project.md already exists"
      );
    });

    it("should handle missing additional next actions", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Simple Project",
        nextAction: "First action",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue({} as TFile);

      await fileWriter.createProject(result, "test");

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain("## Next actions\n- [ ] First action");
      expect(content).not.toContain("Future next actions");
    });

    it("should use original item as title if projectOutcome is missing", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        nextAction: "Do something",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue({} as TFile);

      await fileWriter.createProject(result, "My Original Item");

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain("# Description");
      expect(content).toContain("Original inbox item: My Original Item");
    });

    it("should include creation date in proper format", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Test Project",
        nextAction: "Do something",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue({} as TFile);

      await fileWriter.createProject(result, "test");

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      // Should match format: YYYY-MM-DDTHH:mm:00
      expect(content).toMatch(/creation-date: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00/);
    });

    it("should create project folder when it does not exist", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "New Project",
        nextAction: "Start work",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return null;
        }

        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue({} as TFile);

      await fileWriter.createProject(result, "test");

      expect(mockVault.createFolder).toHaveBeenCalledWith("Projects");
    });

    it("should add parent-project to frontmatter when creating sub-project with template", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Sub Project",
        nextAction: "First step",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      const templateFile = new TFile("Templates/Project.md", "Project template");
      const templateContent = `---
creation-date: <% tp.date.now("YYYY-MM-DD HH:mm") %>
priority: {{ priority }}
tags:
  - {{ sphere }}
status: live
---

# Description

{{ description }}

## Next actions
`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        if (path === "Templates/Project.md") {
          return templateFile;
        }

        return null;
      });
      (mockVault.read as jest.Mock).mockResolvedValue(templateContent);
      (mockVault.create as jest.Mock).mockResolvedValue({} as TFile);

      await fileWriter.createProject(result, "test", [], [], "[[Parent Project]]");

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain('parent-project: "[[Parent Project]]"');
    });

    it("should replace {{date}} placeholder with YYYY-MM-DD format", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Date Test Project",
        nextAction: "First step",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      const templateFile = new TFile("Templates/Project.md", "Project template");
      const templateContent = `---
creation-date: {{ date }}
priority: {{ priority }}
tags:
  - {{ sphere }}
status: live
---

# Description

{{ description }}

## Next actions
`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        if (path === "Templates/Project.md") {
          return templateFile;
        }

        return null;
      });
      (mockVault.read as jest.Mock).mockResolvedValue(templateContent);
      (mockVault.create as jest.Mock).mockResolvedValue({} as TFile);

      await fileWriter.createProject(result, "test");

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      // Should match YYYY-MM-DD format (date only, no time)
      expect(content).toMatch(/creation-date: \d{4}-\d{2}-\d{2}\n/);
      expect(content).not.toMatch(/creation-date: \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    });

    it("should replace {{time}} placeholder with HH:mm format", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Time Test Project",
        nextAction: "First step",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      const templateFile = new TFile("Templates/Project.md", "Project template");
      const templateContent = `---
creation-date: {{ date }}
creation-time: {{ time }}
priority: {{ priority }}
tags:
  - {{ sphere }}
status: live
---

# Description

{{ description }}

## Next actions
`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        if (path === "Templates/Project.md") {
          return templateFile;
        }

        return null;
      });
      (mockVault.read as jest.Mock).mockResolvedValue(templateContent);
      (mockVault.create as jest.Mock).mockResolvedValue({} as TFile);

      await fileWriter.createProject(result, "test");

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      // Should match HH:mm format (time only)
      expect(content).toMatch(/creation-time: \d{2}:\d{2}\n/);
    });

    it("should replace {{status}} placeholder with default status from settings", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Status Test Project",
        nextAction: "First step",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      const templateFile = new TFile("Templates/Project.md", "Project template");
      const templateContent = `---
creation-date: {{ date }}
priority: {{ priority }}
tags:
  - {{ sphere }}
status: {{ status }}
---

# Description

{{ description }}

## Next actions
`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        if (path === "Templates/Project.md") {
          return templateFile;
        }

        return null;
      });
      (mockVault.read as jest.Mock).mockResolvedValue(templateContent);
      (mockVault.create as jest.Mock).mockResolvedValue({} as TFile);

      await fileWriter.createProject(result, "test");

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      // Should use the defaultStatus from settings which is "live"
      expect(content).toContain("status: live");
    });

    it("should add parent-project to frontmatter when creating sub-project with fallback", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Sub Project",
        nextAction: "First step",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue({} as TFile);

      await fileWriter.createProject(result, "test", [], [], "[[Parent Project]]");

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain('parent-project: "[[Parent Project]]"');
    });

    it("should create project with next actions with due date", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Website redesign",
        nextAction: "Draft proposal outline",
        reasoning: "Multi-step project",
        nextActions: ["Draft proposal outline", "Review with stakeholders"],
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Multi-step project",
      };

      const mockFile = new TFile("Website-redesign.md", "Website redesign");
      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }

        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue(mockFile);

      await fileWriter.createProject(
        result,
        "Website redesign",
        ["work"],
        [],
        undefined,
        [],
        "2025-11-05"
      );

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain("- [ ] Draft proposal outline 📅 2025-11-05");
      expect(content).toContain("- [ ] Review with stakeholders 📅 2025-11-05");
    });

    it("should use description directly when provided (no 'Original inbox item:' prefix)", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "My Project",
        nextAction: "First step",
        reasoning: "User created project directly",
        description: "This is a custom project description",
        recommendedAction: "create-project",
        recommendedActionReasoning: "User created",
      };

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }
        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue({} as TFile);

      await fileWriter.createProject(result, "original inbox text", ["work"]);

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain("This is a custom project description");
      expect(content).not.toContain("Original inbox item:");
    });

    it("should use 'Original inbox item:' format when description is empty", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "My Project",
        nextAction: "First step",
        reasoning: "Some reasoning",
        description: "",
        recommendedAction: "create-project",
        recommendedActionReasoning: "Multi-step",
      };

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }
        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue({} as TFile);

      await fileWriter.createProject(result, "call Bob about the project", ["work"]);

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain("Original inbox item: call Bob about the project");
    });

    it("should use 'Original inbox item:' format when description is undefined", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "My Project",
        nextAction: "First step",
        reasoning: "Some reasoning",
        recommendedAction: "create-project",
        recommendedActionReasoning: "Multi-step",
      };

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }
        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue({} as TFile);

      await fileWriter.createProject(result, "inbox item text", ["work"]);

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain("Original inbox item: inbox item text");
    });
  });

  describe("addNextActionToProject", () => {
    const mockProject: FlowProject = {
      file: "project.md",
      title: "Test Project",
      tags: ["project/personal"],
      nextActions: ["Existing action"],
    };

    it("should add action to existing Next actions section", async () => {
      const mockFile = new TFile("project.md", "Test Project");
      const existingContent = `---
tags: project/personal
---

# Test Project

## Next actions
- Existing action
`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);
      (mockVault.read as jest.Mock).mockResolvedValue(existingContent);

      await fileWriter.addNextActionToProject(mockProject, "New action");

      expect(mockVault.modify).toHaveBeenCalled();
      const [, newContent] = (mockVault.modify as jest.Mock).mock.calls[0];

      expect(newContent).toContain("- [ ] New action");
      expect(newContent).toContain("- Existing action");
    });

    it("should create section if it does not exist", async () => {
      const mockFile = new TFile("project.md", "Test Project");
      const existingContent = `---
tags: project/personal
---

# Test Project

Some content here.
`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);
      (mockVault.read as jest.Mock).mockResolvedValue(existingContent);

      await fileWriter.addNextActionToProject(mockProject, "First action");

      const [, newContent] = (mockVault.modify as jest.Mock).mock.calls[0];

      expect(newContent).toContain("## Next actions");
      expect(newContent).toContain("- [ ] First action");
    });

    it("should throw error if project file not found", async () => {
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(null);

      await expect(fileWriter.addNextActionToProject(mockProject, "New action")).rejects.toThrow(
        "File not found: project.md"
      );
    });

    it("should handle empty sections correctly", async () => {
      const mockFile = new TFile("project.md", "Test Project");
      const existingContent = `## Next actions

`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);
      (mockVault.read as jest.Mock).mockResolvedValue(existingContent);

      await fileWriter.addNextActionToProject(mockProject, "New action");

      const [, newContent] = (mockVault.modify as jest.Mock).mock.calls[0];

      expect(newContent).toContain("## Next actions");
      expect(newContent).toContain("- [ ] New action");
    });

    it("should preserve section structure when adding to middle section", async () => {
      const mockFile = new TFile("project.md", "Test Project");
      const existingContent = `# Project

## Next actions
- Action 1

## Notes
Some notes here
`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);
      (mockVault.read as jest.Mock).mockResolvedValue(existingContent);

      await fileWriter.addNextActionToProject(mockProject, "New action");

      const [, newContent] = (mockVault.modify as jest.Mock).mock.calls[0];

      expect(newContent).toContain("## Next actions");
      expect(newContent).toContain("- [ ] New action");
      expect(newContent).toContain("## Notes");
      expect(newContent).toContain("Some notes here");
    });

    it("should add action with due date to project", async () => {
      const mockFile = new TFile("project.md", "Test Project");
      const existingContent = `---
tags: project/work
---

# Test Project

## Next actions

- [ ] Existing action
`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);
      (mockVault.read as jest.Mock).mockResolvedValue(existingContent);

      await fileWriter.addNextActionToProject(
        mockProject,
        "Complete impact analysis",
        [],
        [],
        "2025-11-10"
      );

      const [, newContent] = (mockVault.modify as jest.Mock).mock.calls[0];

      expect(newContent).toContain("- [ ] Complete impact analysis 📅 2025-11-10");
      expect(newContent).toContain("- [ ] Existing action");
    });
  });

  describe("updateProjectTags", () => {
    const mockProject: FlowProject = {
      file: "project.md",
      title: "Test Project",
      tags: ["project/personal"],
      nextActions: [],
    };

    it("should update project tags using processFrontMatter", async () => {
      const mockFile = new TFile("project.md", "Test Project");
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);

      let frontmatterCallback: any;
      (mockFileManager.processFrontMatter as jest.Mock).mockImplementation((file, callback) => {
        frontmatterCallback = callback;
        const mockFrontmatter = { tags: ["project/personal", "urgent"] };
        callback(mockFrontmatter);
        return Promise.resolve();
      });

      await fileWriter.updateProjectTags(mockProject, ["project/work"]);

      expect(mockFileManager.processFrontMatter).toHaveBeenCalled();
    });

    it("should preserve existing project tags", async () => {
      const mockFile = new TFile("project.md", "Test Project");
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);

      let resultTags: string[] = [];
      (mockFileManager.processFrontMatter as jest.Mock).mockImplementation((file, callback) => {
        const mockFrontmatter = {
          tags: ["project/personal", "project/health", "urgent"],
        };
        callback(mockFrontmatter);
        resultTags = mockFrontmatter.tags;
        return Promise.resolve();
      });

      await fileWriter.updateProjectTags(mockProject, ["important"]);

      expect(resultTags).toContain("project/personal");
      expect(resultTags).toContain("project/health");
    });

    it("should handle string tag format", async () => {
      const mockFile = new TFile("project.md", "Test Project");
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);

      let resultTags: string[] = [];
      (mockFileManager.processFrontMatter as jest.Mock).mockImplementation((file, callback) => {
        const mockFrontmatter = { tags: "project/personal" };
        callback(mockFrontmatter);
        resultTags = mockFrontmatter.tags;
        return Promise.resolve();
      });

      await fileWriter.updateProjectTags(mockProject, ["urgent"]);

      expect(Array.isArray(resultTags)).toBe(true);
      expect(resultTags).toContain("project/personal");
    });

    it("should throw error if project file not found", async () => {
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(null);

      await expect(fileWriter.updateProjectTags(mockProject, ["new-tag"])).rejects.toThrow(
        "File not found: project.md"
      );
    });
  });

  describe("addToPersonDiscussNext", () => {
    const mockPerson: PersonNote = {
      file: "people/John Doe.md",
      title: "John Doe",
      tags: ["person"],
    };

    it('should add item to existing "## Discuss next" section', async () => {
      const mockFile = new TFile();
      const existingContent = `---
tags:
  - person
---

# John Doe

## Discuss next
- [ ] Previous item

## Notes
Some notes here`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);
      (mockVault.read as jest.Mock).mockResolvedValue(existingContent);

      await fileWriter.addToPersonDiscussNext(mockPerson, "New discussion topic");

      const [, newContent] = (mockVault.modify as jest.Mock).mock.calls[0];

      expect(newContent).toContain("## Discuss next");
      expect(newContent).toContain("- [ ] New discussion topic");
      expect(newContent).toContain("- [ ] Previous item");
      expect(newContent).toContain("## Notes");
    });

    it('should create "## Discuss next" section if it does not exist', async () => {
      const mockFile = new TFile();
      const existingContent = `---
tags:
  - person
---

# John Doe

## Notes
Some notes here`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);
      (mockVault.read as jest.Mock).mockResolvedValue(existingContent);

      await fileWriter.addToPersonDiscussNext(mockPerson, "First discussion topic");

      const [, newContent] = (mockVault.modify as jest.Mock).mock.calls[0];

      expect(newContent).toContain("## Discuss next");
      expect(newContent).toContain("- [ ] First discussion topic");
      expect(newContent).toContain("## Notes");
    });

    it("should handle person note with no existing sections", async () => {
      const mockFile = new TFile();
      const existingContent = `---
tags:
  - person
---

# John Doe

Basic person note content.`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);
      (mockVault.read as jest.Mock).mockResolvedValue(existingContent);

      await fileWriter.addToPersonDiscussNext(mockPerson, "New topic to discuss");

      const [, newContent] = (mockVault.modify as jest.Mock).mock.calls[0];

      expect(newContent).toContain("## Discuss next");
      expect(newContent).toContain("- [ ] New topic to discuss");
      expect(newContent).toContain("Basic person note content.");
    });

    it("should throw error if person file not found", async () => {
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(null);

      await expect(fileWriter.addToPersonDiscussNext(mockPerson, "Some topic")).rejects.toThrow(
        "File not found: people/John Doe.md"
      );
    });

    it("should insert item at the beginning of the section", async () => {
      const mockFile = new TFile();
      const existingContent = `---
tags:
  - person
---

# John Doe

## Discuss next

- [ ] Existing item 1
- [ ] Existing item 2

## Notes
Some notes here`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);
      (mockVault.read as jest.Mock).mockResolvedValue(existingContent);

      await fileWriter.addToPersonDiscussNext(mockPerson, "Urgent new topic");

      const [, newContent] = (mockVault.modify as jest.Mock).mock.calls[0];

      // Check that the new item appears before existing items
      const newTopicIndex = newContent.indexOf("- [ ] Urgent new topic");
      const existingItem1Index = newContent.indexOf("- [ ] Existing item 1");

      expect(newTopicIndex).toBeLessThan(existingItem1Index);
      expect(newContent).toContain("- [ ] Urgent new topic");
      expect(newContent).toContain("- [ ] Existing item 1");
      expect(newContent).toContain("- [ ] Existing item 2");
    });

    it("should write the due date on the discussion item", async () => {
      const mockFile = new TFile();
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);
      (mockVault.read as jest.Mock).mockResolvedValue("# John Doe\n\n## Discuss next\n");

      await fileWriter.addToPersonDiscussNext(mockPerson, "Agree budget", "2026-12-15");

      const [, newContent] = (mockVault.modify as jest.Mock).mock.calls[0];
      expect(newContent).toContain("- [ ] Agree budget 📅 2026-12-15");
    });
  });

  describe("addToPersonNote", () => {
    const mockPerson: PersonNote = {
      file: "people/Sarah Johnson.md",
      title: "Sarah Johnson",
      tags: ["person"],
    };

    it("should add action with due date to person note", async () => {
      const existingContent = `# Sarah Johnson

## Actions

- [ ] Existing action
`;

      class MockTFile extends TFile {}
      const mockFile = new MockTFile();
      mockFile.path = "people/Sarah Johnson.md";

      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);
      (mockVault.read as jest.Mock).mockResolvedValue(existingContent);

      const item: EditableItem = {
        original: "Follow up with Sarah",
        isAIProcessed: true,
        selectedAction: "person",
        selectedPerson: mockPerson,
        selectedSpheres: ["work"],
        editedName: "Follow up about Q4 planning",
        dueDate: "2025-11-02",
      };

      await fileWriter.addToPersonNote(item);

      const expectedContent = expect.stringContaining(
        "- [ ] Follow up about Q4 planning 📅 2025-11-02"
      );
      expect(mockVault.modify).toHaveBeenCalledWith(mockFile, expectedContent);
    });
  });

  describe("mark as done functionality", () => {
    it("creates completed actions with completion date in next actions file", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "next-action",
        nextAction: "Call dentist",
        reasoning: "Need to schedule appointment",
        recommendedAction: "next-actions-file",
        recommendedActionReasoning: "Single action",
      };

      await fileWriter.addToNextActionsFile(["Call dentist"], ["personal"], [false], [true]);

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toMatch(/- \[x\] Call dentist #sphere\/personal ✅ \d{4}-\d{2}-\d{2}/);
    });

    it("creates completed actions with completion date in new projects", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Website redesign complete",
        nextAction: "Review mockups",
        reasoning: "Multi-step project",
        recommendedAction: "create-project",
        recommendedActionReasoning: "Multiple steps needed",
      };

      const file = await fileWriter.createProject(
        result,
        "Redesign website",
        ["work"],
        [false],
        undefined,
        [true]
      );

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toMatch(/- \[x\] Review mockups ✅ \d{4}-\d{2}-\d{2}/);
    });

    it("creates completed actions when adding to existing project", async () => {
      const project: FlowProject = {
        file: "Projects/Test.md",
        title: "Test Project",
        tags: ["project/work"],
        nextActions: [],
      };

      const existingContent = `---
tags:
  - project/work
---

# Test Project

## Next actions

- [ ] Existing action
`;

      class MockTFile extends TFile {}
      const mockFile = new MockTFile();
      mockFile.path = "Projects/Test.md";

      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);
      (mockVault.read as jest.Mock).mockResolvedValue(existingContent);

      await fileWriter.addNextActionToProject(project, ["New completed action"], [false], [true]);

      expect(mockVault.modify).toHaveBeenCalled();
      const [, newContent] = (mockVault.modify as jest.Mock).mock.calls[0];
      expect(newContent).toMatch(/- \[x\] New completed action ✅ \d{4}-\d{2}-\d{2}/);
      expect(newContent).toContain("- [ ] Existing action");
    });

    it("prioritizes markAsDone over waitingFor", async () => {
      await fileWriter.addToNextActionsFile(
        ["Important task"],
        ["work"],
        [true], // waitingFor
        [true] // markAsDone - this should take precedence
      );

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toMatch(/- \[x\] Important task #sphere\/work ✅ \d{4}-\d{2}-\d{2}/);
      expect(content).not.toContain("- [w]");
    });

    it("handles mixed completion states in multiple actions", async () => {
      await fileWriter.addToNextActionsFile(
        ["Done task", "Waiting task", "Regular task"],
        ["work"],
        [false, true, false], // waitingFor
        [true, false, false] // markAsDone
      );

      // Each action creates a separate call (3 total)
      expect(mockVault.create).toHaveBeenCalledTimes(3);

      // Check first call - done task
      const [, content1] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content1).toMatch(/- \[x\] Done task #sphere\/work ✅ \d{4}-\d{2}-\d{2}/);

      // Check second call (actually calls modify since file now exists after first create)
      // But in the mock, we're always creating, so check the pattern
      const allCalls = (mockVault.create as jest.Mock).mock.calls;
      const allContent = allCalls.map((call: any[]) => call[1]).join("\n");

      expect(allContent).toMatch(/- \[x\] Done task #sphere\/work ✅ \d{4}-\d{2}-\d{2}/);
      expect(allContent).toContain("- [w] Waiting task");
      expect(allContent).toContain("- [ ] Regular task");
    });
  });

  describe("mark as done with the Tasks plugin enabled", () => {
    let toggle: jest.Mock;

    beforeEach(() => {
      toggle = jest.fn();
      (mockApp as any).plugins = {
        plugins: { "obsidian-tasks-plugin": { apiV1: { executeToggleTaskDoneCommand: toggle } } },
      };
    });

    it("writes the lines Tasks returns for a completed action in the next actions file", async () => {
      toggle.mockReturnValue(
        "- [ ] Pay rent 📅 2027-01-01 🔁 every month #sphere/personal\n" +
          "- [x] Pay rent 📅 2026-12-01 🔁 every month #sphere/personal ✅ 2026-12-04"
      );

      await fileWriter.addToNextActionsFile(
        ["Pay rent 📅 2026-12-01 🔁 every month"],
        ["personal"],
        [false],
        [true]
      );

      expect(toggle).toHaveBeenCalledWith(
        "- [ ] Pay rent 📅 2026-12-01 🔁 every month #sphere/personal",
        "Next actions.md"
      );
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toBe(
        "- [ ] Pay rent 📅 2027-01-01 🔁 every month #sphere/personal\n" +
          "- [x] Pay rent 📅 2026-12-01 🔁 every month #sphere/personal ✅ 2026-12-04\n"
      );
    });

    it("writes nothing to the next actions file when Tasks deletes the completed action", async () => {
      toggle.mockReturnValue("");

      await fileWriter.addToNextActionsFile(["Take out the bins 🏁 delete"], [], [false], [true]);

      expect(mockVault.create).not.toHaveBeenCalled();
      expect(mockVault.modify).not.toHaveBeenCalled();
    });

    it("completes actions in a new project through Tasks with the project's path", async () => {
      toggle.mockImplementation(
        (line: string) => line.replace("[ ]", "[x]") + " 🏁 keep ✅ 2026-12-04"
      );
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Garden tidied",
        nextActions: ["Buy compost", "Plan beds"],
        nextAction: "Buy compost",
        reasoning: "Multi-step project",
        recommendedAction: "create-project",
        recommendedActionReasoning: "Multiple steps needed",
      };

      await fileWriter.createProject(result, "Tidy garden", ["personal"], [], undefined, [
        true,
        false,
      ]);

      expect(toggle).toHaveBeenCalledTimes(1);
      expect(toggle).toHaveBeenCalledWith("- [ ] Buy compost", "Projects/Garden tidied.md");
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain("- [x] Buy compost 🏁 keep ✅ 2026-12-04\n- [ ] Plan beds\n");
    });

    it("completes an action added to an existing project through Tasks with the project's path", async () => {
      toggle.mockReturnValue("");
      const project: FlowProject = {
        file: "Projects/Test.md",
        title: "Test Project",
        tags: ["project/work"],
        nextActions: [],
      };
      class MockTFile extends TFile {}
      const mockFile = new MockTFile();
      mockFile.path = "Projects/Test.md";
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);
      (mockVault.read as jest.Mock).mockResolvedValue(
        "# Test Project\n\n## Next actions\n\n- [ ] Existing action\n"
      );

      await fileWriter.addNextActionToProject(project, ["Send invoice 🏁 delete"], [false], [true]);

      expect(toggle).toHaveBeenCalledWith("- [ ] Send invoice 🏁 delete", "Projects/Test.md");
      const [, newContent] = (mockVault.modify as jest.Mock).mock.calls[0];
      expect(newContent).toBe("# Test Project\n\n## Next actions\n\n- [ ] Existing action\n");
    });
  });

  describe("due date support for next actions", () => {
    it("should write next action with due date to next actions file", async () => {
      await fileWriter.addToNextActionsFile(
        ["Call dentist for appointment"],
        ["personal"],
        [false],
        [false],
        "2025-11-15"
      );

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toBe("- [ ] Call dentist for appointment 📅 2025-11-15 #sphere/personal\n");
    });

    it("should write waiting-for action with due date to next actions file", async () => {
      await fileWriter.addToNextActionsFile(
        ["Wait for Sarah's feedback"],
        ["work"],
        [true],
        [false],
        "2025-11-01"
      );

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toBe("- [w] Wait for Sarah's feedback 📅 2025-11-01 #sphere/work\n");
    });

    it("should write next action without due date when dueDate is undefined", async () => {
      await fileWriter.addToNextActionsFile(
        ["Call dentist for appointment"],
        ["personal"],
        [false],
        [false],
        undefined
      );

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toBe("- [ ] Call dentist for appointment #sphere/personal\n");
    });

    it("should write completed action with due date showing both completion emoji and due date", async () => {
      await fileWriter.addToNextActionsFile(
        ["Call dentist for appointment"],
        ["personal"],
        [false],
        [true],
        "2025-11-15"
      );

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toMatch(
        /- \[x\] Call dentist for appointment 📅 2025-11-15 #sphere\/personal ✅ \d{4}-\d{2}-\d{2}\n/
      );
    });
  });

  describe("addToSomedayFile", () => {
    it("should add item without due date to someday file", async () => {
      await fileWriter.addToSomedayFile("Learn Spanish", ["personal"]);

      expect(mockVault.create).toHaveBeenCalled();
      const [filePath, content] = (mockVault.create as jest.Mock).mock.calls[0];

      expect(filePath).toBe("Someday.md");
      expect(content).toBe("- [ ] Learn Spanish #sphere/personal\n");
    });

    it("should create parent folder when someday file is in a subfolder", async () => {
      const nestedSettings = {
        ...mockSettings,
        somedayFilePath: "GTD/Someday.md",
      };
      const nestedFileWriter = new FileWriter(mockApp as App, nestedSettings);

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "GTD") {
          return null; // folder doesn't exist
        }
        return null;
      });
      (mockVault.getMarkdownFiles as jest.Mock).mockReturnValue([]);
      (mockVault.createFolder as jest.Mock).mockResolvedValue(undefined);
      (mockVault.create as jest.Mock).mockResolvedValue(new TFile("GTD/Someday.md", "Someday"));

      await nestedFileWriter.addToSomedayFile("Learn Spanish", ["personal"]);

      expect(mockVault.createFolder).toHaveBeenCalledWith("GTD");
      expect(mockVault.create).toHaveBeenCalledWith(
        "GTD/Someday.md",
        "- [ ] Learn Spanish #sphere/personal\n"
      );
    });

    it("should add item with due date to someday file", async () => {
      await fileWriter.addToSomedayFile("Learn Spanish", ["personal"], "2026-01-12");

      expect(mockVault.create).toHaveBeenCalled();
      const [filePath, content] = (mockVault.create as jest.Mock).mock.calls[0];

      expect(filePath).toBe("Someday.md");
      expect(content).toBe("- [ ] Learn Spanish 📅 2026-01-12 #sphere/personal\n");
    });

    it("should add item with due date but no spheres", async () => {
      await fileWriter.addToSomedayFile("Write a book", [], "2025-06-01");

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];

      expect(content).toBe("- [ ] Write a book 📅 2025-06-01\n");
    });

    it("should add item without due date or spheres", async () => {
      await fileWriter.addToSomedayFile("Start a podcast");

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];

      expect(content).toBe("- [ ] Start a podcast\n");
    });

    it("should add item with due date and multiple spheres", async () => {
      await fileWriter.addToSomedayFile(
        "Organize team retreat",
        ["work", "personal"],
        "2026-03-15"
      );

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];

      expect(content).toBe(
        "- [ ] Organize team retreat 📅 2026-03-15 #sphere/work #sphere/personal\n"
      );
    });

    it("should append to existing someday file", async () => {
      const mockFile = new TFile();
      const existingContent = `- [ ] Learn French #sphere/personal
- [ ] Write book #sphere/personal
`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);
      (mockVault.read as jest.Mock).mockResolvedValue(existingContent);

      await fileWriter.addToSomedayFile("Learn Spanish", ["personal"], "2026-01-12");

      expect(mockVault.modify).toHaveBeenCalled();
      const [, newContent] = (mockVault.modify as jest.Mock).mock.calls[0];

      expect(newContent).toContain("- [ ] Learn French #sphere/personal");
      expect(newContent).toContain("- [ ] Write book #sphere/personal");
      expect(newContent).toContain("- [ ] Learn Spanish 📅 2026-01-12 #sphere/personal");
    });

    it("should add multiple items to someday file", async () => {
      await fileWriter.addToSomedayFile(
        ["Learn Spanish", "Write a book", "Start a podcast"],
        ["personal"],
        "2026-01-12"
      );

      expect(mockVault.create).toHaveBeenCalledTimes(3);

      const allCalls = (mockVault.create as jest.Mock).mock.calls;
      expect(allCalls[0][1]).toBe("- [ ] Learn Spanish 📅 2026-01-12 #sphere/personal\n");
      expect(allCalls[1][1]).toBe("- [ ] Write a book 📅 2026-01-12 #sphere/personal\n");
      expect(allCalls[2][1]).toBe("- [ ] Start a podcast 📅 2026-01-12 #sphere/personal\n");
    });

    it("should add multiple items without due date", async () => {
      await fileWriter.addToSomedayFile(["Learn Spanish", "Write a book"], ["personal"]);

      expect(mockVault.create).toHaveBeenCalledTimes(2);

      const allCalls = (mockVault.create as jest.Mock).mock.calls;
      expect(allCalls[0][1]).toBe("- [ ] Learn Spanish #sphere/personal\n");
      expect(allCalls[1][1]).toBe("- [ ] Write a book #sphere/personal\n");
    });
  });

  describe("source note link support", () => {
    it("should add next action with source link to next actions file", async () => {
      await fileWriter.addToNextActionsFile(
        ["Call dentist for appointment"],
        ["personal"],
        [false],
        [false],
        undefined,
        "[[meeting-notes|source]]"
      );

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toBe(
        "- [ ] Call dentist for appointment ([[meeting-notes|source]]) #sphere/personal\n"
      );
    });

    it("should add next action with source link and due date to next actions file", async () => {
      await fileWriter.addToNextActionsFile(
        ["Call dentist for appointment"],
        ["personal"],
        [false],
        [false],
        "2025-11-15",
        "[[meeting-notes|source]]"
      );

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toBe(
        "- [ ] Call dentist for appointment 📅 2025-11-15 ([[meeting-notes|source]]) #sphere/personal\n"
      );
    });

    it("should add someday item with source link", async () => {
      await fileWriter.addToSomedayFile(
        "Learn Spanish",
        ["personal"],
        undefined,
        "[[language-learning-ideas|source]]"
      );

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toBe(
        "- [ ] Learn Spanish ([[language-learning-ideas|source]]) #sphere/personal\n"
      );
    });

    it("should add someday item with source link and due date", async () => {
      await fileWriter.addToSomedayFile(
        "Learn Spanish",
        ["personal"],
        "2026-01-12",
        "[[language-learning-ideas|source]]"
      );

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toBe(
        "- [ ] Learn Spanish 📅 2026-01-12 ([[language-learning-ideas|source]]) #sphere/personal\n"
      );
    });

    it("should create project with source link in description", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Website Redesign Complete",
        nextAction: "Meet with designer",
        reasoning: "Multi-step project",
        recommendedAction: "create-project",
        recommendedActionReasoning: "Complex project",
      };

      const mockFile = new TFile("Website-Redesign-Complete.md", "Website Redesign Complete");
      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") {
          return {};
        }
        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue(mockFile);

      await fileWriter.createProject(
        result,
        "redesign website",
        ["work"],
        [],
        undefined,
        [],
        undefined,
        "[[project-brief|source]]"
      );

      expect(mockVault.create).toHaveBeenCalled();
      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];

      // Source link should appear in the description
      expect(content).toContain("Original inbox item: redesign website ([[project-brief|source]])");
    });
  });

  describe("updateProjectPriority", () => {
    const mockProject: FlowProject = {
      file: "Projects/test-project.md",
      title: "Test Project",
      tags: ["project/work"],
      priority: 2,
      nextActions: [],
    };

    it("should update project priority using processFrontMatter", async () => {
      const mockFile = new TFile("Projects/test-project.md", "Test Project");
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);

      let updatedPriority: number | undefined;
      (mockFileManager.processFrontMatter as jest.Mock).mockImplementation((file, callback) => {
        const mockFrontmatter = { priority: 2, tags: ["project/work"], status: "live" };
        callback(mockFrontmatter);
        updatedPriority = mockFrontmatter.priority;
        return Promise.resolve();
      });

      await fileWriter.updateProjectPriority(mockProject, 1);

      expect(mockFileManager.processFrontMatter).toHaveBeenCalledWith(
        mockFile,
        expect.any(Function)
      );
      expect(updatedPriority).toBe(1);
    });

    it("should throw error if project file not found", async () => {
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(null);

      await expect(fileWriter.updateProjectPriority(mockProject, 3)).rejects.toThrow(
        "File not found: Projects/test-project.md"
      );
    });

    it("should handle priority values 1-5", async () => {
      const mockFile = new TFile("Projects/test-project.md", "Test Project");
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(mockFile);

      const priorities: number[] = [];
      (mockFileManager.processFrontMatter as jest.Mock).mockImplementation((file, callback) => {
        const mockFrontmatter = { priority: 2 };
        callback(mockFrontmatter);
        priorities.push(mockFrontmatter.priority);
        return Promise.resolve();
      });

      await fileWriter.updateProjectPriority(mockProject, 1);
      await fileWriter.updateProjectPriority(mockProject, 5);

      expect(priorities).toEqual([1, 5]);
    });
  });

  describe("Templater integration", () => {
    it("should call Templater to process file when Templater is installed", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Templater Project",
        nextAction: "First step",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      const templateFile = new TFile("Templates/Project.md", "Project template");
      const templateContent = `---
creation-date: <% tp.date.now("YYYY-MM-DDTHH:mm:00") %>
priority: {{ priority }}
tags:
  - {{ sphere }}
status: live
---

# Description

{{ description }}

## Next actions
`;

      const createdFile = new TFile("Projects/Templater Project.md", "Templater Project");
      const mockOverwriteFileCommands = jest.fn().mockResolvedValue(undefined);

      (mockApp as any).plugins = {
        plugins: {
          "templater-obsidian": {
            templater: {
              overwrite_file_commands: mockOverwriteFileCommands,
            },
          },
        },
      };

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") return {};
        if (path === "Templates/Project.md") return templateFile;
        return null;
      });
      (mockVault.read as jest.Mock).mockResolvedValue(templateContent);
      (mockVault.create as jest.Mock).mockResolvedValue(createdFile);

      await fileWriter.createProject(result, "test");

      expect(mockOverwriteFileCommands).toHaveBeenCalledWith(createdFile);
    });

    it("should preserve Templater syntax in file content when Templater is not installed", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Test Project",
        nextAction: "First step",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      const templateFile = new TFile("Templates/Project.md", "Project template");
      const templateContent = `---
creation-date: <% tp.date.now("YYYY-MM-DDTHH:mm:00") %>
priority: {{ priority }}
tags:
  - {{ sphere }}
status: live
---

# Description

{{ description }}

## Next actions
`;

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") return {};
        if (path === "Templates/Project.md") return templateFile;
        return null;
      });
      (mockVault.read as jest.Mock).mockResolvedValue(templateContent);
      (mockVault.create as jest.Mock).mockResolvedValue(new TFile("test.md", "test"));

      await fileWriter.createProject(result, "test");

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain('<% tp.date.now("YYYY-MM-DDTHH:mm:00") %>');
    });

    it("should handle Templater processing errors gracefully", async () => {
      const result: GTDProcessingResult = {
        isActionable: true,
        category: "project",
        projectOutcome: "Test Project",
        nextAction: "First step",
        reasoning: "Test",
        suggestedProjects: [],
        recommendedAction: "create-project",
        recommendedActionReasoning: "Test",
      };

      const createdFile = new TFile("Projects/Test Project.md", "Test Project");

      (mockApp as any).plugins = {
        plugins: {
          "templater-obsidian": {
            templater: {
              overwrite_file_commands: jest.fn().mockRejectedValue(new Error("Templater error")),
            },
          },
        },
      };

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") return {};
        return null;
      });
      (mockVault.create as jest.Mock).mockResolvedValue(createdFile);

      const consoleSpy = jest.spyOn(console, "warn").mockImplementation();
      const file = await fileWriter.createProject(result, "test");
      expect(file).toBe(createdFile);
      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });
  });

  describe("race condition handling", () => {
    it("should handle file creation race condition when adding multiple actions", async () => {
      let createCallCount = 0;
      let getAbstractFileCallCount = 0;
      const mockFile = new TFile("Next actions.md", "Next actions");

      // Simulate race condition:
      // 1. First appendToFile: getAbstractFileByPath returns null, create succeeds
      // 2. Second appendToFile: getAbstractFileByPath still returns null (cache not updated),
      //    but create fails with "already exists"
      //    Then the retry getAbstractFileByPath returns the file
      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Next actions.md") {
          getAbstractFileCallCount++;
          // First call: returns null (file doesn't exist yet)
          // Second call: returns null (cache not updated - this triggers race condition)
          // Third call (in catch block): returns the file
          if (getAbstractFileCallCount <= 2) {
            return null;
          }
          return mockFile;
        }
        return null;
      });

      (mockVault.create as jest.Mock).mockImplementation(() => {
        createCallCount++;
        if (createCallCount === 1) {
          // First call succeeds
          return Promise.resolve(mockFile);
        } else {
          // Second call fails with "already exists" error
          throw new Error("File already exists.");
        }
      });

      (mockVault.read as jest.Mock).mockResolvedValue("- [ ] First action #sphere/personal\n");
      (mockVault.modify as jest.Mock).mockResolvedValue(undefined);

      // Add multiple actions - this triggers the race condition
      await fileWriter.addToNextActionsFile(
        ["First action", "Second action"],
        ["personal"],
        [false, false],
        [false, false]
      );

      // First action should create the file
      expect(mockVault.create).toHaveBeenCalledTimes(2); // Called twice, second one fails
      // Second action should modify instead of create (after catching the error)
      expect(mockVault.modify).toHaveBeenCalledTimes(1);
      expect(mockVault.modify).toHaveBeenCalledWith(
        mockFile,
        expect.stringContaining("Second action")
      );
    });

    it("should re-throw non-existence errors from vault.create", async () => {
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(null);
      (mockVault.create as jest.Mock).mockRejectedValue(new Error("Some other error"));

      await expect(
        fileWriter.addToNextActionsFile(["Test action"], ["personal"], [false], [false])
      ).rejects.toThrow("Some other error");
    });
  });

  describe("case-insensitive file matching", () => {
    it("should find and append to file with different case than settings", async () => {
      // Simulate: settings say "Next actions.md" (lowercase 'a'), but file is "Next Actions.md" (capital 'A')
      const mockFile = new TFile("Next Actions.md", "Next Actions");

      // Mock getAbstractFileByPath to return null for exact match (case mismatch)
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(null);

      // Mock getMarkdownFiles to return the file with actual casing
      (mockVault.getMarkdownFiles as jest.Mock).mockReturnValue([mockFile]);

      (mockVault.read as jest.Mock).mockResolvedValue("- [ ] Existing action #sphere/work\n");
      (mockVault.modify as jest.Mock).mockResolvedValue(undefined);

      // Try to add to "Next actions.md" (lowercase 'a') when file is "Next Actions.md" (capital 'A')
      await fileWriter.addToNextActionsFile(["New action"], ["personal"], [false], [false]);

      // Should find the file with case-insensitive matching and modify it
      expect(mockVault.modify).toHaveBeenCalledWith(
        mockFile,
        expect.stringContaining("New action")
      );
      expect(mockVault.modify).toHaveBeenCalledWith(
        mockFile,
        expect.stringContaining("Existing action")
      );
    });

    it("should handle case mismatch for someday file", async () => {
      // Settings say "Someday.md" but file is "someday.md"
      const mockFile = new TFile("someday.md", "someday");

      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(null);
      (mockVault.getMarkdownFiles as jest.Mock).mockReturnValue([mockFile]);
      (mockVault.read as jest.Mock).mockResolvedValue("- [ ] Existing someday item\n");
      (mockVault.modify as jest.Mock).mockResolvedValue(undefined);

      await fileWriter.addToSomedayFile(["New someday item"], ["work"]);

      expect(mockVault.modify).toHaveBeenCalledWith(
        mockFile,
        expect.stringContaining("New someday item")
      );
    });

    it("should create file with settings casing if no case-insensitive match exists", async () => {
      const mockFile = new TFile("Next actions.md", "Next actions");

      // No existing file with any casing
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(null);
      (mockVault.getMarkdownFiles as jest.Mock).mockReturnValue([]);
      (mockVault.create as jest.Mock).mockResolvedValue(mockFile);

      await fileWriter.addToNextActionsFile(["First action"], ["personal"], [false], [false]);

      // Should create new file with the exact path from settings
      expect(mockVault.create).toHaveBeenCalledWith(
        "Next actions.md",
        expect.stringContaining("First action")
      );
    });

    it("should handle race condition with case mismatch", async () => {
      // Simulate: settings say "Next actions.md", actual file is "Next Actions.md"
      // Race condition: file created between our checks
      const mockFile = new TFile("Next Actions.md", "Next Actions");

      // First call to getMarkdownFiles: returns empty (file doesn't exist yet)
      // Second call (in catch block): returns the file
      let getMarkdownFilesCallCount = 0;
      (mockVault.getMarkdownFiles as jest.Mock).mockImplementation(() => {
        getMarkdownFilesCallCount++;
        if (getMarkdownFilesCallCount === 1) {
          return [];
        }
        return [mockFile];
      });

      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(null);
      (mockVault.create as jest.Mock).mockRejectedValue(new Error("File already exists."));
      (mockVault.read as jest.Mock).mockResolvedValue("");
      (mockVault.modify as jest.Mock).mockResolvedValue(undefined);

      await fileWriter.addToNextActionsFile(["Test action"], ["personal"], [false], [false]);

      // Should handle the race condition and modify the file
      expect(mockVault.modify).toHaveBeenCalledWith(
        mockFile,
        expect.stringContaining("Test action")
      );
    });
  });

  describe("createPerson", () => {
    it("should create person with empty Discuss next section when discussion item is empty", async () => {
      const mockFile = new TFile("People/John Doe.md", "John Doe");
      let fileCreated = false;

      // Mock: template doesn't exist, but after create() the file exists
      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Templates/Person.md") return null; // no template
        if (path === "People/John Doe.md" && fileCreated) return mockFile;
        return null;
      });
      (mockVault.getMarkdownFiles as jest.Mock).mockReturnValue([]);
      (mockVault.create as jest.Mock).mockImplementation(async () => {
        fileCreated = true;
        return mockFile;
      });
      (mockVault.read as jest.Mock).mockResolvedValue(`---
creation-date: 2025-01-01T12:00:00
tags:
  - person
---

## Discuss next

## Notes
`);

      // Create person with empty discussion item
      await fileWriter.createPerson("John Doe", "");

      // Should only create the file once (no modify call for adding discussion item)
      expect(mockVault.create).toHaveBeenCalledTimes(1);
      expect(mockVault.modify).not.toHaveBeenCalled();
    });

    it("should add discussion item when provided", async () => {
      const mockFile = new TFile("People/Jane Smith.md", "Jane Smith");
      let fileCreated = false;

      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Templates/Person.md") return null; // no template
        if (path === "People/Jane Smith.md" && fileCreated) return mockFile;
        return null;
      });
      (mockVault.getMarkdownFiles as jest.Mock).mockReturnValue([]);
      (mockVault.create as jest.Mock).mockImplementation(async () => {
        fileCreated = true;
        return mockFile;
      });
      (mockVault.read as jest.Mock).mockResolvedValue(`---
creation-date: 2025-01-01T12:00:00
tags:
  - person
---

## Discuss next

## Notes
`);

      // Create person with a discussion item and a due date
      await fileWriter.createPerson("Jane Smith", "Talk about the project", "2026-12-15");

      // Should create file then modify to add the discussion item
      expect(mockVault.create).toHaveBeenCalledTimes(1);
      expect(mockVault.modify).toHaveBeenCalledTimes(1);

      const [, modifiedContent] = (mockVault.modify as jest.Mock).mock.calls[0];
      expect(modifiedContent).toContain("- [ ] Talk about the project 📅 2026-12-15");
    });
  });

  describe("created date on new actions", () => {
    const project: FlowProject = {
      file: "Projects/Test.md",
      title: "Test",
      tags: ["project/work"],
    };
    const person: PersonNote = {
      file: "People/Sam.md",
      title: "Sam",
      tags: ["person"],
    };
    const projectResult: GTDProcessingResult = {
      isActionable: true,
      category: "project",
      projectOutcome: "Garden replanted",
      nextAction: "Buy compost",
      reasoning: "Multi-step project",
      nextActions: ["Buy compost", "Ask Sam about seeds"],
      suggestedProjects: [],
      recommendedAction: "create-project",
      recommendedActionReasoning: "Multi-step project",
    };

    let writer: FileWriter;

    beforeEach(() => {
      // 23:30 local time, so a UTC date would be wrong in any time zone ahead of UTC
      jest.useFakeTimers().setSystemTime(new Date(2026, 11, 8, 23, 30));
      writer = new FileWriter(mockApp as App, { ...mockSettings, addCreatedDate: true });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it("adds today's local date before the due date in the next actions file", async () => {
      await writer.addToNextActionsFile(
        ["Call dentist", "Wait for quote"],
        ["personal"],
        [false, true],
        [false, false],
        "2026-12-20",
        "[[note|source]]"
      );

      const calls = (mockVault.create as jest.Mock).mock.calls;
      expect(calls[0][1]).toBe(
        "- [ ] Call dentist ➕ 2026-12-08 📅 2026-12-20 ([[note|source]]) #sphere/personal\n"
      );
      expect(calls[1][1]).toBe(
        "- [w] Wait for quote ➕ 2026-12-08 📅 2026-12-20 ([[note|source]]) #sphere/personal\n"
      );
    });

    it("leaves the created date off actions written already done", async () => {
      await writer.addToNextActionsFile(["Call dentist"], [], [false], [true]);

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toBe("- [x] Call dentist ✅ 2026-12-08\n");
    });

    it("adds no created date when the setting is off", async () => {
      await fileWriter.addToNextActionsFile(["Call dentist"], [], [false], [false]);

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toBe("- [ ] Call dentist\n");
    });

    it("adds the created date to actions added to an existing project", async () => {
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(new TFile());
      (mockVault.read as jest.Mock).mockResolvedValue("# Test\n\n## Next actions\n");

      await writer.addNextActionToProject(project, ["Buy compost", "Book skip"], [], [false, true]);

      const [, content] = (mockVault.modify as jest.Mock).mock.calls[0];
      expect(content).toMatch(/^- \[ \] Buy compost ➕ 2026-12-08$/m);
      expect(content).toContain("- [x] Book skip ✅ 2026-12-08");
      expect(content).not.toContain("Book skip ➕");
    });

    it("adds the created date to a new project's actions without a template", async () => {
      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) =>
        path === "Projects" ? {} : null
      );
      (mockVault.create as jest.Mock).mockResolvedValue(new TFile());

      await writer.createProject(projectResult, "garden", ["personal"], [false, true]);

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain("- [ ] Buy compost ➕ 2026-12-08\n");
      expect(content).toContain("- [w] Ask Sam about seeds ➕ 2026-12-08\n");
    });

    it("adds the created date to a new project's actions from a template", async () => {
      const template = new TFile("Templates/Project.md", "Project");
      (mockVault.getAbstractFileByPath as jest.Mock).mockImplementation((path: string) => {
        if (path === "Projects") return {};
        if (path === "Templates/Project.md") return template;
        return null;
      });
      (mockVault.read as jest.Mock).mockResolvedValue("# {{ description }}\n\n## Next actions\n");
      (mockVault.create as jest.Mock).mockResolvedValue(new TFile());

      await writer.createProject(
        projectResult,
        "garden",
        ["personal"],
        [],
        undefined,
        [],
        "2027-03-01"
      );

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toContain("- [ ] Buy compost ➕ 2026-12-08 📅 2027-03-01\n");
      expect(content).toContain("- [ ] Ask Sam about seeds ➕ 2026-12-08 📅 2027-03-01\n");
    });

    it("adds the created date to someday items", async () => {
      await writer.addToSomedayFile(["Learn Welsh"], ["personal"], "2027-01-01");

      const [, content] = (mockVault.create as jest.Mock).mock.calls[0];
      expect(content).toBe("- [ ] Learn Welsh ➕ 2026-12-08 📅 2027-01-01 #sphere/personal\n");
    });

    it("adds the created date to items for a person", async () => {
      (mockVault.getAbstractFileByPath as jest.Mock).mockReturnValue(new TFile());
      (mockVault.read as jest.Mock).mockResolvedValue("# Sam\n\n## Discuss next\n\n## Actions\n");

      await writer.addToPersonDiscussNext(person, "Agree budget", "2026-12-15");
      await writer.addToPersonNote({
        original: "Chase Sam",
        isAIProcessed: false,
        selectedAction: "person",
        selectedPerson: person,
        selectedSpheres: [],
        editedName: "Chase Sam about the invoice",
      });

      const calls = (mockVault.modify as jest.Mock).mock.calls;
      expect(calls[0][1]).toMatch(/^- \[ \] Agree budget ➕ 2026-12-08 📅 2026-12-15$/m);
      expect(calls[1][1]).toMatch(/^- \[ \] Chase Sam about the invoice ➕ 2026-12-08$/m);
    });
  });
});
