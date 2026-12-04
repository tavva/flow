// tests/focus-view.test.ts
import { FocusView, FOCUS_VIEW_TYPE } from "../src/focus-view";
import { formatLocalDate } from "../src/local-date";
import { ExternalFocusItem, FocusItem } from "../src/types";
import { WorkspaceLeaf, MarkdownRenderer, Notice } from "obsidian";

jest.mock("obsidian");

// Mock focus persistence
let mockFocusItems: FocusItem[] = [];
jest.mock("../src/focus-persistence", () => ({
  updateFocusItems: jest.fn(async (vault, update, path) => {
    const persistence = require("../src/focus-persistence");
    const items = await update(await persistence.loadFocusItems(vault, path));
    await persistence.saveFocusItems(vault, items, path);
    return items;
  }),
  loadFocusItems: jest.fn(() => Promise.resolve(JSON.parse(JSON.stringify(mockFocusItems)))),
  saveFocusItems: jest.fn((vault, items) => {
    mockFocusItems = items;
    return Promise.resolve();
  }),
  parseFocusItems: jest.requireActual("../src/focus-persistence").parseFocusItems,
}));

import {
  loadFocusItems as mockLoadFocusItems,
  saveFocusItems as mockSaveFocusItems,
} from "../src/focus-persistence";

