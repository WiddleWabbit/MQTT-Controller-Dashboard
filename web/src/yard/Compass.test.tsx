import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Compass } from "./Compass";
import { YardView } from "./YardView";
import type { YardLayout } from "./types";

const layout: YardLayout = { revision: 1, objects: [] };

describe("Compass", () => {
  it("draws a north control whose needle follows the home camera", () => {
    const html = renderToStaticMarkup(<Compass north={0} onRotate={() => undefined} />);
    expect(html).toContain('aria-label="North"');
    expect(html).toContain('class="compass"');
    expect(html).toContain("rotate(60.0deg)");
    const turned = renderToStaticMarkup(<Compass north={90} onRotate={() => undefined} />);
    expect(turned).not.toContain("rotate(60.0deg)");
    const yawed = renderToStaticMarkup(<Compass north={0} back={[1, 1, -1]} onRotate={() => undefined} />);
    expect(yawed).toContain("rotate(120.0deg)");
  });
});

describe("YardView compass", () => {
  it("leaves the compass to the corner tools", () => {
    const editing = renderToStaticMarkup(
      <YardView layout={layout} bindings={[]} reported={[]} levels={[]} editing />,
    );
    expect(editing).not.toContain('aria-label="North"');
    const viewing = renderToStaticMarkup(
      <YardView layout={layout} bindings={[]} reported={[]} levels={[]} editing={false} />,
    );
    expect(viewing).not.toContain('aria-label="North"');
  });
});
