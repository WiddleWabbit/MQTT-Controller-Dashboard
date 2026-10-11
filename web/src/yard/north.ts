import { rotateNorth } from "./frame";
import type { YardLayout } from "./types";

/** Documents and notice after one compass click. */
export interface NorthClick {
  /** Saved layout to show. The same object when the click does not store a heading. */
  layout: YardLayout | null;
  /** Editor draft to show. The same object when the click does not turn the draft. */
  draft: YardLayout | null;
  /** Empty when the click is allowed. */
  notice: string;
  /** True when the saved layout should be written now. */
  save: boolean;
}

/**
 * Step north by one eighth turn, or explain why it stays.
 *
 * While Edit yard is open, only the draft turns. Signed in, the saved
 * layout turns and is written. Signed out, the heading stays and the
 * notice asks for a login.
 *
 * @param input - Auth, whether the editor is open, and the two documents.
 * @param input.authenticated - True when the operator is signed in.
 * @param input.editing - True while Edit yard is open.
 * @param input.layout - Saved yard, or null before bootstrap.
 * @param input.draft - Editor draft, or null when edit mode is closed.
 * @returns The documents to show, whether to save, and a notice.
 */
export function northClick(input: {
  authenticated: boolean;
  editing: boolean;
  layout: YardLayout | null;
  draft: YardLayout | null;
}): NorthClick {
  if (input.editing && input.draft !== null) {
    return {
      layout: input.layout,
      draft: { ...input.draft, north: rotateNorth(input.draft.north ?? 0) },
      notice: "",
      save: false,
    };
  }
  if (!input.authenticated) {
    return { layout: input.layout, draft: input.draft, notice: "Log in to set north.", save: false };
  }
  if (input.layout === null) {
    return { layout: null, draft: input.draft, notice: "", save: false };
  }
  return {
    layout: { ...input.layout, north: rotateNorth(input.layout.north ?? 0) },
    draft: input.draft,
    notice: "",
    save: true,
  };
}
