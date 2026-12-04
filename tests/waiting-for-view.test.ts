import { WaitingForView, WAITING_FOR_VIEW_TYPE } from "../src/waiting-for-view";
import { formatLocalDate } from "../src/local-date";
import { WorkspaceLeaf, TFile } from "obsidian";
import { WaitingForScanner, WaitingForItem } from "../src/waiting-for-scanner";
import { WaitingForValidator } from "../src/waiting-for-validator";
import { PluginSettings, DEFAULT_SETTINGS } from "../src/types";

jest.mock("../src/waiting-for-scanner");

describe("WaitingForView", () => {
  let view: WaitingForView;
  let mockLeaf: jest.Mocked<WorkspaceLeaf>;
  let mockScanner: jest.Mocked<WaitingForScanner>;
  let mockApp: any;
  let mockSettings: PluginSettings;
  let mockSaveSettings: jest.Mock;

  beforeEach(() => {
    mockLeaf = {
      view: null,
    } as unknown as jest.Mocked<WorkspaceLeaf>;

    mockApp = {
      vault: {
        getAbstractFileByPath: jest.fn(),
        read: jest.fn(),
        modify: jest.fn(),
      },
      workspace: {
        getLeaf: jest.fn(),
      },
    };

    mockSettings = {
      ...DEFAULT_SETTINGS,
      spheres: ["personal", "work"],
    };

    mockSaveSettings = jest.fn();

    view = new WaitingForView(mockLeaf as WorkspaceLeaf, mockSettings, mockSaveSettings);
    (view as any).app = mockApp;

    mockScanner = new WaitingForScanner(
      mockApp as any,
      mockSettings
    ) as jest.Mocked<WaitingForScanner>;
    (view as any).scanner = mockScanner;

    // Also replace the validator with one that uses the mock app
    (view as any).validator = new WaitingForValidator(mockApp as any);
  });

  test("should return correct view type", () => {
    expect(view.getViewType()).toBe(WAITING_FOR_VIEW_TYPE);
  });

  test("should return display text", () => {
    expect(view.getDisplayText()).toBe("Waiting for");
  });

  test("should return icon", () => {
    expect(view.getIcon()).toBe("clock");
  });

  test("should group items by file", () => {
    const items: WaitingForItem[] = [
      {
        file: "Projects/Project A.md",
        fileName: "Project A",
        lineNumber: 5,
        text: "Wait for John",
      },
      {
        file: "Projects/Project A.md",
        fileName: "Project A",
        lineNumber: 7,
        text: "Wait for Sarah",
      },
      {
        file: "Next actions.md",
        fileName: "Next actions",
        lineNumber: 3,
        text: "Wait for deployment",
      },
    ];

    const grouped = (view as any).groupItemsByFile(items);

    expect(Object.keys(grouped)).toHaveLength(2);
    expect(grouped["Projects/Project A.md"]).toHaveLength(2);
    expect(grouped["Next actions.md"]).toHaveLength(1);
  });

  test("should complete item even when line number is stale", async () => {
    // Simulate a file where a line was added above the waiting-for item
    const mockFile = Object.create(TFile.prototype);
    mockFile.path = "Projects/Project.md";

    // Original file had the waiting-for item at line 3
    // But a new line was added at the top, so it's now at line 4
    const fileContent = [
      "# New line added at top",
      "",
      "## Next actions",
      "- [w] Wait for review #sphere/work",
      "",
    ].join("\n");

    mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
    mockApp.vault.read.mockResolvedValue(fileContent);

    const item: WaitingForItem = {
      file: "Projects/Project.md",
      fileName: "Project",
      lineNumber: 3, // Stale - it's actually at line 4 now
      lineContent: "- [w] Wait for review #sphere/work", // Full line for validation
      text: "Wait for review",
    };

    await (view as any).toggleItemComplete(item);

    // Verify file was modified with the correct line changed and completion date added
    expect(mockApp.vault.modify).toHaveBeenCalled();
    const modifyCall = mockApp.vault.modify.mock.calls[0];
    expect(modifyCall[0]).toBe(mockFile);

    const modifiedContent = modifyCall[1];
    const modifiedLines = modifiedContent.split("\n");

    // Check the task was marked complete
    expect(modifiedLines[3]).toMatch(
      /^- \[x\] Wait for review #sphere\/work ✅ \d{4}-\d{2}-\d{2}$/
    );
  });

  test("should add completion date when marking item complete", async () => {
    const mockFile = Object.create(TFile.prototype);
    mockFile.path = "Test.md";

    const fileContent = "- [w] Test waiting item #sphere/work";

    mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
    mockApp.vault.read.mockResolvedValue(fileContent);

    const item: WaitingForItem = {
      file: "Test.md",
      fileName: "Test",
      lineNumber: 1,
      lineContent: "- [w] Test waiting item #sphere/work",
      text: "Test waiting item",
    };

    await (view as any).toggleItemComplete(item);

    expect(mockApp.vault.modify).toHaveBeenCalled();
    const modifiedContent = mockApp.vault.modify.mock.calls[0][1];

    // Verify completion date format YYYY-MM-DD
    expect(modifiedContent).toMatch(
      /^- \[x\] Test waiting item #sphere\/work ✅ \d{4}-\d{2}-\d{2}$/
    );

    // Verify it's today's date
    const today = formatLocalDate(new Date());
    expect(modifiedContent).toContain(`✅ ${today}`);
  });

  describe("with the Tasks plugin enabled", () => {
    const completeWithTasks = async (tasksResult: string) => {
      const toggle = jest.fn().mockReturnValue(tasksResult);
      mockApp.plugins = {
        plugins: { "obsidian-tasks-plugin": { apiV1: { executeToggleTaskDoneCommand: toggle } } },
      };
      const mockFile = Object.create(TFile.prototype);
      mockFile.path = "Test.md";
      mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
      mockApp.vault.read.mockResolvedValue(
        "- [ ] Before\n- [w] Hear back from the bank 🔁 every week\n- [ ] After"
      );

      const item: WaitingForItem = {
        file: "Test.md",
        fileName: "Test",
        lineNumber: 2,
        lineContent: "- [w] Hear back from the bank 🔁 every week",
        text: "Hear back from the bank",
      };

      await (view as any).toggleItemComplete(item);

      expect(toggle).toHaveBeenCalledWith("- [ ] Hear back from the bank 🔁 every week", "Test.md");
      return mockApp.vault.modify.mock.calls[0][1] as string;
    };

    test("removes the line when Tasks deletes the completed task", async () => {
      expect(await completeWithTasks("")).toBe("- [ ] Before\n- [ ] After");
    });

    test("writes the next occurrence Tasks adds for a recurring task", async () => {
      const content = await completeWithTasks(
        "- [x] Hear back from the bank 🔁 every week ✅ 2026-12-04\n" +
          "- [ ] Hear back from the bank 🔁 every week 📅 2026-12-11"
      );

      expect(content).toBe(
        "- [ ] Before\n" +
          "- [x] Hear back from the bank 🔁 every week ✅ 2026-12-04\n" +
          "- [ ] Hear back from the bank 🔁 every week 📅 2026-12-11\n" +
          "- [ ] After"
      );
    });
  });

  describe("sphere filtering", () => {
    test("should show all items when all spheres are selected", () => {
      const items: WaitingForItem[] = [
        {
          file: "Projects/Work.md",
          fileName: "Work",
          lineNumber: 5,
          lineContent: "- [w] Wait for approval",
          text: "Wait for approval",
          sphere: "work",
        },
        {
          file: "Projects/Personal.md",
          fileName: "Personal",
          lineNumber: 3,
          lineContent: "- [w] Wait for delivery",
          text: "Wait for delivery",
          sphere: "personal",
        },
        {
          file: "Notes.md",
          fileName: "Notes",
          lineNumber: 2,
          lineContent: "- [w] Wait for something",
          text: "Wait for something",
          sphere: undefined,
        },
      ];

      (view as any).selectedSpheres = ["personal", "work"];
      const filtered = (view as any).filterItemsBySphere(items);

      expect(filtered).toHaveLength(3); // Shows all including items without sphere
    });

    test("should filter items by selected sphere", () => {
      const items: WaitingForItem[] = [
        {
          file: "Projects/Work.md",
          fileName: "Work",
          lineNumber: 5,
          lineContent: "- [w] Wait for approval",
          text: "Wait for approval",
          sphere: "work",
        },
        {
          file: "Projects/Personal.md",
          fileName: "Personal",
          lineNumber: 3,
          lineContent: "- [w] Wait for delivery",
          text: "Wait for delivery",
          sphere: "personal",
        },
      ];

      (view as any).selectedSpheres = ["work"];
      const filtered = (view as any).filterItemsBySphere(items);

      expect(filtered).toHaveLength(1);
      expect(filtered[0].sphere).toBe("work");
    });

    test("should filter items by single sphere when not all selected", () => {
      const items: WaitingForItem[] = [
        {
          file: "Projects/Work.md",
          fileName: "Work",
          lineNumber: 5,
          lineContent: "- [w] Wait for approval",
          text: "Wait for approval",
          sphere: "work",
        },
        {
          file: "Projects/Personal.md",
          fileName: "Personal",
          lineNumber: 3,
          lineContent: "- [w] Wait for delivery",
          text: "Wait for delivery",
          sphere: "personal",
        },
      ];

      // Select only work (not all spheres)
      (view as any).selectedSpheres = ["work"];
      const filtered = (view as any).filterItemsBySphere(items);

      expect(filtered).toHaveLength(1);
      expect(filtered[0].sphere).toBe("work");
    });

    test("should exclude items without sphere when filtering", () => {
      const items: WaitingForItem[] = [
        {
          file: "Projects/Work.md",
          fileName: "Work",
          lineNumber: 5,
          lineContent: "- [w] Wait for approval",
          text: "Wait for approval",
          sphere: "work",
        },
        {
          file: "Notes.md",
          fileName: "Notes",
          lineNumber: 3,
          lineContent: "- [w] Wait for something",
          text: "Wait for something",
          sphere: undefined,
        },
      ];

      (view as any).selectedSpheres = ["work"];
      const filtered = (view as any).filterItemsBySphere(items);

      expect(filtered).toHaveLength(1);
      expect(filtered[0].sphere).toBe("work");
    });

    test("should toggle sphere filter selection", () => {
      (view as any).selectedSpheres = [];

      // Toggle work sphere on
      (view as any).toggleSphereFilter("work");
      expect((view as any).selectedSpheres).toEqual(["work"]);

      // Toggle work sphere off
      (view as any).toggleSphereFilter("work");
      expect((view as any).selectedSpheres).toEqual([]);
    });

    test("should toggle multiple sphere filters independently", () => {
      (view as any).selectedSpheres = [];

      // Toggle work on
      (view as any).toggleSphereFilter("work");
      expect((view as any).selectedSpheres).toEqual(["work"]);

      // Toggle personal on
      (view as any).toggleSphereFilter("personal");
      expect((view as any).selectedSpheres).toEqual(["work", "personal"]);

      // Toggle work off
      (view as any).toggleSphereFilter("work");
      expect((view as any).selectedSpheres).toEqual(["personal"]);
    });
  });

  describe("view state persistence", () => {
    test("should persist selectedSpheres in getState", () => {
      (view as any).selectedSpheres = ["work"];

      const state = view.getState();

      expect(state.selectedSpheres).toEqual(["work"]);
    });

    test("should persist empty selectedSpheres array in getState", () => {
      (view as any).selectedSpheres = [];

      const state = view.getState();

      expect(state.selectedSpheres).toEqual([]);
    });

    test("should restore selectedSpheres from setState", async () => {
      await view.setState({ selectedSpheres: ["personal"] }, {});

      expect((view as any).selectedSpheres).toEqual(["personal"]);
    });

    test("should restore multiple selectedSpheres from setState", async () => {
      await view.setState({ selectedSpheres: ["work", "personal"] }, {});

      expect((view as any).selectedSpheres).toEqual(["work", "personal"]);
    });

    test("should handle undefined selectedSpheres in setState", async () => {
      (view as any).selectedSpheres = ["work"];

      // setState with no selectedSpheres should not change the existing value
      await view.setState({}, {});

      expect((view as any).selectedSpheres).toEqual(["work"]);
    });

    test("should handle empty state object in setState", async () => {
      (view as any).selectedSpheres = ["personal"];

      await view.setState({}, {});

      // Should preserve existing state when empty object passed
      expect((view as any).selectedSpheres).toEqual(["personal"]);
    });
  });
});
