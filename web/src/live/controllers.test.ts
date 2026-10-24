import { describe, expect, it } from "vitest";
import {
  deleteBlockedNotice,
  deleteControllerOutcome,
  deleteControllerPrompt,
  linkedNames,
} from "./controllers";

describe("deleteControllerPrompt", () => {
  it("asks to delete that prefix", () => {
    expect(deleteControllerPrompt("watering")).toBe("Delete watering?");
  });
});

describe("linkedNames", () => {
  it("names every block still linked to the prefix", () => {
    expect(
      linkedNames(
        "watering",
        [
          { prefix: "watering", object_id: "controller-board" },
          { prefix: "shed", object_id: "other" },
        ],
        [
          { id: "controller-board", name: "Controller" },
          { id: "other", name: "Shed" },
        ],
      ),
    ).toEqual(["Controller"]);
  });
});

describe("deleteBlockedNotice", () => {
  it("names the one block that is still linked", () => {
    expect(deleteBlockedNotice(["Controller"])).toBe("Still linked to Controller.");
  });

  it("names every block that is still linked", () => {
    expect(deleteBlockedNotice(["Controller", "Garden"])).toBe(
      "Still linked to Controller, Garden.",
    );
  });
});

describe("deleteControllerOutcome", () => {
  it("clears the notice after a delete", () => {
    expect(deleteControllerOutcome(204)).toEqual({ notice: "", loginMessage: "" });
  });

  it("asks for a login when the session is gone", () => {
    expect(deleteControllerOutcome(401)).toEqual({
      notice: "",
      loginMessage: "Log in to delete a controller.",
    });
  });

  it("says a block is still linked when the names are not loaded", () => {
    expect(deleteControllerOutcome(409).notice).toBe("A block on this controller is still linked.");
    expect(deleteControllerOutcome(409).loginMessage).toBe("");
  });

  it("says the controller is already gone", () => {
    expect(deleteControllerOutcome(404).notice).toBe("That controller is already gone.");
  });

  it("says the delete was not accepted for any other status", () => {
    expect(deleteControllerOutcome(500).notice).toBe("The controller was not deleted.");
    expect(deleteControllerOutcome(400).notice).toBe("The controller was not deleted.");
  });
});
