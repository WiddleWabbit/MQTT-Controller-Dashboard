import { useLayoutEffect, useRef, useState } from "react";
import * as THREE from "three";
import { dragPosition } from "../editor/edit";
import type { ReportedChannel } from "../live/types";
import { activeObjectIds } from "./activity";
import { GROUND_COLOUR } from "./colours";
import { blocksFromLayout, highlightedObjectIds, homePose } from "./poses";
import { applyPose, buildYard, pulsePumps } from "./scene";
import type { BindingItem, CameraPose, GridPoint, YardLayout } from "./types";

/** One tank fill carried on the live snapshot. */
export interface TankLevelView {
  object_id: string;
  litres: number | null;
  fill_fraction: number;
  raw: number | null;
}

/**
 * Draw the yard. The ground and the blocks are added in the same pass.
 *
 * @param props - Layout, bindings, and the latest reports.
 * @param props.layout - Yard document.
 * @param props.bindings - Links from objects to hardware.
 * @param props.reported - Channel rows from the live snapshot.
 * @param props.levels - Tank fills already computed by the server.
 * @param props.editing - When true, a pointer drag moves the grabbed block on the ground.
 * @param props.selectedId - Selection owned by the page. Omit it to keep selection local.
 * @param props.onSelect - Called when a block or the ground is clicked.
 * @param props.onMoveObject - Called with the snapped minimum corner while dragging.
 * @returns The full-page canvas.
 */
export function YardView(props: {
  layout: YardLayout;
  bindings: BindingItem[];
  reported: ReportedChannel[];
  levels: TankLevelView[];
  editing?: boolean;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  onMoveObject?: (id: string, position: GridPoint) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [internalSelected, setInternalSelected] = useState<string | null>(null);
  const selected = props.onSelect !== undefined ? (props.selectedId ?? null) : internalSelected;
  const [failed, setFailed] = useState(false);
  const model = useRef({ ...props, selected });
  model.current = { ...props, selected };
  const view = useRef<{ rebuild: () => void } | null>(null);
  const lockedPose = useRef<CameraPose | null>(null);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host === null) {
      return;
    }
    // Development runs this effect twice. Creating a context and then releasing
    // it makes the next WebGLRenderer read precision from a null format. The
    // timer lets that first run cancel before a context exists. The canvas is
    // one the renderer owns, so a later run does not reuse a dead context.
    let renderer: THREE.WebGLRenderer | undefined;
    let observer: ResizeObserver | undefined;
    let frame = 0;
    let alive = true;
    let detachPointer: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      if (!alive) {
        return;
      }
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true });
      } catch {
        setFailed(true);
        return;
      }
      const canvas = renderer.domElement;
      canvas.setAttribute("aria-label", "Yard");
      host.appendChild(canvas);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.setClearColor(GROUND_COLOUR);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      const scene = new THREE.Scene();
      const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 4000);
      const clock = new THREE.Clock();
      const drawing = renderer;
      const rebuild = () => {
        if (!alive) {
          return;
        }
        const current = model.current;
        const blocks = blocksFromLayout(current.layout);
        const fillById = new Map(current.levels.map((level) => [level.object_id, level.fill_fraction]));
        buildYard(scene, {
          blocks,
          fillById,
          activeIds: activeObjectIds(blocks, current.bindings, current.reported),
          highlightedIds: new Set(
            highlightedObjectIds(current.selected, current.layout.objects, current.bindings),
          ),
        });
        const width = host.clientWidth || canvas.clientWidth || 1;
        const height = host.clientHeight || canvas.clientHeight || 1;
        drawing.setSize(width, height, false);
        if (model.current.editing !== true) {
          lockedPose.current = null;
        } else if (lockedPose.current === null) {
          lockedPose.current = homePose(blocks);
        }
        applyPose(camera, lockedPose.current ?? homePose(blocks), width, height);
        drawing.render(scene, camera);
      };
      view.current = { rebuild };
      rebuild();
      observer = new ResizeObserver(() => rebuild());
      observer.observe(host);
      const loop = () => {
        if (!alive) {
          return;
        }
        frame = window.requestAnimationFrame(loop);
        pulsePumps(scene, clock.getElapsedTime());
        drawing.render(scene, camera);
      };
      loop();
      const raycaster = new THREE.Raycaster();
      const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const pointer = new THREE.Vector2();
      let drag: { id: string; start: GridPoint; startHit: { x: number; z: number } } | null = null;
      const aim = (event: PointerEvent): boolean => {
        const rect = canvas.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) {
          return false;
        }
        pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        return true;
      };
      const groundHit = (): { x: number; z: number } | null => {
        const point = new THREE.Vector3();
        if (raycaster.ray.intersectPlane(groundPlane, point) === null) {
          return null;
        }
        return { x: point.x, z: point.z };
      };
      const choose = (id: string | null) => {
        const current = model.current;
        if (current.onSelect !== undefined) {
          current.onSelect(id);
        } else {
          setInternalSelected(id);
        }
      };
      const onPointerDown = (event: PointerEvent) => {
        if (!aim(event)) {
          return;
        }
        const hits = raycaster.intersectObjects(scene.children, true);
        const found = hits.find((hit) => typeof hit.object.userData.objectId === "string");
        const id = found === undefined ? null : String(found.object.userData.objectId);
        choose(id);
        drag = null;
        if (model.current.editing !== true || id === null || model.current.onMoveObject === undefined) {
          return;
        }
        const hit = groundHit();
        const object = model.current.layout.objects.find((item) => item.id === id);
        if (hit === null || object === undefined) {
          return;
        }
        drag = { id, start: object.position, startHit: hit };
        canvas.setPointerCapture(event.pointerId);
      };
      const onPointerMove = (event: PointerEvent) => {
        const current = drag;
        const move = model.current.onMoveObject;
        if (current === null || move === undefined || !aim(event)) {
          return;
        }
        const hit = groundHit();
        if (hit === null) {
          return;
        }
        move(current.id, dragPosition(current.start, current.startHit, hit));
      };
      const onPointerUp = () => {
        drag = null;
      };
      canvas.addEventListener("pointerdown", onPointerDown);
      canvas.addEventListener("pointermove", onPointerMove);
      canvas.addEventListener("pointerup", onPointerUp);
      detachPointer = () => {
        canvas.removeEventListener("pointerdown", onPointerDown);
        canvas.removeEventListener("pointermove", onPointerMove);
        canvas.removeEventListener("pointerup", onPointerUp);
      };
    }, 0);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      view.current = null;
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      detachPointer?.();
      if (renderer !== undefined) {
        const canvas = renderer.domElement;
        renderer.dispose();
        canvas.remove();
      }
    };
  }, []);

  useLayoutEffect(() => {
    view.current?.rebuild();
  }, [props.layout, props.bindings, props.reported, props.levels, props.editing, selected]);

  return (
    <section className="yard">
      {failed ? <p className="warn yard-fail">The yard view could not start in this browser.</p> : null}
      <div ref={hostRef} className="yard-view" />
    </section>
  );
}
