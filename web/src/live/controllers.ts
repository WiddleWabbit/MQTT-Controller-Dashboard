const PREFIX = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/**
 * Why a new controller cannot be added, or an empty string when it can.
 *
 * @param name - Display name from the lightbox.
 * @param prefix - MQTT prefix from the lightbox.
 * @param prefixes - Prefixes already listed.
 * @returns The error sentence, or "" when the pair can be sent.
 */
export function addControllerError(name: string, prefix: string, prefixes: string[]): string {
  const trimmed = name.trim();
  if (trimmed === "" || name.includes("\n") || name.includes("\r") || trimmed.length > 64) {
    return "Enter a name.";
  }
  const topic = prefix.trim();
  if (!PREFIX.test(topic)) {
    return "The prefix must start with a letter or number, then only letters, numbers, _ or -.";
  }
  if (prefixes.includes(topic)) {
    return "That prefix is already listed.";
  }
  return "";
}

/**
 * The name to save, or null when the typed text should be discarded.
 *
 * A blank name leaves the previous name. The MQTT prefix is not part of this.
 *
 * @param raw - Typed display name.
 * @returns The trimmed name, or null when it is blank, too long, or has a newline.
 */
export function keptControllerName(raw: string): string | null {
  if (raw.includes("\n") || raw.includes("\r")) {
    return null;
  }
  const name = raw.trim();
  if (name === "" || name.length > 64) {
    return null;
  }
  return name;
}

/** What the hardware page shows after a controller delete. */
export type DeleteControllerOutcome = {
  notice: string;
  loginMessage: string;
};

/**
 * Sentence shown before a controller is deleted.
 *
 * @param prefix - Controller topic prefix.
 * @returns The confirm prompt.
 */
export function deleteControllerPrompt(prefix: string): string {
  return `Delete ${prefix}?`;
}

/**
 * Names of the yard blocks still linked to one controller.
 *
 * @param prefix - Controller topic prefix.
 * @param bindings - Stored links.
 * @param objects - Yard objects, used for the names.
 * @returns One name per link on that prefix. An unknown object uses its id.
 */
export function linkedNames(
  prefix: string,
  bindings: { prefix: string; object_id: string }[],
  objects: { id: string; name: string }[],
): string[] {
  const names = new Map(objects.map((object) => [object.id, object.name]));
  return bindings
    .filter((item) => item.prefix === prefix)
    .map((item) => names.get(item.object_id) ?? item.object_id);
}

/**
 * Sentence shown when delete is refused because a block is still linked.
 *
 * @param names - Yard block names on that prefix.
 * @returns The notice. An empty list is the fallback when the names are not loaded.
 */
export function deleteBlockedNotice(names: string[]): string {
  if (names.length === 0) {
    return "A block on this controller is still linked.";
  }
  return `Still linked to ${names.join(", ")}.`;
}

/**
 * Turn a delete response into the notice, or a login prompt.
 *
 * A 204 clears the notice. A 401 asks the operator to log in. A 409 means
 * some block is still linked to the prefix. A 404 means the prefix is
 * already gone.
 *
 * @param status - HTTP status from `DELETE /api/controllers/{prefix}`.
 * @returns The notice and, when the session is missing, the login sentence.
 */
export function deleteControllerOutcome(status: number): DeleteControllerOutcome {
  if (status === 204) {
    return { notice: "", loginMessage: "" };
  }
  if (status === 401) {
    return { notice: "", loginMessage: "Log in to delete a controller." };
  }
  if (status === 409) {
    return { notice: deleteBlockedNotice([]), loginMessage: "" };
  }
  if (status === 404) {
    return { notice: "That controller is already gone.", loginMessage: "" };
  }
  return { notice: "The controller was not deleted.", loginMessage: "" };
}