describe("FocusView", () => {
  let view: FocusView;
  let mockLeaf: any;
  let mockApp: any;
  let mockSettings: any;
  let mockSaveSettings: jest.Mock;

  beforeEach(() => {
    // Reset mock focus items
    mockFocusItems = [];
    (mockSaveFocusItems as jest.Mock).mockClear();

    mockSettings = {
      focusAutoClearTime: "03:00",
      focusArchiveFile: "Focus Archive.md",
      lastFocusClearTimestamp: 0,
      lastFocusArchiveSucceeded: false,
      focusClearedNotificationDismissed: false,
    };
    mockApp = {
      vault: {
        getAbstractFileByPath: jest.fn(),
        read: jest.fn(),
        modify: jest.fn(),
        getMarkdownFiles: jest.fn().mockReturnValue([]),
      },
      workspace: {
        getLeaf: jest.fn(),
        getLeavesOfType: jest.fn().mockReturnValue([]),
        trigger: jest.fn(),
      },
      metadataCache: {
        on: jest.fn(),
        offref: jest.fn(),
        getFileCache: jest.fn(),
      },
    };
    mockLeaf = {
      view: null,
      getRoot: jest.fn().mockReturnValue({
        app: mockApp,
      }),
    } as any;
    mockSaveSettings = jest.fn();

    view = new FocusView(mockLeaf, mockSettings, mockSaveSettings);
    (view as any).app = mockApp;
    // Re-initialize scanner with mocked app
    (view as any).scanner = {
      scanProjects: jest.fn().mockResolvedValue([]),
    };
  });

  it("should have correct view type", () => {
    expect(view.getViewType()).toBe(FOCUS_VIEW_TYPE);
  });

  it("loads and saves the configured focus file after the setting changes", async () => {
    mockSettings.focusFilePath = "GTD/Focus.md";
    await (view as any).loadFocus();
    expect(mockLoadFocusItems).toHaveBeenLastCalledWith(mockApp.vault, "GTD/Focus.md");
    await (view as any).updateFocus((items: FocusItem[]) => items);
    expect(mockSaveFocusItems).toHaveBeenLastCalledWith(mockApp.vault, [], "GTD/Focus.md");

    mockSettings.focusFilePath = "Other/Focus.md";
    await (view as any).loadFocus();
    expect(mockLoadFocusItems).toHaveBeenLastCalledWith(mockApp.vault, "Other/Focus.md");
  });

  it("does not save stale items into a newly selected file", async () => {
    mockSettings.focusFilePath = "A.md";
    await (view as any).loadFocus();
    (mockSaveFocusItems as jest.Mock).mockClear();
    mockSettings.focusFilePath = "B.md";
    await expect((view as any).updateFocus((items: FocusItem[]) => items)).rejects.toThrow(
      "Focus file changed"
    );
    expect(mockSaveFocusItems).not.toHaveBeenCalled();
  });

  const action = (text: string): FocusItem => ({
    file: `${text}.md`,
    lineNumber: 1,
    lineContent: `- [ ] ${text}`,
    text,
    sphere: "work",
    isGeneral: false,
    addedAt: 1,
  });

  it("applies a view edit to the latest file, keeping newer additions", async () => {
    const itemA = action("A");
    mockFocusItems = [itemA];
    await (view as any).loadFocus();
    mockFocusItems = [...mockFocusItems, action("B")];

    await (view as any).pinItem(itemA);

    expect(mockFocusItems.map((item) => [item.text, item.isPinned])).toEqual([
      ["A", true],
      ["B", undefined],
    ]);
  });

  it("applies an edit to the latest file after a failed refresh", async () => {
    const itemA = action("A");
    mockFocusItems = [itemA];
    await (view as any).loadFocus();
    (mockLoadFocusItems as jest.Mock).mockRejectedValueOnce(new Error("Read failed"));
    await expect((view as any).loadFocus()).rejects.toThrow("Read failed");
    mockFocusItems = [...mockFocusItems, action("B")];

    await (view as any).pinItem(itemA);

    expect(mockFocusItems.map((item) => [item.text, item.isPinned])).toEqual([
      ["A", true],
      ["B", undefined],
    ]);
  });

  it("discards a refresh of the old file when a new file loads during validation", async () => {
    mockSettings.focusFilePath = "A.md";
    mockFocusItems = [{ file: "Task A.md", text: "Task A", lineNumber: 1 } as FocusItem];
    let finishValidation!: (value: { found: boolean }) => void;
    let startedValidation!: () => void;
    const started = new Promise<void>((resolve) => {
      startedValidation = resolve;
    });
    (view as any).validator = {
      validateItem: jest.fn(() => {
        startedValidation();
        return new Promise((resolve) => {
          finishValidation = resolve;
        });
      }),
    };
    const refresh = (view as any).performRefresh();
    await started;
    mockSettings.focusFilePath = "B.md";
    const itemsB = [{ file: "Task B.md", text: "Task B", lineNumber: 1 } as FocusItem];
    mockFocusItems = itemsB;
    await (view as any).loadFocus();
    (mockSaveFocusItems as jest.Mock).mockClear();
    finishValidation({ found: false });
    await refresh;
    expect(mockSaveFocusItems).not.toHaveBeenCalled();
    expect((view as any).focusItems).toEqual(itemsB);
  });

  it("should have correct display text", () => {
    expect(view.getDisplayText()).toBe("Focus");
  });

  it("should have correct icon", () => {
    expect(view.getIcon()).toBe("list-checks");
  });

  it("should group items by project and general actions", () => {
    const items: FocusItem[] = [
      {
        file: "Projects/Project A.md",
        lineNumber: 5,
        lineContent: "- [ ] Project action A",
        text: "Project action A",
        sphere: "work",
        isGeneral: false,
        addedAt: Date.now(),
      },
      {
        file: "Projects/Project A.md",
        lineNumber: 7,
        lineContent: "- [ ] Project action B",
        text: "Project action B",
        sphere: "work",
        isGeneral: false,
        addedAt: Date.now(),
      },
      {
        file: "Next actions.md",
        lineNumber: 3,
        lineContent: "- [ ] General action #sphere/work",
        text: "General action",
        sphere: "work",
        isGeneral: true,
        addedAt: Date.now(),
      },
      {
        file: "Next actions.md",
        lineNumber: 5,
        lineContent: "- [ ] Personal action #sphere/personal",
        text: "Personal action",
        sphere: "personal",
        isGeneral: true,
        addedAt: Date.now(),
      },
    ];

    const grouped = (view as any).groupItems(items);

    expect(Object.keys(grouped.projectActions)).toHaveLength(1);
    expect(grouped.projectActions["Projects/Project A.md"]).toHaveLength(2);
    expect(Object.keys(grouped.generalActions)).toHaveLength(2);
    expect(grouped.generalActions["work"]).toHaveLength(1);
    expect(grouped.generalActions["personal"]).toHaveLength(1);
  });

  it("should save focus when removing item from focus", async () => {
    const item: FocusItem = {
      file: "Test.md",
      lineNumber: 5,
      lineContent: "- [ ] Test action",
      text: "Test action",
      sphere: "work",
      isGeneral: false,
      addedAt: 123456,
    };
    mockFocusItems = [item];
    await (view as any).loadFocus();

    await (view as any).removeFromFocus(item);

    expect(mockSaveFocusItems).toHaveBeenCalled();
    expect(mockFocusItems).toHaveLength(0);
  });

  describe("Waiting-for items", () => {
    it("should keep waiting-for items during refresh (not remove them like completed items)", async () => {
      // This test verifies that [w] items are NOT removed during refresh
      // Currently the code DOES remove them (line 162 in focus-view.ts checks for [w])
      // We want to change this behavior

      const waitingItem: FocusItem = {
        file: "Test.md",
        lineNumber: 5,
        lineContent: "- [w] Waiting for response from client",
        text: "Waiting for response from client",
        sphere: "work",
        isGeneral: false,
        addedAt: Date.now(),
      };

      const regularItem: FocusItem = {
        file: "Test.md",
        lineNumber: 6,
        lineContent: "- [ ] Regular action",
        text: "Regular action",
        sphere: "work",
        isGeneral: false,
        addedAt: Date.now(),
      };

      mockFocusItems = [waitingItem, regularItem];

      // Create a proper TFile mock
      const { TFile } = require("obsidian");
      const mockFile = new TFile();
      mockFile.path = "Test.md";

      const fileContent = [
        "# Test Project",
        "",
        "## Next actions",
        "",
        "- [w] Waiting for response from client",
        "- [ ] Regular action",
      ].join("\n");

      mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
      mockApp.vault.read.mockResolvedValue(fileContent);

      // Mock validator to return found for both items
      (view as any).validator = {
        validateItem: jest
          .fn()
          .mockResolvedValueOnce({ found: true, updatedLineNumber: 5 })
          .mockResolvedValueOnce({ found: true, updatedLineNumber: 6 }),
      };

      // Create a recursive mock for DOM elements
      const createMockElement = (): any => ({
        setText: jest.fn(),
        addClass: jest.fn(),
        createDiv: jest.fn(createMockElement),
        createEl: jest.fn(createMockElement),
        createSpan: jest.fn(createMockElement),
        addEventListener: jest.fn(),
        style: {},
        empty: jest.fn(),
      });

      // Mock container element for rendering
      (view as any).containerEl = {
        children: [null, createMockElement()],
      };

      await (view as any).performRefresh();

      // Both items should remain in the focus (waiting-for items should NOT be removed)
      expect(mockFocusItems).toHaveLength(2);
      const waitingItemStillThere = mockFocusItems.find((i: FocusItem) =>
        i.lineContent.includes("[w]")
      );
      expect(waitingItemStillThere).toBeDefined();
    });

    it("should keep item in focus when converting to waiting-for", async () => {
      const regularItem: FocusItem = {
        file: "Test.md",
        lineNumber: 5,
        lineContent: "- [ ] Call client about proposal",
        text: "Call client about proposal",
        sphere: "work",
        isGeneral: false,
        addedAt: Date.now(),
      };

      mockFocusItems = [regularItem];
      // Initialize the view's internal focusItems array
      await (view as any).loadFocus();

      // Create a proper TFile mock
      const { TFile } = require("obsidian");
      const mockFile = new TFile();
      mockFile.path = "Test.md";

      const fileContent = [
        "# Test Project",
        "",
        "## Next actions",
        "",
        "- [ ] Call client about proposal",
      ].join("\n");

      mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
      mockApp.vault.read.mockResolvedValue(fileContent);

      // Mock validator to return found
      (view as any).validator = {
        validateItem: jest.fn().mockResolvedValue({ found: true, updatedLineNumber: 5 }),
      };

      // Mock the methods that would be called after conversion (onOpen, refreshSphereViews)
      // to avoid rendering issues in tests
      const originalOnOpen = (view as any).onOpen;
      const originalRefreshSphereViews = (view as any).refreshSphereViews;
      (view as any).onOpen = jest.fn();
      (view as any).refreshSphereViews = jest.fn();

      await (view as any).convertToWaitingFor((view as any).focusItems[0]);

      // Item should still be in focus
      expect(mockFocusItems).toHaveLength(1);
      expect(mockFocusItems[0].file).toBe("Test.md");
      expect(mockFocusItems[0].lineNumber).toBe(5);

      // lineContent should be updated to show [w] status
      expect(mockFocusItems[0].lineContent).toBe("- [w] Call client about proposal");

      // File should have been modified with [w] checkbox
      expect(mockApp.vault.modify).toHaveBeenCalledWith(
        mockFile,
        expect.stringContaining("- [w] Call client about proposal")
      );

      // Focus should be saved
      expect(mockSaveFocusItems).toHaveBeenCalled();

      // Restore original methods
      (view as any).onOpen = originalOnOpen;
      (view as any).refreshSphereViews = originalRefreshSphereViews;
    });

    it("should trigger flow:action-waiting workspace event", async () => {
      const item: FocusItem = {
        file: "Projects/Test.md",
        lineNumber: 5,
        lineContent: "- [ ] Call client about proposal",
        text: "Call client about proposal",
        sphere: "work",
        isGeneral: false,
        addedAt: Date.now(),
      };

      mockFocusItems = [item];
      await (view as any).loadFocus();

      const { TFile } = require("obsidian");
      const mockFile = new TFile();
      mockFile.path = "Projects/Test.md";

      mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
      mockApp.vault.read.mockResolvedValue(
        "line1\nline2\nline3\nline4\n- [ ] Call client about proposal\nline6"
      );

      (view as any).validator = {
        validateItem: jest.fn().mockResolvedValue({ found: true, updatedLineNumber: 5 }),
      };

      await (view as any).convertToWaitingFor((view as any).focusItems[0]);

      expect(mockApp.workspace.trigger).toHaveBeenCalledWith("flow:action-waiting", {
        file: "Projects/Test.md",
        action: "Call client about proposal",
      });
    });

    it("should extract checkbox status from line content", () => {
      const getCheckboxStatusChar = (view as any).getCheckboxStatusChar.bind(view);

      expect(getCheckboxStatusChar("- [ ] Regular action")).toBe(" ");
      expect(getCheckboxStatusChar("- [w] Waiting action")).toBe("w");
      expect(getCheckboxStatusChar("- [x] Completed action")).toBe("x");
      expect(getCheckboxStatusChar("* [X] Completed with asterisk")).toBe("x");
    });
  });

  describe("Clear notification", () => {
    it("should show notification when items were recently cleared and archiving succeeded", () => {
      const now = Date.now();
      mockSettings.lastFocusClearTimestamp = now - 1000; // Cleared 1 second ago
      mockSettings.lastFocusArchiveSucceeded = true;
      mockSettings.focusClearedNotificationDismissed = false;

      const shouldShow = (view as any).shouldShowClearNotification();

      expect(shouldShow).toBe(true);
    });

    it("should not show notification when archiving failed", () => {
      const now = Date.now();
      mockSettings.lastFocusClearTimestamp = now - 1000; // Cleared 1 second ago
      mockSettings.lastFocusArchiveSucceeded = false;
      mockSettings.focusClearedNotificationDismissed = false;

      const shouldShow = (view as any).shouldShowClearNotification();

      expect(shouldShow).toBe(false);
    });

    it("should not show notification when dismissed", () => {
      const now = Date.now();
      mockSettings.lastFocusClearTimestamp = now - 1000;
      mockSettings.focusClearedNotificationDismissed = true;

      const shouldShow = (view as any).shouldShowClearNotification();

      expect(shouldShow).toBe(false);
    });

    it("should not show notification when never cleared", () => {
      mockSettings.lastFocusClearTimestamp = 0;
      mockSettings.focusClearedNotificationDismissed = false;

      const shouldShow = (view as any).shouldShowClearNotification();

      expect(shouldShow).toBe(false);
    });

    it("should not show notification when cleared more than 24 hours ago", () => {
      const dayAndAHalfAgo = Date.now() - 36 * 60 * 60 * 1000;
      mockSettings.lastFocusClearTimestamp = dayAndAHalfAgo;
      mockSettings.focusClearedNotificationDismissed = false;

      const shouldShow = (view as any).shouldShowClearNotification();

      expect(shouldShow).toBe(false);
    });

    it("should dismiss notification and save settings", async () => {
      await (view as any).dismissClearNotification();

      expect(mockSettings.focusClearedNotificationDismissed).toBe(true);
      expect(mockSaveSettings).toHaveBeenCalled();
    });
  });

  describe("FocusView - Pinned Items", () => {
    it("should show project name above pinned project actions", () => {
      const mockItem: FocusItem = {
        file: "Projects/Important Project.md",
        lineNumber: 10,
        lineContent: "- [ ] Critical task",
        text: "Critical task",
        sphere: "work",
        isGeneral: false,
        addedAt: Date.now(),
        isPinned: true,
      };

      // Mock allProjects to include our project
      const mockProjects = [
        {
          file: "Projects/Important Project.md",
          title: "Important Project",
          priority: 1,
          status: "live",
          sphere: "work",
          actions: [],
        },
      ];
      (view as any).allProjects = mockProjects;

      const container = document.createElement("ul");

      // Track all created spans to verify project name was created
      const allSpans: any[] = [];

      // Helper to create a mock element with all needed methods
      const createMockElement = (opts?: any): any => {
        const el: any = {
          className: opts?.cls || "",
          textContent: opts?.text || "",
          style: {},
          setAttribute: jest.fn(),
          setText: jest.fn(function (this: any, text: string) {
            this.textContent = text;
          }),
          addEventListener: jest.fn(),
          createEl: jest.fn().mockReturnValue({
            addEventListener: jest.fn(),
          }),
          createDiv: jest.fn().mockImplementation(createMockElement),
          createSpan: jest.fn().mockImplementation((spanOpts?: any) => {
            const span = createMockElement(spanOpts);
            allSpans.push(span);
            return span;
          }),
        };
        return el;
      };

      // Create comprehensive mocks for DOM elements
      const mockLi = document.createElement("li");
      (mockLi as any).createSpan = jest.fn().mockImplementation((opts?: any) => {
        const span = createMockElement(opts);
        allSpans.push(span);
        return span;
      });
      (mockLi as any).createDiv = jest.fn().mockImplementation(createMockElement);

      (mockLi as any).addEventListener = jest.fn();
      (container as any).createEl = jest.fn().mockReturnValue(mockLi);

      (view as any).renderPinnedItem(container, mockItem);

      // Find the project name span by class
      const projectNameSpan = allSpans.find((span) =>
        span.className.includes("flow-gtd-focus-project-name")
      );

      // Check that project name span exists with correct text
      expect(projectNameSpan).toBeDefined();
      expect(projectNameSpan.textContent).toBe("Important Project");
    });

    it("should not show project name for pinned general actions", () => {
      const mockItem: FocusItem = {
        file: "Next actions.md",
        lineNumber: 5,
        lineContent: "- [ ] General task #sphere/work",
        text: "General task",
        sphere: "work",
        isGeneral: true,
        addedAt: Date.now(),
        isPinned: true,
      };

      const container = document.createElement("ul");

      // Track all created spans to verify no project name was created
      const allSpans: any[] = [];

      // Helper to create a mock element with all needed methods
      const createMockElement = (opts?: any): any => {
        const el: any = {
          className: opts?.cls || "",
          textContent: opts?.text || "",
          style: {},
          setAttribute: jest.fn(),
          setText: jest.fn(function (this: any, text: string) {
            this.textContent = text;
          }),
          addEventListener: jest.fn(),
          createEl: jest.fn().mockReturnValue({
            addEventListener: jest.fn(),
          }),
          createDiv: jest.fn().mockImplementation(createMockElement),
          createSpan: jest.fn().mockImplementation((spanOpts?: any) => {
            const span = createMockElement(spanOpts);
            allSpans.push(span);
            return span;
          }),
        };
        return el;
      };

      // Create mocks for DOM elements
      const mockLi = document.createElement("li");
      (mockLi as any).createSpan = jest.fn().mockImplementation((opts?: any) => {
        const span = createMockElement(opts);
        allSpans.push(span);
        return span;
      });
      (mockLi as any).createDiv = jest.fn().mockImplementation(createMockElement);

      (mockLi as any).addEventListener = jest.fn();
      (container as any).createEl = jest.fn().mockReturnValue(mockLi);

      (view as any).renderPinnedItem(container, mockItem);

      // Check that no project name span was created for general actions
      const projectNameSpan = allSpans.find((span) =>
        span.className.includes("flow-gtd-focus-project-name")
      );
      expect(projectNameSpan).toBeUndefined();
    });

    it("should filter pinned items from unpinned items", async () => {
      mockFocusItems = [
        {
          file: "Projects/Project A.md",
          lineNumber: 10,
          lineContent: "- [ ] Pinned action",
          text: "Pinned action",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now() - 2000,
          isPinned: true,
        },
        {
          file: "Projects/Project B.md",
          lineNumber: 15,
          lineContent: "- [ ] Unpinned action",
          text: "Unpinned action",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now() - 1000,
          isPinned: false,
        },
      ];

      const settings = { ...mockSettings };

      const testView = new FocusView(mockLeaf, settings, mockSaveSettings);
      (testView as any).app = mockApp;
      (testView as any).scanner = {
        scanProjects: jest.fn().mockResolvedValue([]),
      };
      await testView.onOpen();

      const container = testView.containerEl.children[1] as HTMLElement;
      const sections = container.querySelectorAll(".flow-gtd-focus-section");

      // Should have 2 sections: Pinned and Project Actions
      expect(sections.length).toBe(2);
      expect(sections[0].querySelector("h3")?.textContent).toBe("Pinned");
      expect(sections[1].querySelector("h3")?.textContent).toBe("Project actions");
    });

    it("should treat items without isPinned as unpinned (backward compatibility)", async () => {
      mockFocusItems = [
        {
          file: "Projects/Project A.md",
          lineNumber: 10,
          lineContent: "- [ ] Legacy action",
          text: "Legacy action",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
          // No isPinned property
        } as FocusItem,
      ];

      const settings = { ...mockSettings };

      const testView = new FocusView(mockLeaf, settings, mockSaveSettings);
      (testView as any).app = mockApp;
      (testView as any).scanner = {
        scanProjects: jest.fn().mockResolvedValue([]),
      };
      await testView.onOpen();

      const container = testView.containerEl.children[1] as HTMLElement;
      const sections = container.querySelectorAll(".flow-gtd-focus-section");

      // Should only have Project Actions section (no pinned)
      expect(sections.length).toBe(1);
      expect(sections[0].querySelector("h3")?.textContent).toBe("Project actions");
    });

    it("should pin an unpinned item and move to end of pinned section", async () => {
      mockFocusItems = [
        {
          file: "Projects/Project A.md",
          lineNumber: 10,
          lineContent: "- [ ] Already pinned",
          text: "Already pinned",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now() - 3000,
          isPinned: true,
        },
        {
          file: "Projects/Project B.md",
          lineNumber: 15,
          lineContent: "- [ ] To be pinned",
          text: "To be pinned",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now() - 2000,
          isPinned: false,
        },
        {
          file: "Projects/Project C.md",
          lineNumber: 20,
          lineContent: "- [ ] Another unpinned",
          text: "Another unpinned",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now() - 1000,
          isPinned: false,
        },
      ];

      const settings = { ...mockSettings };

      const testView = new FocusView(mockLeaf, settings, mockSaveSettings);
      (testView as any).app = mockApp;
      (testView as any).scanner = {
        scanProjects: jest.fn().mockResolvedValue([]),
      };
      // Initialize the view's internal focusItems array
      await (testView as any).loadFocus();

      // Pin the second item
      await (testView as any).pinItem((testView as any).focusItems[1]);

      // Check isPinned flag is set
      expect(mockFocusItems[1].isPinned).toBe(true);

      // Check it moved to end of pinned section (index 1, after existing pinned item)
      const pinnedItems = mockFocusItems.filter((i) => i.isPinned);
      expect(pinnedItems.length).toBe(2);
      expect(pinnedItems[1].text).toBe("To be pinned");

      // Check saveFocusItems was called
      expect(mockSaveFocusItems).toHaveBeenCalled();
    });

    it("should unpin a pinned item", async () => {
      mockFocusItems = [
        {
          file: "Projects/Project A.md",
          lineNumber: 10,
          lineContent: "- [ ] Pinned action",
          text: "Pinned action",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
          isPinned: true,
        },
      ];

      const settings = { ...mockSettings };
      const testView = new FocusView(mockLeaf, settings, mockSaveSettings);
      (testView as any).app = mockApp;
      (testView as any).scanner = {
        scanProjects: jest.fn().mockResolvedValue([]),
      };
      // Initialize the view's internal focusItems array
      await (testView as any).loadFocus();

      // Unpin the item
      await (testView as any).unpinItem((testView as any).focusItems[0]);

      // Check isPinned flag is cleared
      expect(mockFocusItems[0].isPinned).toBe(false);

      // Check saveFocusItems was called
      expect(mockSaveFocusItems).toHaveBeenCalled();
    });

    it("should reorder pinned items on drop", async () => {
      mockFocusItems = [
        {
          file: "Projects/Project A.md",
          lineNumber: 10,
          lineContent: "- [ ] First pinned",
          text: "First pinned",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now() - 3000,
          isPinned: true,
        },
        {
          file: "Projects/Project B.md",
          lineNumber: 15,
          lineContent: "- [ ] Second pinned",
          text: "Second pinned",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now() - 2000,
          isPinned: true,
        },
        {
          file: "Projects/Project C.md",
          lineNumber: 20,
          lineContent: "- [ ] Third pinned",
          text: "Third pinned",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now() - 1000,
          isPinned: true,
        },
      ];

      const settings = { ...mockSettings };

      const testView = new FocusView(mockLeaf, settings, mockSaveSettings);
      (testView as any).app = mockApp;
      (testView as any).scanner = {
        scanProjects: jest.fn().mockResolvedValue([]),
      };
      // Initialize the view's internal focusItems array
      await (testView as any).loadFocus();

      // Simulate dragging third item to first position
      const draggedItem = (testView as any).focusItems[2];
      const dropTarget = (testView as any).focusItems[0];

      // Set up drag state
      (testView as any).draggedItem = draggedItem;

      // Simulate drop event
      const mockDropEvent = {
        preventDefault: jest.fn(),
      } as unknown as DragEvent;

      await (testView as any).onDrop(mockDropEvent, dropTarget);

      // Check order changed: "Third" should now be at index 0
      expect(mockFocusItems[0].text).toBe("Third pinned");
      expect(mockFocusItems[1].text).toBe("First pinned");
      expect(mockFocusItems[2].text).toBe("Second pinned");

      // Check all are still pinned
      expect(mockFocusItems[0].isPinned).toBe(true);
      expect(mockFocusItems[1].isPinned).toBe(true);
      expect(mockFocusItems[2].isPinned).toBe(true);

      // Check saveFocusItems was called
      expect(mockSaveFocusItems).toHaveBeenCalled();
    });

    it("should preserve isPinned state when validating and updating line numbers", async () => {
      mockFocusItems = [
        {
          file: "Projects/Project A.md",
          lineNumber: 10,
          lineContent: "- [ ] Pinned action",
          text: "Pinned action",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
          isPinned: true,
        },
      ];

      const settings = { ...mockSettings };

      // Mock validator to return updated line number
      const mockValidator = {
        validateItem: jest.fn().mockResolvedValue({
          found: true,
          updatedLineNumber: 15, // Line moved
        }),
      };

      const testView = new FocusView(mockLeaf, settings, mockSaveSettings);
      (testView as any).app = mockApp;
      (testView as any).validator = mockValidator;
      // Initialize the view's internal focusItems array
      await (testView as any).loadFocus();

      // Mock file read
      mockApp.vault.read = jest.fn().mockResolvedValue("- [ ] Pinned action");

      await (testView as any).performRefresh();

      // Check isPinned state is preserved
      expect(mockFocusItems[0].isPinned).toBe(true);
      expect(mockFocusItems[0].lineNumber).toBe(15);
    });
  });

  describe("File navigation", () => {
    it("should reuse the same leaf when clicking multiple actions", async () => {
      // Create mock files
      const { TFile } = require("obsidian");
      const mockFile1 = new TFile();
      mockFile1.path = "Projects/Project A.md";
      const mockFile2 = new TFile();
      mockFile2.path = "Projects/Project B.md";

      mockApp.vault.getAbstractFileByPath
        .mockReturnValueOnce(mockFile1)
        .mockReturnValueOnce(mockFile2);

      // Create a mock root split for the workspace
      const mockRootSplit = { type: "split" };
      mockApp.workspace.rootSplit = mockRootSplit;

      // Create a mock leaf that will be returned by getLeaf
      const mockOpenedLeaf = {
        openFile: jest.fn().mockResolvedValue(undefined),
        getRoot: jest.fn().mockReturnValue(mockRootSplit), // Same root = attached
        view: {
          editor: {
            setCursor: jest.fn(),
            scrollIntoView: jest.fn(),
          },
        },
      };

      // Mock getLeaf to return the same leaf each time
      mockApp.workspace.getLeaf.mockReturnValue(mockOpenedLeaf);

      // Open first file
      await (view as any).openFile("Projects/Project A.md", 5);

      // Verify getLeaf was called to create the initial split
      expect(mockApp.workspace.getLeaf).toHaveBeenCalledTimes(1);
      expect(mockApp.workspace.getLeaf).toHaveBeenCalledWith("split", "vertical");
      expect(mockOpenedLeaf.openFile).toHaveBeenCalledWith(mockFile1);

      // Reset call counts
      mockApp.workspace.getLeaf.mockClear();
      mockOpenedLeaf.openFile.mockClear();

      // Open second file - should reuse the same leaf
      await (view as any).openFile("Projects/Project B.md", 10);

      // Verify getLeaf was NOT called again (leaf was reused)
      expect(mockApp.workspace.getLeaf).not.toHaveBeenCalled();
      expect(mockOpenedLeaf.openFile).toHaveBeenCalledWith(mockFile2);
    });

    it("should create new leaf when cached leaf is detached from workspace", async () => {
      // Create mock files
      const { TFile } = require("obsidian");
      const mockFile1 = new TFile();
      mockFile1.path = "Projects/Project A.md";
      const mockFile2 = new TFile();
      mockFile2.path = "Projects/Project B.md";

      mockApp.vault.getAbstractFileByPath
        .mockReturnValueOnce(mockFile1)
        .mockReturnValueOnce(mockFile2);

      // Create a mock root split for the workspace
      const mockRootSplit = { type: "split" };
      mockApp.workspace.rootSplit = mockRootSplit;

      // Create first mock leaf (will become detached)
      const mockDetachedLeaf = {
        openFile: jest.fn().mockResolvedValue(undefined),
        getRoot: jest.fn().mockReturnValue({ type: "split" }), // Different root = detached
        view: {
          editor: {
            setCursor: jest.fn(),
            scrollIntoView: jest.fn(),
          },
        },
      };

      // Create second mock leaf (fresh, attached)
      const mockFreshLeaf = {
        openFile: jest.fn().mockResolvedValue(undefined),
        getRoot: jest.fn().mockReturnValue(mockRootSplit), // Same root = attached
        view: {
          editor: {
            setCursor: jest.fn(),
            scrollIntoView: jest.fn(),
          },
        },
      };

      // First call returns detached leaf, second call returns fresh leaf
      mockApp.workspace.getLeaf
        .mockReturnValueOnce(mockDetachedLeaf)
        .mockReturnValueOnce(mockFreshLeaf);

      // Open first file
      await (view as any).openFile("Projects/Project A.md", 5);

      // Verify first leaf was used
      expect(mockApp.workspace.getLeaf).toHaveBeenCalledTimes(1);
      expect(mockDetachedLeaf.openFile).toHaveBeenCalledWith(mockFile1);

      // Reset call counts
      mockApp.workspace.getLeaf.mockClear();
      mockDetachedLeaf.openFile.mockClear();

      // Open second file - should detect detached leaf and create new one
      await (view as any).openFile("Projects/Project B.md", 10);

      // Verify getLeaf was called again to create fresh leaf (because cached one was detached)
      expect(mockApp.workspace.getLeaf).toHaveBeenCalledTimes(1);
      expect(mockApp.workspace.getLeaf).toHaveBeenCalledWith("split", "vertical");
      expect(mockFreshLeaf.openFile).toHaveBeenCalledWith(mockFile2);
    });

    it("should create new leaf when getRoot() throws an exception", async () => {
      // Create mock files
      const { TFile } = require("obsidian");
      const mockFile1 = new TFile();
      mockFile1.path = "Projects/Project A.md";
      const mockFile2 = new TFile();
      mockFile2.path = "Projects/Project B.md";

      mockApp.vault.getAbstractFileByPath
        .mockReturnValueOnce(mockFile1)
        .mockReturnValueOnce(mockFile2);

      // Create a mock root split for the workspace
      const mockRootSplit = { type: "split" };
      mockApp.workspace.rootSplit = mockRootSplit;

      // Create first mock leaf with getRoot() that throws
      const mockBrokenLeaf = {
        openFile: jest.fn().mockResolvedValue(undefined),
        getRoot: jest.fn().mockImplementation(() => {
          throw new Error("Leaf is in invalid state");
        }),
        view: {
          editor: {
            setCursor: jest.fn(),
            scrollIntoView: jest.fn(),
          },
        },
      };

      // Create second mock leaf (fresh, attached)
      const mockFreshLeaf = {
        openFile: jest.fn().mockResolvedValue(undefined),
        getRoot: jest.fn().mockReturnValue(mockRootSplit),
        view: {
          editor: {
            setCursor: jest.fn(),
            scrollIntoView: jest.fn(),
          },
        },
      };

      // First call returns broken leaf, second call returns fresh leaf
      mockApp.workspace.getLeaf
        .mockReturnValueOnce(mockBrokenLeaf)
        .mockReturnValueOnce(mockFreshLeaf);

      // Open first file
      await (view as any).openFile("Projects/Project A.md", 5);

      // Verify first leaf was used
      expect(mockApp.workspace.getLeaf).toHaveBeenCalledTimes(1);
      expect(mockBrokenLeaf.openFile).toHaveBeenCalledWith(mockFile1);

      // Reset call counts
      mockApp.workspace.getLeaf.mockClear();
      mockBrokenLeaf.openFile.mockClear();

      // Open second file - should catch the exception from getRoot() and create new leaf
      await (view as any).openFile("Projects/Project B.md", 10);

      // Verify getLeaf was called again to create fresh leaf (because getRoot() threw)
      expect(mockApp.workspace.getLeaf).toHaveBeenCalledTimes(1);
      expect(mockApp.workspace.getLeaf).toHaveBeenCalledWith("split", "vertical");
      expect(mockFreshLeaf.openFile).toHaveBeenCalledWith(mockFile2);
    });
  });

  describe("markItemComplete", () => {
    it("should add completion date when marking item complete", async () => {
      const mockFile = {
        path: "Projects/Test.md",
      };
      const TFile = require("obsidian").TFile;
      const mockTFile = Object.create(TFile.prototype);
      mockTFile.path = mockFile.path;

      mockApp.vault.getAbstractFileByPath.mockReturnValue(mockTFile);
      mockApp.vault.read.mockResolvedValue("- [ ] Test action");

      const item: FocusItem = {
        file: mockFile.path,
        lineNumber: 1,
        lineContent: "- [ ] Test action",
        text: "Test action",
        sphere: "work",
        isGeneral: false,
        addedAt: Date.now(),
      };

      // Mock validator
      (view as any).validator = {
        validateItem: jest.fn().mockResolvedValue({ found: true }),
      };

      await (view as any).markItemComplete(item);

      expect(mockApp.vault.modify).toHaveBeenCalled();
      const modifiedContent = mockApp.vault.modify.mock.calls[0][1];

      // Verify completion date format YYYY-MM-DD
      expect(modifiedContent).toMatch(/^- \[x\] Test action ✅ \d{4}-\d{2}-\d{2}$/);

      // Verify it's today's date
      const today = formatLocalDate(new Date());
      expect(modifiedContent).toContain(`✅ ${today}`);
    });

    it("should add completion date when marking waiting-for item complete", async () => {
      const mockFile = {
        path: "Projects/Test.md",
      };
      const TFile = require("obsidian").TFile;
      const mockTFile = Object.create(TFile.prototype);
      mockTFile.path = mockFile.path;

      mockApp.vault.getAbstractFileByPath.mockReturnValue(mockTFile);
      mockApp.vault.read.mockResolvedValue("- [w] Waiting action");

      const item: FocusItem = {
        file: mockFile.path,
        lineNumber: 1,
        lineContent: "- [w] Waiting action",
        text: "Waiting action",
        sphere: "work",
        isGeneral: false,
        addedAt: Date.now(),
      };

      // Mock validator
      (view as any).validator = {
        validateItem: jest.fn().mockResolvedValue({ found: true }),
      };

      await (view as any).markItemComplete(item);

      expect(mockApp.vault.modify).toHaveBeenCalled();
      const modifiedContent = mockApp.vault.modify.mock.calls[0][1];

      // Verify completion date format YYYY-MM-DD
      expect(modifiedContent).toMatch(/^- \[x\] Waiting action ✅ \d{4}-\d{2}-\d{2}$/);

      // Verify it's today's date
      const today = formatLocalDate(new Date());
      expect(modifiedContent).toContain(`✅ ${today}`);
    });

    describe("with the Tasks plugin enabled", () => {
      const completeWithTasks = async (fileContent: string, tasksResult: string) => {
        const toggle = jest.fn().mockReturnValue(tasksResult);
        mockApp.plugins = {
          plugins: { "obsidian-tasks-plugin": { apiV1: { executeToggleTaskDoneCommand: toggle } } },
        };
        const TFile = require("obsidian").TFile;
        const mockTFile = Object.create(TFile.prototype);
        mockTFile.path = "Projects/Test.md";
        mockApp.vault.getAbstractFileByPath.mockReturnValue(mockTFile);
        mockApp.vault.read.mockResolvedValue(fileContent);

        const item: FocusItem = {
          file: "Projects/Test.md",
          lineNumber: 2,
          lineContent: "- [ ] Water plants 🔁 every week",
          text: "Water plants",
          sphere: "personal",
          isGeneral: false,
          addedAt: Date.now(),
        };
        mockFocusItems = [item];
        await (view as any).loadFocus();
        (view as any).validator = {
          validateItem: jest.fn().mockResolvedValue({ found: true }),
        };

        await (view as any).markItemComplete(item);

        expect(toggle).toHaveBeenCalledWith("- [ ] Water plants 🔁 every week", "Projects/Test.md");
        return mockApp.vault.modify.mock.calls[0][1] as string;
      };

      it("removes the line when Tasks deletes the completed task and keeps it in focus as completed", async () => {
        const content = await completeWithTasks(
          "- [ ] Before\n- [ ] Water plants 🔁 every week\n- [ ] After",
          ""
        );

        expect(content).toBe("- [ ] Before\n- [ ] After");
        expect((view as any).focusItems[0].completedAt).toBeDefined();
      });

      it("writes the next occurrence Tasks adds for a recurring task", async () => {
        const content = await completeWithTasks(
          "- [ ] Before\n- [ ] Water plants 🔁 every week\n- [ ] After",
          "- [ ] Water plants 🔁 every week 📅 2026-12-11\n" +
            "- [x] Water plants 🔁 every week ✅ 2026-12-04"
        );

        expect(content).toBe(
          "- [ ] Before\n" +
            "- [ ] Water plants 🔁 every week 📅 2026-12-11\n" +
            "- [x] Water plants 🔁 every week ✅ 2026-12-04\n" +
            "- [ ] After"
        );
        expect((view as any).focusItems[0].completedAt).toBeDefined();
      });
    });

    it("should set completedAt timestamp instead of removing from focus", async () => {
      const mockItem: FocusItem = {
        file: "test.md",
        lineNumber: 5,
        lineContent: "- [ ] Test action",
        text: "Test action",
        sphere: "work",
        isGeneral: false,
        addedAt: Date.now(),
      };

      const mockFile = {
        path: "test.md",
      };
      const TFile = require("obsidian").TFile;
      const mockTFile = Object.create(TFile.prototype);
      mockTFile.path = mockFile.path;

      mockApp.vault.getAbstractFileByPath.mockReturnValue(mockTFile);
      mockApp.vault.read.mockResolvedValue("line1\nline2\nline3\nline4\n- [ ] Test action\nline6");

      mockFocusItems = [mockItem];
      await (view as any).loadFocus();

      // Mock validator
      (view as any).validator = {
        validateItem: jest.fn().mockResolvedValue({ found: true }),
      };

      await (view as any).markItemComplete(mockItem);

      const items = (view as any).focusItems;
      expect(items.length).toBe(1);
      expect(items[0].completedAt).toBeDefined();
      expect(items[0].completedAt).toBeGreaterThan(Date.now() - 1000);
    });

    it("should trigger flow:action-completed workspace event", async () => {
      const mockItem: FocusItem = {
        file: "Projects/Test.md",
        lineNumber: 5,
        lineContent: "- [ ] Test action",
        text: "Test action",
        sphere: "work",
        isGeneral: false,
        addedAt: Date.now(),
      };

      const TFile = require("obsidian").TFile;
      const mockTFile = Object.create(TFile.prototype);
      mockTFile.path = "Projects/Test.md";

      mockApp.vault.getAbstractFileByPath.mockReturnValue(mockTFile);
      mockApp.vault.read.mockResolvedValue("line1\nline2\nline3\nline4\n- [ ] Test action\nline6");

      mockFocusItems = [mockItem];
      await (view as any).loadFocus();
      (view as any).validator = {
        validateItem: jest.fn().mockResolvedValue({ found: true }),
      };

      await (view as any).markItemComplete(mockItem);

      expect(mockApp.workspace.trigger).toHaveBeenCalledWith("flow:action-completed", {
        file: "Projects/Test.md",
        action: "Test action",
      });
    });
  });

  describe("getMidnightTimestamp", () => {
    it("should return today's midnight timestamp", () => {
      const midnight = (view as any).getMidnightTimestamp();

      const expected = new Date();
      expected.setHours(0, 0, 0, 0);

      expect(midnight).toBe(expected.getTime());
    });
  });

  describe("getCompletedTodayItems", () => {
    const createMockFocusItem = (): FocusItem => ({
      file: "test.md",
      lineNumber: 1,
      lineContent: "- [ ] test",
      text: "test",
      sphere: "work",
      isGeneral: false,
      addedAt: Date.now(),
    });

    it("should return items completed since midnight", () => {
      const now = Date.now();
      const midnight = new Date();
      midnight.setHours(0, 0, 0, 0);
      const midnightTimestamp = midnight.getTime();

      const items: FocusItem[] = [
        { ...createMockFocusItem(), completedAt: now }, // Today
        { ...createMockFocusItem(), completedAt: midnightTimestamp + 1000 }, // Today
        { ...createMockFocusItem(), completedAt: midnightTimestamp - 1000 }, // Yesterday
        { ...createMockFocusItem() }, // Not completed
      ];

      (view as any).focusItems = items;

      const completed = (view as any).getCompletedTodayItems();

      expect(completed.length).toBe(2);
      expect(completed[0].completedAt).toBeGreaterThanOrEqual(midnightTimestamp);
      expect(completed[1].completedAt).toBeGreaterThanOrEqual(midnightTimestamp);
    });
  });

  describe("refresh with old completed items", () => {
    it("should remove items completed before midnight", async () => {
      const midnight = new Date();
      midnight.setHours(0, 0, 0, 0);
      const midnightTimestamp = midnight.getTime();

      const items: FocusItem[] = [
        {
          file: "active.md",
          lineNumber: 1,
          lineContent: "- [ ] active",
          text: "active",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
        },
        {
          file: "today.md",
          lineNumber: 1,
          lineContent: "- [x] today ✅ 2025-11-04",
          text: "today",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
          completedAt: midnightTimestamp + 1000,
        },
        {
          file: "yesterday.md",
          lineNumber: 1,
          lineContent: "- [x] yesterday ✅ 2025-11-03",
          text: "yesterday",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
          completedAt: midnightTimestamp - 1000,
        },
      ];

      mockApp.vault.read.mockResolvedValue("- [ ] active");

      // Set up mock focus items in the mocked storage
      mockFocusItems = items;

      // Mock validator to return found for active item
      (view as any).validator = {
        validateItem: jest.fn().mockResolvedValue({ found: true }),
      };

      await (view as any).performRefresh();

      const remaining = (view as any).focusItems;
      expect(remaining.length).toBe(2);
      expect(remaining.find((i: FocusItem) => i.file === "yesterday.md")).toBeUndefined();
    });
  });

  describe("refresh when the focus file changes", () => {
    const existingItem: FocusItem = {
      file: "Projects/Existing.md",
      lineNumber: 3,
      lineContent: "- [ ] existing action",
      text: "existing action",
      sphere: "work",
      isGeneral: false,
      addedAt: 1000,
      contexts: [],
    };
    const addedItem: FocusItem = {
      file: "Projects/Added.md",
      lineNumber: 5,
      lineContent: "- [ ] added action",
      text: "added action",
      sphere: "work",
      isGeneral: false,
      addedAt: 2000,
      contexts: [],
    };
    const focusFile = { path: "flow-focus-data/focus.md" };
    const toJsonl = (items: FocusItem[]) => items.map((item) => JSON.stringify(item)).join("\n");

    async function openAndGetChangedListener() {
      mockFocusItems = [existingItem];
      mockApp.metadataCache.getFileCache.mockReturnValue(null);
      await view.onOpen();
      const changedCall = mockApp.metadataCache.on.mock.calls.find(
        (call: unknown[]) => call[0] === "changed"
      );
      return changedCall[1] as (file: unknown, data: string) => void;
    }

    it("schedules a refresh when another writer adds items to the focus file", async () => {
      const onChanged = await openAndGetChangedListener();
      const scheduleRefresh = jest.spyOn(view as any, "scheduleRefresh");

      onChanged(focusFile, toJsonl([existingItem, addedItem]));

      expect(scheduleRefresh).toHaveBeenCalled();
    });

    it("does not refresh when the focus file still holds the items the view shows", async () => {
      const onChanged = await openAndGetChangedListener();
      const scheduleRefresh = jest.spyOn(view as any, "scheduleRefresh");

      onChanged(focusFile, toJsonl([existingItem]));

      expect(scheduleRefresh).not.toHaveBeenCalled();
    });
  });

  describe("onOpen with old completed items", () => {
    it("should remove items completed before midnight on view open", async () => {
      const midnight = new Date();
      midnight.setHours(0, 0, 0, 0);
      const midnightTimestamp = midnight.getTime();

      const items: FocusItem[] = [
        {
          file: "active.md",
          lineNumber: 1,
          lineContent: "- [ ] active",
          text: "active",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
        },
        {
          file: "today.md",
          lineNumber: 1,
          lineContent: "- [x] today ✅ 2025-11-04",
          text: "today",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
          completedAt: midnightTimestamp + 1000,
        },
        {
          file: "yesterday.md",
          lineNumber: 1,
          lineContent: "- [x] yesterday ✅ 2025-11-03",
          text: "yesterday",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
          completedAt: midnightTimestamp - 1000,
        },
      ];

      // Set up mock focus items in the mocked storage
      mockFocusItems = items;

      await view.onOpen();

      const remaining = (view as any).focusItems;
      expect(remaining.length).toBe(2);
      expect(remaining.find((i: FocusItem) => i.file === "yesterday.md")).toBeUndefined();
    });
  });

  describe("Context filtering", () => {
    it("should discover contexts from focus items", () => {
      const items: FocusItem[] = [
        {
          file: "test.md",
          lineNumber: 1,
          lineContent: "- [ ] Call dentist #context/phone",
          text: "Call dentist",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
          contexts: ["phone"],
        },
        {
          file: "test.md",
          lineNumber: 2,
          lineContent: "- [ ] Buy groceries #context/errands",
          text: "Buy groceries",
          sphere: "personal",
          isGeneral: true,
          addedAt: Date.now(),
          contexts: ["errands"],
        },
        {
          file: "test.md",
          lineNumber: 3,
          lineContent: "- [ ] Email boss #context/phone #context/computer",
          text: "Email boss",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
          contexts: ["phone", "computer"],
        },
        {
          file: "test.md",
          lineNumber: 4,
          lineContent: "- [ ] No context item",
          text: "No context item",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
        },
      ];

      const contexts = (view as any).discoverContexts(items);

      expect(contexts).toEqual(["computer", "errands", "phone"]);
    });

    it("should filter items by selected contexts", () => {
      const items: FocusItem[] = [
        {
          file: "test.md",
          lineNumber: 1,
          lineContent: "- [ ] Call dentist #context/phone",
          text: "Call dentist",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
          contexts: ["phone"],
        },
        {
          file: "test.md",
          lineNumber: 2,
          lineContent: "- [ ] Buy groceries #context/errands",
          text: "Buy groceries",
          sphere: "personal",
          isGeneral: true,
          addedAt: Date.now(),
          contexts: ["errands"],
        },
        {
          file: "test.md",
          lineNumber: 3,
          lineContent: "- [ ] No context item",
          text: "No context item",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
        },
      ];

      (view as any).selectedContexts = ["phone"];

      const filtered = (view as any).filterItemsByContext(items);

      expect(filtered).toHaveLength(1);
      expect(filtered[0].text).toBe("Call dentist");
    });

    it("should return all items when no contexts selected", () => {
      const items: FocusItem[] = [
        {
          file: "test.md",
          lineNumber: 1,
          lineContent: "- [ ] Call dentist #context/phone",
          text: "Call dentist",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
          contexts: ["phone"],
        },
        {
          file: "test.md",
          lineNumber: 2,
          lineContent: "- [ ] No context item",
          text: "No context item",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
        },
      ];

      (view as any).selectedContexts = [];

      const filtered = (view as any).filterItemsByContext(items);

      expect(filtered).toHaveLength(2);
    });

    it("should persist selectedContexts in getState", () => {
      (view as any).selectedContexts = ["phone", "errands"];

      const state = view.getState();

      expect(state.selectedContexts).toEqual(["phone", "errands"]);
    });

    it("should restore selectedContexts from setState", async () => {
      await view.setState({ selectedContexts: ["computer"] }, {} as any);

      expect((view as any).selectedContexts).toEqual(["computer"]);
    });

    it("should default selectedContexts to empty array when not in state", async () => {
      await view.setState({}, {} as any);

      expect((view as any).selectedContexts).toEqual([]);
    });

    it("should toggle context filter", () => {
      (view as any).selectedContexts = [];

      (view as any).toggleContextFilter("phone");
      expect((view as any).selectedContexts).toEqual(["phone"]);

      (view as any).toggleContextFilter("errands");
      expect((view as any).selectedContexts).toEqual(["phone", "errands"]);

      (view as any).toggleContextFilter("phone");
      expect((view as any).selectedContexts).toEqual(["errands"]);
    });
  });

  describe("Clickable links in action text", () => {
    let renderSpy: jest.SpyInstance;

    beforeEach(() => {
      renderSpy = jest.spyOn(MarkdownRenderer, "render");
    });

    afterEach(() => {
      renderSpy.mockRestore();
    });

    it("should render action text using MarkdownRenderer for unpinned items", async () => {
      mockFocusItems = [
        {
          file: "Projects/Test.md",
          lineNumber: 5,
          lineContent: "- [ ] Call [[John]] about #project/alpha",
          text: "Call [[John]] about #project/alpha",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
        },
      ];

      await view.onOpen();

      expect(renderSpy).toHaveBeenCalledWith(
        expect.anything(),
        "Call [[John]] about #project/alpha",
        expect.any(HTMLElement),
        "Projects/Test.md",
        expect.anything()
      );
    });

    it("should render action text using MarkdownRenderer for pinned items", async () => {
      mockFocusItems = [
        {
          file: "Projects/Test.md",
          lineNumber: 5,
          lineContent: "- [ ] Review [[PR-42]] notes",
          text: "Review [[PR-42]] notes",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
          isPinned: true,
        },
      ];

      await view.onOpen();

      expect(renderSpy).toHaveBeenCalledWith(
        expect.anything(),
        "Review [[PR-42]] notes",
        expect.any(HTMLElement),
        "Projects/Test.md",
        expect.anything()
      );
    });

    it("should render action text using MarkdownRenderer for completed items", async () => {
      mockFocusItems = [
        {
          file: "Projects/Test.md",
          lineNumber: 5,
          lineContent: "- [x] Email [[Sarah]] ✅ 2026-02-19",
          text: "Email [[Sarah]]",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
          completedAt: Date.now(),
        },
      ];

      await view.onOpen();

      expect(renderSpy).toHaveBeenCalledWith(
        expect.anything(),
        "Email [[Sarah]]",
        expect.any(HTMLElement),
        "Projects/Test.md",
        expect.anything()
      );
    });

    it("should open linked note when clicking an internal link in action text", async () => {
      mockFocusItems = [
        {
          file: "Projects/Test.md",
          lineNumber: 5,
          lineContent: "- [ ] Call [[John]]",
          text: "Call [[John]]",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
        },
      ];

      // Mock workspace.openLinkText
      mockApp.workspace.openLinkText = jest.fn();

      await view.onOpen();

      // Find the text span in the rendered DOM
      const container = (view as any).contentEl as HTMLElement;
      const textSpan = container.querySelector(".flow-gtd-focus-item-text") as HTMLElement;
      expect(textSpan).toBeTruthy();

      // Create a fake anchor element inside the text span (simulating a rendered wikilink)
      const fakeLink = document.createElement("a");
      fakeLink.className = "internal-link";
      fakeLink.setAttribute("data-href", "John");
      textSpan.appendChild(fakeLink);

      // Spy on openFile to ensure it's NOT called
      const openFileSpy = jest.fn();
      (view as any).openFile = openFileSpy;

      // Simulate clicking the link element
      const clickEvent = new (window as any).MouseEvent("click", { bubbles: true });
      Object.defineProperty(clickEvent, "target", { value: fakeLink });
      textSpan.dispatchEvent(clickEvent);

      // Should open the linked note, not the source file
      expect(openFileSpy).not.toHaveBeenCalled();
      expect(mockApp.workspace.openLinkText).toHaveBeenCalledWith("John", "Projects/Test.md");
    });

    it("should open tag search when clicking a tag in action text", async () => {
      mockFocusItems = [
        {
          file: "Projects/Test.md",
          lineNumber: 5,
          lineContent: "- [ ] Buy groceries #context/errands",
          text: "Buy groceries #context/errands",
          sphere: "work",
          isGeneral: false,
          addedAt: Date.now(),
        },
      ];

      // Mock the global search plugin
      const mockOpenGlobalSearch = jest.fn();
      (mockApp as any).internalPlugins = {
        getPluginById: jest.fn().mockReturnValue({
          instance: { openGlobalSearch: mockOpenGlobalSearch },
        }),
      };

      await view.onOpen();

      // Find the text span
      const container = (view as any).contentEl as HTMLElement;
      const textSpan = container.querySelector(".flow-gtd-focus-item-text") as HTMLElement;
      expect(textSpan).toBeTruthy();

      // Create a fake tag element inside the text span
      const fakeTag = document.createElement("a");
      fakeTag.className = "tag";
      fakeTag.setAttribute("href", "#context/errands");
      fakeTag.textContent = "#context/errands";
      textSpan.appendChild(fakeTag);

      // Spy on openFile to ensure it's NOT called
      const openFileSpy = jest.fn();
      (view as any).openFile = openFileSpy;

      // Simulate clicking the tag element
      const clickEvent = new (window as any).MouseEvent("click", { bubbles: true });
      Object.defineProperty(clickEvent, "target", { value: fakeTag });
      textSpan.dispatchEvent(clickEvent);

      // Should open search for the tag, not navigate to source file
      expect(openFileSpy).not.toHaveBeenCalled();
      expect(mockOpenGlobalSearch).toHaveBeenCalledWith("tag:#context/errands");
    });
  });

  // Helper function for creating mock focus items
  const createMockFocusItem = (): FocusItem => ({
    file: "test.md",
    lineNumber: 1,
    lineContent: "- [ ] test",
    text: "test",
    sphere: "work",
    isGeneral: false,
    addedAt: Date.now(),
  });

  describe("renderCompletedItem", () => {
    it("should render completed item with strikethrough and no actions", async () => {
      const mockItem: FocusItem = {
        file: "test.md",
        lineNumber: 5,
        lineContent: "- [x] Test action ✅ 2025-11-04",
        text: "Test action",
        sphere: "work",
        isGeneral: false,
        addedAt: Date.now(),
        completedAt: Date.now(),
      };

      const container = document.createElement("ul");

      // Mock createEl and createSpan methods
      const mockLi = document.createElement("li");
      mockLi.className = "flow-gtd-focus-item flow-gtd-focus-completed";
      (container as any).createEl = jest.fn().mockImplementation((tag: string, opts?: any) => {
        if (opts?.cls) mockLi.className = opts.cls;
        container.appendChild(mockLi);
        return mockLi;
      });

      const mockIndicatorSpan = document.createElement("span");
      mockIndicatorSpan.className = "flow-gtd-focus-completed-indicator";
      mockIndicatorSpan.textContent = "✅ ";

      const mockTextSpan = document.createElement("span");
      mockTextSpan.className = "flow-gtd-focus-item-text";
      (mockTextSpan as any).setText = jest.fn((text: string) => {
        mockTextSpan.textContent = text;
      });

      let spanCallCount = 0;
      (mockLi as any).createSpan = jest.fn().mockImplementation((opts?: any) => {
        spanCallCount++;
        if (spanCallCount === 1) {
          // First call: indicator span
          if (opts?.text) mockIndicatorSpan.textContent = opts.text;
          mockLi.appendChild(mockIndicatorSpan);
          return mockIndicatorSpan;
        } else {
          // Second call: text span
          if (opts?.cls) mockTextSpan.className = opts.cls;
          mockLi.appendChild(mockTextSpan);
          return mockTextSpan;
        }
      });

      await (view as any).renderCompletedItem(container, mockItem);

      const itemEl = container.querySelector(".flow-gtd-focus-completed");
      expect(itemEl).toBeTruthy();

      const textEl = itemEl?.querySelector(".flow-gtd-focus-item-text") as HTMLElement;
      expect(textEl?.classList.contains("is-completed")).toBe(true);

      // Should have checkmark indicator
      const indicator = itemEl?.querySelector(".flow-gtd-focus-completed-indicator");
      expect(indicator?.textContent).toBe("✅ ");

      // Should NOT have action buttons
      const actions = itemEl?.querySelector(".flow-gtd-focus-item-actions");
      expect(actions).toBeFalsy();
    });
  });

  describe("renderCompletedTodaySection", () => {
    it("should call getCompletedTodayItems", () => {
      (view as any).focusItems = [];
      const completedItems = (view as any).getCompletedTodayItems();

      const container = document.createElement("div");

      (view as any).renderCompletedTodaySection(container, completedItems);

      // Verify getCompletedTodayItems returns empty array for no items
      expect(completedItems).toEqual([]);
    });

    it("should not render when no completed items", () => {
      (view as any).focusItems = [];

      const container = document.createElement("div");
      const createDivSpy = jest.fn();
      (container as any).createDiv = createDivSpy;

      (view as any).renderCompletedTodaySection(container, []);

      // Should not create any divs if no completed items
      expect(createDivSpy).not.toHaveBeenCalled();
    });
  });

  describe("renderCurrentProjectsBox", () => {
    it("should not render when no current projects", () => {
      (view as any).allProjects = [
        { file: "Projects/A.md", title: "Project A", current: false },
        { file: "Projects/B.md", title: "Project B" }, // no current field
      ];

      const container = document.createElement("div");
      const createDivSpy = jest.fn();
      (container as any).createDiv = createDivSpy;

      (view as any).renderCurrentProjectsBox(container);

      expect(createDivSpy).not.toHaveBeenCalled();
    });

    it("should render box with current projects", () => {
      (view as any).allProjects = [
        { file: "Projects/A.md", title: "Project A", current: true },
        { file: "Projects/B.md", title: "Project B", current: false },
        { file: "Projects/C.md", title: "Project C", current: true },
      ];

      const container = document.createElement("div");
      const mockBox = document.createElement("div");
      const mockHeader = document.createElement("div");
      const mockList = document.createElement("div");
      const mockLinks: HTMLElement[] = [];

      (container as any).createDiv = jest.fn().mockReturnValue(mockBox);
      (mockBox as any).createEl = jest.fn().mockImplementation((tag: string, opts?: any) => {
        if (tag === "div" && opts?.cls === "flow-gtd-focus-current-projects-header") {
          mockHeader.textContent = opts?.text || "";
          return mockHeader;
        }
        if (tag === "div" && opts?.cls === "flow-gtd-focus-current-projects-list") {
          return mockList;
        }
        if (tag === "a") {
          const link = document.createElement("a");
          link.textContent = opts?.text || "";
          link.className = opts?.cls || "";
          (link as any).addEventListener = jest.fn();
          mockLinks.push(link);
          return link;
        }
        return document.createElement(tag);
      });
      (mockBox as any).createDiv = (opts?: any) => (mockBox as any).createEl("div", opts);

      (mockList as any).createEl = jest.fn().mockImplementation((tag: string, opts?: any) => {
        const link = document.createElement("a");
        link.textContent = opts?.text || "";
        link.className = opts?.cls || "";
        (link as any).addEventListener = jest.fn();
        mockLinks.push(link);
        return link;
      });

      (view as any).renderCurrentProjectsBox(container);

      // Should have created the box
      expect((container as any).createDiv).toHaveBeenCalledWith({
        cls: "flow-gtd-focus-current-projects",
      });

      // Should have header with "Current" text
      expect(mockHeader.textContent).toBe("Current");

      // Should have 2 project links (A and C are current)
      expect(mockLinks.length).toBe(2);
      expect(mockLinks[0].textContent).toBe("Project A");
      expect(mockLinks[1].textContent).toBe("Project C");
    });

    it("should make project links clickable", () => {
      (view as any).allProjects = [{ file: "Projects/A.md", title: "Project A", current: true }];

      const container = document.createElement("div");
      const mockBox = document.createElement("div");
      const mockList = document.createElement("div");
      let clickHandler: ((e: Event) => void) | null = null;

      (container as any).createDiv = jest.fn().mockReturnValue(mockBox);
      (mockBox as any).createEl = jest.fn().mockReturnValue(mockList);
      (mockBox as any).createDiv = jest.fn().mockReturnValue(mockList);
      (mockList as any).createEl = jest.fn().mockImplementation((tag: string, opts?: any) => {
        const link = document.createElement("a");
        link.textContent = opts?.text || "";
        (link as any).addEventListener = jest
          .fn()
          .mockImplementation((event: string, handler: any) => {
            if (event === "click") {
              clickHandler = handler;
            }
          });
        return link;
      });

      // Mock openFile
      const openFileSpy = jest.fn();
      (view as any).openFile = openFileSpy;

      (view as any).renderCurrentProjectsBox(container);

      // Simulate click
      expect(clickHandler).not.toBeNull();
      const mockEvent = { preventDefault: jest.fn() };
      clickHandler!(mockEvent as any);

      expect(mockEvent.preventDefault).toHaveBeenCalled();
      expect(openFileSpy).toHaveBeenCalledWith("Projects/A.md");
    });
  });

  describe("External items", () => {
    const ticket = (id: string, overrides: Partial<ExternalFocusItem> = {}): ExternalFocusItem => ({
      id,
      text: `Draft **section** ${id}`,
      sphere: "work",
      addedAt: 1000,
      external: {
        sourceName: "linear",
        sourceLabel: "Acme",
        url: `https://linear.app/acme/issue/${id}`,
        externalId: id,
      },
      contexts: [],
      ...overrides,
    });
    const vaultAction: FocusItem = {
      file: "Projects/Plan.md",
      lineNumber: 5,
      lineContent: "- [ ] Write the plan",
      text: "Write the plan",
      sphere: "work",
      isGeneral: true,
      addedAt: 1000,
      contexts: [],
    };

    // Item rows render asynchronously after onOpen returns
    const flushRendering = () => new Promise((resolve) => setTimeout(resolve, 0));

    async function openWith(items: FocusItem[]): Promise<HTMLElement> {
      mockFocusItems = items;
      await view.onOpen();
      await flushRendering();
      return view.contentEl;
    }

    function itemFor(container: HTMLElement, text: string): HTMLElement {
      const item = Array.from(container.querySelectorAll<HTMLElement>(".flow-gtd-focus-item")).find(
        (el) => el.textContent?.includes(text)
      );
      if (!item) throw new Error(`No rendered item containing ${text}`);
      return item;
    }

    function button(item: HTMLElement, title: string): HTMLButtonElement | undefined {
      return Array.from(item.querySelectorAll("button")).find((btn) => btn.title === title);
    }

    it("shows the wording as plain text with its outside id, grouped under the source label", async () => {
      const renderSpy = jest.spyOn(MarkdownRenderer, "render");
      const container = await openWith([ticket("ABC-1"), vaultAction]);

      const headings = Array.from(container.querySelectorAll("h3")).map((h) => h.textContent);
      expect(headings).toEqual(["Acme", "General actions"]);

      const item = itemFor(container, "ABC-1");
      const text = item.querySelector(".flow-gtd-focus-item-text") as HTMLElement;
      expect(text.querySelector(".flow-gtd-focus-external-id")?.textContent).toBe("ABC-1");
      expect(text.textContent).toBe("ABC-1Draft **section** ABC-1");
      expect(renderSpy).not.toHaveBeenCalledWith(
        expect.anything(),
        "Draft **section** ABC-1",
        expect.anything(),
        expect.anything(),
        expect.anything()
      );
      renderSpy.mockRestore();
    });

    it("shows the outside project under the wording when there is one", async () => {
      const container = await openWith([
        ticket("ABC-1", {
          external: {
            sourceName: "linear",
            sourceLabel: "Acme",
            url: "https://linear.app/acme/issue/ABC-1",
            externalId: "ABC-1",
            projectName: "Website relaunch",
          },
        }),
        ticket("ABC-2"),
      ]);

      const withProject = itemFor(container, "ABC-1");
      expect(withProject.querySelector(".flow-gtd-focus-external-project")?.textContent).toBe(
        "Website relaunch"
      );
      expect(
        itemFor(container, "ABC-2").querySelector(".flow-gtd-focus-external-project")
      ).toBeNull();
    });

    it("sorts outside sources by label and shows them before general actions", async () => {
      const abacus = ticket("ABACUS-1", {
        external: { ...ticket("ABACUS-1").external, sourceLabel: "Abacus" },
      });
      const container = await openWith([vaultAction, ticket("ABC-1"), abacus]);

      const headings = Array.from(container.querySelectorAll("h3")).map((h) => h.textContent);
      expect(headings).toEqual(["Abacus", "Acme", "General actions"]);
    });

    it("opens the item's link when its text is clicked", async () => {
      const open = jest.spyOn(window, "open").mockImplementation(() => null);
      const container = await openWith([ticket("ABC-1")]);

      (
        itemFor(container, "ABC-1").querySelector(".flow-gtd-focus-item-text") as HTMLElement
      ).click();

      expect(open).toHaveBeenCalledWith("https://linear.app/acme/issue/ABC-1");
      expect(mockApp.workspace.getLeaf).not.toHaveBeenCalled();
      open.mockRestore();
    });

    it("refuses to open a link that isn't a web address", async () => {
      const open = jest.spyOn(window, "open").mockImplementation(() => null);
      (Notice as any).mockConstructor.mockClear();
      const bad = ticket("ABC-1", {
        external: { ...ticket("ABC-1").external, url: "javascript:alert(1)" },
      });
      const container = await openWith([bad]);

      (
        itemFor(container, "ABC-1").querySelector(".flow-gtd-focus-item-text") as HTMLElement
      ).click();

      expect(open).not.toHaveBeenCalled();
      expect((Notice as any).mockConstructor).toHaveBeenCalledWith(
        "This item's link isn't a web address, so it can't be opened."
      );
      open.mockRestore();
    });

    it("offers editing but not converting to waiting for", async () => {
      const container = await openWith([ticket("ABC-1"), { ...vaultAction }]);

      const external = itemFor(container, "ABC-1");
      expect(button(external, "Edit wording")).toBeDefined();
      expect(button(external, "Convert to waiting for")).toBeUndefined();

      const vault = itemFor(container, "Write the plan");
      expect(button(vault, "Edit wording")).toBeUndefined();
      expect(button(vault, "Convert to waiting for")).toBeDefined();
    });

    it("shows the source label on a pinned item and offers editing there", async () => {
      const container = await openWith([ticket("ABC-1", { isPinned: true })]);

      const item = itemFor(container, "ABC-1");
      expect(item.querySelector(".flow-gtd-focus-project-name")?.textContent).toBe("Acme");
      expect(button(item, "Edit wording")).toBeDefined();
      expect(button(item, "Convert to waiting for")).toBeUndefined();
    });

    it("lists a completed item under its source label in Completed Today", async () => {
      const container = await openWith([ticket("ABC-1", { completedAt: Date.now() })]);

      const completed = itemFor(container, "ABC-1");
      expect(completed.classList.contains("flow-gtd-focus-completed")).toBe(true);
      expect(
        completed.closest(".flow-gtd-focus-sphere-section")?.querySelector("h4")?.textContent
      ).toBe("Acme");
    });

    it("completes an item without touching any vault file", async () => {
      const container = await openWith([ticket("ABC-1"), ticket("ABC-2")]);

      button(itemFor(container, "ABC-1"), "Mark as complete")!.click();
      await flushRendering();

      expect(mockFocusItems[0].completedAt).toEqual(expect.any(Number));
      expect(mockFocusItems[1].completedAt).toBeUndefined();
      expect(mockApp.vault.modify).not.toHaveBeenCalled();
      expect(mockApp.workspace.trigger).not.toHaveBeenCalled();
    });

    it("removes only the chosen item when items share a time added", async () => {
      const container = await openWith([ticket("ABC-1"), ticket("ABC-2")]);

      button(itemFor(container, "ABC-1"), "Remove from focus")!.click();
      await flushRendering();

      expect(mockFocusItems.map((item) => (item as ExternalFocusItem).id)).toEqual(["ABC-2"]);
    });

    it("pins only the chosen item", async () => {
      const container = await openWith([ticket("ABC-1"), ticket("ABC-2")]);

      button(itemFor(container, "ABC-2"), "Pin to top")!.click();
      await flushRendering();

      expect(mockFocusItems.map((item) => [(item as ExternalFocusItem).id, item.isPinned])).toEqual(
        [
          ["ABC-2", true],
          ["ABC-1", undefined],
        ]
      );
    });

    it("keeps external items through refresh without validating them", async () => {
      const validateItem = jest.fn().mockResolvedValue({ found: false });
      (view as any).validator = { validateItem };
      await openWith([ticket("ABC-1"), vaultAction]);

      await (view as any).performRefresh();

      expect(validateItem).toHaveBeenCalledTimes(1);
      expect(validateItem).toHaveBeenCalledWith(vaultAction);
      expect(mockFocusItems).toEqual([ticket("ABC-1")]);
    });

    describe("actions right after another writer changed Focus", () => {
      it("keeps the first completion time when another device completed the item first", async () => {
        const completedElsewhere = Date.now() - 1000;
        const container = await openWith([ticket("ABC-1")]);
        mockFocusItems = [ticket("ABC-1", { completedAt: completedElsewhere })];

        button(itemFor(container, "ABC-1"), "Mark as complete")!.click();
        await flushRendering();

        expect(mockFocusItems).toEqual([ticket("ABC-1", { completedAt: completedElsewhere })]);
      });

      it("finds a vault item whose line number another device updated", async () => {
        const { TFile } = require("obsidian");
        const sourceFile = new TFile();
        sourceFile.path = "Projects/Plan.md";
        mockApp.vault.getAbstractFileByPath.mockReturnValue(sourceFile);
        mockApp.vault.read.mockResolvedValue("# Plan\n\n- [ ] Other\n\n- [ ] Write the plan");
        (view as any).validator = {
          validateItem: jest.fn().mockResolvedValue({ found: true, updatedLineNumber: 5 }),
        };
        const container = await openWith([vaultAction]);
        const movedAction = { ...vaultAction, lineNumber: 5 };
        mockFocusItems = [movedAction];

        button(itemFor(container, "Write the plan"), "Mark as complete")!.click();
        await flushRendering();

        expect(mockFocusItems).toEqual([{ ...movedAction, completedAt: expect.any(Number) }]);
      });

      it("says so when a completed vault item is no longer in Focus", async () => {
        const { TFile } = require("obsidian");
        const sourceFile = new TFile();
        sourceFile.path = "Projects/Plan.md";
        mockApp.vault.getAbstractFileByPath.mockReturnValue(sourceFile);
        mockApp.vault.read.mockResolvedValue("# Plan\n\n## Next actions\n\n- [ ] Write the plan");
        (view as any).validator = { validateItem: jest.fn().mockResolvedValue({ found: true }) };
        (Notice as any).mockConstructor.mockClear();
        const container = await openWith([vaultAction]);
        mockFocusItems = [];

        button(itemFor(container, "Write the plan"), "Mark as complete")!.click();
        await flushRendering();

        expect(mockFocusItems).toEqual([]);
        expect(mockApp.workspace.trigger).not.toHaveBeenCalled();
        expect((Notice as any).mockConstructor).toHaveBeenCalledWith(
          "This action is no longer in Focus, so Focus wasn't updated. Refresh the Focus view."
        );
      });

      it("says so when an item converted to waiting for is no longer in Focus", async () => {
        const { TFile } = require("obsidian");
        const sourceFile = new TFile();
        sourceFile.path = "Projects/Plan.md";
        mockApp.vault.getAbstractFileByPath.mockReturnValue(sourceFile);
        mockApp.vault.read.mockResolvedValue("# Plan\n\n## Next actions\n\n- [ ] Write the plan");
        (view as any).validator = { validateItem: jest.fn().mockResolvedValue({ found: true }) };
        (Notice as any).mockConstructor.mockClear();
        const container = await openWith([vaultAction]);
        mockFocusItems = [];

        button(itemFor(container, "Write the plan"), "Convert to waiting for")!.click();
        await flushRendering();

        expect(mockFocusItems).toEqual([]);
        expect((Notice as any).mockConstructor).toHaveBeenCalledWith(
          "This action is no longer in Focus, so Focus wasn't updated. Refresh the Focus view."
        );
      });

      // Another plugin or a synced device writes before the view has refreshed
      const writeFromOutside = (items: FocusItem[]) => {
        mockFocusItems = items;
      };

      it("completes an external item and keeps the outside addition", async () => {
        const container = await openWith([ticket("ABC-1")]);
        writeFromOutside([ticket("ABC-1"), ticket("ABC-2")]);

        button(itemFor(container, "ABC-1"), "Mark as complete")!.click();
        await flushRendering();

        expect(mockFocusItems).toEqual([
          { ...ticket("ABC-1"), completedAt: expect.any(Number) },
          ticket("ABC-2"),
        ]);
      });

      it("keeps an outside edit to another item when editing the wording", async () => {
        const container = await openWith([ticket("ABC-1"), ticket("ABC-2")]);
        writeFromOutside([ticket("ABC-1"), ticket("ABC-2", { text: "Changed elsewhere" })]);

        button(itemFor(container, "ABC-1"), "Edit wording")!.click();
        const input = container.querySelector<HTMLInputElement>(".flow-gtd-focus-edit-input")!;
        input.value = "Write section 2";
        input.dispatchEvent(
          new input.ownerDocument.defaultView!.KeyboardEvent("keydown", { key: "Enter" })
        );
        await flushRendering();

        expect(mockFocusItems.map((item) => item.text)).toEqual([
          "Write section 2",
          "Changed elsewhere",
        ]);
      });

      it("completes a vault item and keeps the outside addition", async () => {
        const { TFile } = require("obsidian");
        const sourceFile = new TFile();
        sourceFile.path = "Projects/Plan.md";
        mockApp.vault.getAbstractFileByPath.mockReturnValue(sourceFile);
        mockApp.vault.read.mockResolvedValue("# Plan\n\n## Next actions\n\n- [ ] Write the plan");
        (view as any).validator = { validateItem: jest.fn().mockResolvedValue({ found: true }) };
        const container = await openWith([vaultAction]);
        writeFromOutside([vaultAction, ticket("ABC-2")]);

        button(itemFor(container, "Write the plan"), "Mark as complete")!.click();
        await flushRendering();

        expect(mockApp.vault.modify).toHaveBeenCalledWith(
          sourceFile,
          expect.stringContaining("- [x] Write the plan ✅")
        );
        expect(mockFocusItems).toEqual([
          { ...vaultAction, completedAt: expect.any(Number) },
          ticket("ABC-2"),
        ]);
      });

      it("removes a vault item and keeps the outside addition", async () => {
        const container = await openWith([vaultAction]);
        writeFromOutside([vaultAction, ticket("ABC-2")]);

        button(itemFor(container, "Write the plan"), "Remove from focus")!.click();
        await flushRendering();

        expect(mockFocusItems).toEqual([ticket("ABC-2")]);
      });

      it("does not bring back an item that another writer removed", async () => {
        const container = await openWith([ticket("ABC-1"), ticket("ABC-2")]);
        writeFromOutside([ticket("ABC-2")]);

        button(itemFor(container, "ABC-1"), "Pin to top")!.click();
        await flushRendering();

        expect(mockFocusItems).toEqual([ticket("ABC-2")]);
      });
    });

    describe("editing the wording", () => {
      async function startEditing(): Promise<HTMLInputElement> {
        const container = await openWith([ticket("ABC-1")]);
        button(itemFor(container, "ABC-1"), "Edit wording")!.click();
        const input = container.querySelector<HTMLInputElement>(".flow-gtd-focus-edit-input");
        if (!input) throw new Error("No edit input");
        return input;
      }

      const press = (input: HTMLInputElement, key: string) =>
        input.dispatchEvent(
          new input.ownerDocument.defaultView!.KeyboardEvent("keydown", { key, bubbles: true })
        );

      it("holds a background refresh until the edit is cancelled", async () => {
        const input = await startEditing();
        const scheduleRefresh = jest
          .spyOn(view as any, "scheduleRefresh")
          .mockImplementation(() => {});
        (mockLoadFocusItems as jest.Mock).mockClear();

        await (view as any).performRefresh();
        await view.onOpen();

        expect(mockLoadFocusItems).not.toHaveBeenCalled();
        expect(view.contentEl.contains(input)).toBe(true);
        expect(scheduleRefresh).not.toHaveBeenCalled();

        press(input, "Escape");
        expect(scheduleRefresh).toHaveBeenCalledTimes(1);
      });

      it("does not schedule a refresh on cancel when none was held", async () => {
        const input = await startEditing();
        const scheduleRefresh = jest
          .spyOn(view as any, "scheduleRefresh")
          .mockImplementation(() => {});

        press(input, "Escape");

        expect(scheduleRefresh).not.toHaveBeenCalled();
      });

      it("shows the latest file after saving an edit that held a refresh", async () => {
        const input = await startEditing();
        await (view as any).performRefresh();
        mockFocusItems = [ticket("ABC-1"), ticket("ABC-2")];

        input.value = "Write section 2";
        press(input, "Enter");
        await flushRendering();

        expect(itemFor(view.contentEl, "Write section 2")).toBeDefined();
        expect(itemFor(view.contentEl, "ABC-2")).toBeDefined();
        expect((view as any).refreshDeferred).toBe(false);
      });

      it("replaces the text with an input holding the current wording", async () => {
        const input = await startEditing();

        expect(input.value).toBe("Draft **section** ABC-1");
        expect(view.contentEl.querySelector(".flow-gtd-focus-item-text")).toBeNull();
      });

      it("saves the new wording on Enter", async () => {
        const input = await startEditing();

        input.value = "  Write section 2  ";
        press(input, "Enter");
        await flushRendering();

        expect(mockFocusItems).toEqual([{ ...ticket("ABC-1"), text: "Write section 2" }]);
        expect(itemFor(view.contentEl, "Write section 2")).toBeDefined();
      });

      it("puts the text back without saving on Escape", async () => {
        const input = await startEditing();
        (mockSaveFocusItems as jest.Mock).mockClear();

        input.value = "Something else";
        press(input, "Escape");

        expect(mockSaveFocusItems).not.toHaveBeenCalled();
        expect(view.contentEl.querySelector(".flow-gtd-focus-edit-input")).toBeNull();
        expect(itemFor(view.contentEl, "Draft **section** ABC-1")).toBeDefined();
      });

      it("refuses empty wording and keeps the input open", async () => {
        const input = await startEditing();
        (mockSaveFocusItems as jest.Mock).mockClear();

        input.value = "   ";
        press(input, "Enter");
        await flushRendering();

        expect(mockSaveFocusItems).not.toHaveBeenCalled();
        expect(view.contentEl.contains(input)).toBe(true);
        expect(input.classList.contains("is-invalid")).toBe(true);
        expect(input.getAttribute("aria-invalid")).toBe("true");
      });

      it("puts the text back when the save fails", async () => {
        const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
        const input = await startEditing();
        (mockLoadFocusItems as jest.Mock).mockRejectedValueOnce(new Error("Read failed"));

        input.value = "Write section 2";
        press(input, "Enter");
        await flushRendering();

        expect(mockFocusItems).toEqual([ticket("ABC-1")]);
        expect(view.contentEl.contains(input)).toBe(false);
        expect(itemFor(view.contentEl, "Draft **section** ABC-1")).toBeDefined();
        expect(consoleError).toHaveBeenCalledWith(
          "Failed to edit focus item",
          expect.objectContaining({ message: "Read failed" })
        );
        consoleError.mockRestore();
      });
    });
  });
});
