import { describe, expect, it } from "vitest";
import {
  cameraCloseUp,
  cameraFocusId,
  phoneLayout,
  scheduleListVisible,
  scheduleSummaryVisible,
  scheduleToggleVisible,
  widePage,
  yardScheduleFocus,
  zoomToggleVisible,
} from "./sheets";

describe("phoneLayout", () => {
  it("uses the phone frame at 700px and the desktop frame above that", () => {
    expect(phoneLayout(700)).toBe(true);
    expect(phoneLayout(701)).toBe(false);
    expect(phoneLayout(1200)).toBe(false);
  });
});

describe("widePage", () => {
  it("gives Hardware, Schedules, Reports, and Settings the full width beside the rail", () => {
    expect(widePage("hardware")).toBe(true);
    expect(widePage("schedules")).toBe(true);
    expect(widePage("reports")).toBe(true);
    expect(widePage("settings")).toBe(true);
  });

  it("keeps the yard and the object pages on the narrow card", () => {
    for (const page of ["yard", "tank", "zone", "pump", "controller"]) {
      expect(widePage(page)).toBe(false);
    }
  });
});

describe("scheduleListVisible", () => {
  it("keeps the list current on the Schedules page", () => {
    expect(scheduleListVisible("schedules", false)).toBe(true);
    expect(scheduleListVisible("schedules", true)).toBe(true);
  });

  it("keeps the list current while the summary is open on a narrow page", () => {
    for (const page of ["yard", "tank", "zone", "pump"]) {
      expect(scheduleListVisible(page, true)).toBe(true);
    }
  });

  it("leaves the list alone when the summary is shut or a full page hides it", () => {
    expect(scheduleListVisible("yard", false)).toBe(false);
    expect(scheduleListVisible("settings", true)).toBe(false);
    expect(scheduleListVisible("settings", false)).toBe(false);
    expect(scheduleListVisible("hardware", true)).toBe(false);
    expect(scheduleListVisible("hardware", false)).toBe(false);
    expect(scheduleListVisible("reports", true)).toBe(false);
    expect(scheduleListVisible("reports", false)).toBe(false);
    expect(scheduleListVisible("controller", true)).toBe(false);
    expect(scheduleListVisible("controller", false)).toBe(false);
  });
});

describe("scheduleToggleVisible", () => {
  it("hides the clock on the controller page and on the full-width pages", () => {
    expect(scheduleToggleVisible("controller")).toBe(false);
    expect(scheduleToggleVisible("schedules")).toBe(false);
    expect(scheduleToggleVisible("hardware")).toBe(false);
    expect(scheduleToggleVisible("reports")).toBe(false);
    expect(scheduleToggleVisible("settings")).toBe(false);
  });

  it("keeps the clock on the yard and the other object pages", () => {
    for (const page of ["yard", "tank", "zone", "pump"]) {
      expect(scheduleToggleVisible(page)).toBe(true);
    }
  });
});

describe("scheduleSummaryVisible", () => {
  it("draws the summary only while the clock's choice is open on a page that shows the clock", () => {
    expect(scheduleSummaryVisible("yard", true)).toBe(true);
    expect(scheduleSummaryVisible("tank", true)).toBe(true);
    expect(scheduleSummaryVisible("yard", false)).toBe(false);
    expect(scheduleSummaryVisible("controller", true)).toBe(false);
    expect(scheduleSummaryVisible("hardware", true)).toBe(false);
    expect(scheduleSummaryVisible("schedules", true)).toBe(false);
    expect(scheduleSummaryVisible("reports", true)).toBe(false);
    expect(scheduleSummaryVisible("settings", true)).toBe(false);
  });
});

describe("zoomToggleVisible", () => {
  it("shows the close-up button only on the object pages", () => {
    for (const page of ["tank", "zone", "pump", "controller"]) {
      expect(zoomToggleVisible(page)).toBe(true);
    }
    for (const page of ["yard", "hardware", "schedules", "reports", "settings"]) {
      expect(zoomToggleVisible(page)).toBe(false);
    }
  });
});

describe("cameraCloseUp", () => {
  it("leaves the camera on the overview only for a zoomed-out object page", () => {
    expect(cameraCloseUp("tank", false)).toBe(false);
    expect(cameraCloseUp("zone", false)).toBe(false);
    expect(cameraCloseUp("pump", false)).toBe(false);
    expect(cameraCloseUp("controller", false)).toBe(false);
    expect(cameraCloseUp("tank", true)).toBe(true);
    expect(cameraCloseUp("yard", false)).toBe(true);
    expect(cameraCloseUp("hardware", false)).toBe(true);
  });
});

describe("cameraFocusId", () => {
  it("frames the block while an object page is zoomed in", () => {
    expect(cameraFocusId("tank", "rain", true, false)).toBe("rain");
    expect(cameraFocusId("controller", "board", true, false)).toBe("board");
  });

  it("stays on the overview when that page is zoomed out or the yard is being edited", () => {
    expect(cameraFocusId("tank", "rain", false, false)).toBeNull();
    expect(cameraFocusId("zone", "lawn", false, false)).toBeNull();
    expect(cameraFocusId("pump", "main", false, false)).toBeNull();
    expect(cameraFocusId("controller", "board", false, false)).toBeNull();
    expect(cameraFocusId("tank", "rain", true, true)).toBeNull();
  });

  it("leaves other pages on whatever block they already frame", () => {
    expect(cameraFocusId("yard", null, false, false)).toBeNull();
    expect(cameraFocusId("hardware", "rain", false, false)).toBe("rain");
    expect(cameraFocusId("settings", null, false, false)).toBeNull();
  });
});

describe("yardScheduleFocus", () => {
  it("uses the summary choice while the summary is open", () => {
    expect(yardScheduleFocus("yard", null, true, "soak")).toBe("soak");
    expect(yardScheduleFocus("tank", "morning", true, "soak")).toBe("soak");
    expect(yardScheduleFocus("zone", null, true, "soak")).toBe("soak");
    expect(yardScheduleFocus("pump", null, true, "soak")).toBe("soak");
  });

  it("draws no chosen schedule when the summary is shut", () => {
    expect(yardScheduleFocus("yard", null, false, "soak")).toBeNull();
    expect(yardScheduleFocus("settings", "morning", false, "soak")).toBeNull();
  });

  it("ignores the summary on pages that hide it", () => {
    expect(yardScheduleFocus("controller", null, true, "soak")).toBeNull();
    expect(yardScheduleFocus("hardware", null, true, "soak")).toBeNull();
    expect(yardScheduleFocus("reports", null, true, "soak")).toBeNull();
    expect(yardScheduleFocus("settings", null, true, "soak")).toBeNull();
  });

  it("uses the Schedules page choice and ignores the summary", () => {
    expect(yardScheduleFocus("schedules", "morning", true, "soak")).toBe("morning");
    expect(yardScheduleFocus("schedules", null, true, "soak")).toBeNull();
  });
});
