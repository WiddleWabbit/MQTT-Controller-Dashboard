import { useLayoutEffect, useRef, useState } from "react";
import * as THREE from "three";
import { rotateQuarter } from "../editor/edit";
import { buildGizmo, handleName, placeMoveHandle } from "../editor/gizmo";
import { axisPlaneNormal, dragAlongAxis, rayPlanePoint, resizeFromAxisDrag } from "../editor/handles";
import { dragPosition } from "../editor/edit";
import type { DesiredBit, ReportedChannel } from "../live/types";
import { activeObjectIds } from "./activity";
import { fieldBackground, type YardStyle } from "./appearance";
import { shellViewKey } from "./building";
import { LIVE_WEATHER, type WeatherName } from "./daylight";
import { cameraBack, cameraBackKey } from "./frame";
import { drawYardLinks, type LinkSchedule } from "./links";
import {
  emptyNavigation,
  framedBlock,
  navigationAllowed,
  orbitNavigation,
  panNavigation,
  settleNavigation,
  type CameraNavigation,
} from "./navigate";
import { blocksFromLayout, focusPose, highlightedObjectIds, homePose, lerpPose, shiftAside } from "./poses";
import { linkFootprints } from "./route";
import {
  applyPose,
  buildYard,
  frameContinues,
  pulseLinks,
  pulsePumps,
  sceneHasPulse,
  updateBuildingViews,
  type YardModel,
} from "./scene";
import type { BindingItem, CameraPose, GridPoint, SceneObject, YardLayout } from "./types";
import { flightProgress } from "./walk";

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
 * @param props.desired - Wanted pump and solenoid bits. Omitted means nothing is wanted.
 * @param props.schedules - Schedule rows. Omitted draws no running line.
 * @param props.focusScheduleId - Schedule chosen on the Schedules page or in
 *   the bottom summary. Null draws lines only for a run that is starting,
 *   running, or stopping.
 * @param props.levels - Tank fills already computed by the server.
 * @param props.editing - When true, a pointer drag moves the grabbed block on the ground.
 *   Middle-drag pans and right-drag orbits. Leaving edit flies back to the home pose.
 * @param props.focusId - Block the page is showing. It stays solid, and a tank
 *   is drawn open with its water. The other blocks fade. Its lines are drawn.
 *   Null is a solid closed yard. The close-up flies the camera to this block
 *   on the home diagonal, framed with a margin of ground, then shifted into
 *   the open part of the page.
 * @param props.closeUp - False keeps the camera on the home pose while the
 *   focused block is still drawn. Omitted frames the block. On the overview
 *   and while editing, the middle button pans and the right button orbits.
 * @param props.selectedId - Selection owned by the page. Omit it to keep selection local.
 * @param props.onSelect - Called when a block or the ground is clicked.
 * @param props.onMoveObject - Called with the snapped minimum corner while the move handle is dragged.
 * @param props.onChangeObject - Called when a size arrow or a rotate button edits the block.
 * @returns The full-page canvas.
 */
export function YardView(props: {
  layout: YardLayout;
  bindings: BindingItem[];
  reported: ReportedChannel[];
  /** Wanted pump and solenoid bits. Omitted means nothing is wanted. */
  desired?: readonly DesiredBit[];
  /** Schedules, including idle ones. Omitted means none. */
  schedules?: readonly LinkSchedule[];
  /** Schedule chosen on the Schedules page or in the summary. Omitted draws only active runs. */
  focusScheduleId?: string | null;
  levels: TankLevelView[];
  editing?: boolean;
  /** Elevation and azimuth. Null keeps the daytime rig. */
  sun?: { elevation: number; azimuth: number } | null;
  /** Forecast grade. Omitted keeps the yard clear. */
  weather?: WeatherName;
  /** Infographic or pale. Omitted means infographic. */
  style?: YardStyle;
  /** Called with the sky CSS when the sun's place on screen changes. */
  onField?: (field: string) => void;
  /** Called with the direction from the look-at point to the camera. */
  onView?: (back: readonly [number, number, number]) => void;
  focusId?: string | null;
  /** False leaves the camera on the yard overview. Omitted frames `focusId`. */
  closeUp?: boolean;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  onMoveObject?: (id: string, position: GridPoint) => void;
  onChangeObject?: (object: SceneObject) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [internalSelected, setInternalSelected] = useState<string | null>(null);
  const selected = props.onSelect !== undefined ? (props.selectedId ?? null) : internalSelected;
  const [failed, setFailed] = useState(false);
  const model = useRef({ ...props, selected });
  model.current = { ...props, selected };
  const view = useRef<{ rebuild: () => void; poke: () => void } | null>(null);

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
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      } catch {
        setFailed(true);
        return;
      }
      const canvas = renderer.domElement;
      canvas.setAttribute("aria-label", "Yard");
      host.appendChild(canvas);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.setClearColor(0x000000, 0);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      const scene = new THREE.Scene();
      const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 4000);
      const clock = new THREE.Clock();
      const drawing = renderer;
      const rebuild = () => {
        if (!alive) {
          return;
        }
        drawing.setClearColor(0x000000, 0);
        buildYard(scene, yardModel(true));
        pulsing = sceneHasPulse(scene);
        if (model.current.editing === true && model.current.selected !== null) {
          const selectedBlock = blocksFromLayout(model.current.layout).find((item) => item.id === model.current.selected);
          if (selectedBlock !== undefined) {
            scene.add(buildGizmo(selectedBlock));
          }
        }
        frameCamera();
        syncShell();
        paintField();
        drawing.render(scene, camera);
        if (frameContinues(flight !== null, cameraDrag !== null, pulsing)) {
          schedule();
        }
      };
      let flight: { from: CameraPose; to: CameraPose; start: number } | null = null;
      let shown: CameraPose | null = null;
      let sized = "";
      let navigation: CameraNavigation = emptyNavigation();
      let cameraDrag: "pan" | "orbit" | null = null;
      let lastPointer = { x: 0, y: 0 };
      let towardCamera: [number, number, number] = [1, 1, 1];
      let buildingKey = shellViewKey(towardCamera);
      let pulsing = false;
      const heldWalls = new Map<string, number>();
      const yardModel = (routeLinks: boolean): YardModel => {
        const current = model.current;
        const blocks = blocksFromLayout(current.layout);
        const focus = current.editing === true ? null : current.focusId ?? null;
        const fillById = new Map(current.levels.map((level) => [level.object_id, level.fill_fraction]));
        return {
          blocks,
          fillById,
          activeIds: activeObjectIds(blocks, current.bindings, current.reported),
          highlightedIds: new Set(highlightedObjectIds(current.selected, current.layout.objects, current.bindings)),
          selectedId: current.editing === true ? current.selected : null,
          focusId: focus,
          sun: current.sun ?? null,
          weather: current.weather ?? LIVE_WEATHER,
          style: current.style ?? "infographic",
          north: current.layout.north ?? 0,
          editing: current.editing === true,
          towardCamera,
          heldWalls,
          ...(routeLinks
            ? {
                links: drawYardLinks(
                  {
                    blocks: blocks.map((block) => {
                      const source = current.layout.objects.find((object) => object.id === block.id);
                      const sourceTankIds = source?.source_tank_ids;
                      return sourceTankIds !== undefined && sourceTankIds.length > 0
                        ? { ...block, sourceTankIds }
                        : block;
                    }),
                    schedules: current.schedules ?? [],
                    bindings: current.bindings,
                    reported: current.reported,
                    desired: current.desired ?? [],
                    focusId: focus,
                    focusScheduleId: current.editing === true ? null : current.focusScheduleId ?? null,
                  },
                  linkFootprints(blocks),
                ),
              }
            : {}),
        };
      };
      const syncShell = () => {
        if (shown === null) {
          return;
        }
        const nextToward: [number, number, number] = [
          shown.position[0] - shown.target[0],
          shown.position[1] - shown.target[1],
          shown.position[2] - shown.target[2],
        ];
        const key = shellViewKey(nextToward);
        if (key === buildingKey) {
          return;
        }
        buildingKey = key;
        towardCamera = nextToward;
        updateBuildingViews(scene, yardModel(false));
      };
      const destination = (width: number, height: number): CameraPose => {
        const current = model.current;
        const boxes = blocksFromLayout(current.layout);
        const editing = current.editing === true;
        const focus = framedBlock(current.focusId ?? null, current.closeUp !== false);
        let framed: CameraPose | null = null;
        if (!editing && focus !== null) {
          const block = boxes.find((item) => item.id === focus);
          if (block !== undefined) {
            framed = shiftAside(focusPose(block), width, height);
          }
        }
        if (!navigationAllowed(editing, focus) && cameraDrag !== null) {
          cameraDrag = null;
          canvas.style.cursor = "";
        }
        const settled = settleNavigation(navigation, editing, homePose(boxes), framed);
        navigation = settled.navigation;
        return settled.pose;
      };
      const aimHandles = () => {
        if (shown === null) {
          return;
        }
        const gizmo = scene.getObjectByName("gizmo");
        if (gizmo === undefined) {
          return;
        }
        placeMoveHandle(gizmo, [
          shown.position[0] - shown.target[0],
          shown.position[1] - shown.target[1],
          shown.position[2] - shown.target[2],
        ]);
      };
      const frameCamera = () => {
        const width = host.clientWidth || canvas.clientWidth || 1;
        const height = host.clientHeight || canvas.clientHeight || 1;
        const sizeKey = `${width}x${height}`;
        if (sizeKey !== sized) {
          sized = sizeKey;
          drawing.setSize(width, height, false);
        }
        const now = clock.getElapsedTime();
        const dest = destination(width, height);
        if (model.current.editing === true || shown === null || cameraDrag !== null) {
          flight = null;
          shown = dest;
          applyPose(camera, dest, width, height);
          aimHandles();
          return;
        }
        if (flight === null) {
          if (!poseSame(shown, dest)) {
            flight = { from: shown, to: dest, start: now };
          }
        } else if (!poseSame(flight.to, dest)) {
          const currentPose = lerpPose(flight.from, flight.to, flightProgress((now - flight.start) * 1000));
          flight = { from: currentPose, to: dest, start: now };
        }
        if (flight === null) {
          shown = dest;
          applyPose(camera, dest, width, height);
          aimHandles();
          return;
        }
        const progress = flightProgress((now - flight.start) * 1000);
        const pose = lerpPose(flight.from, flight.to, progress);
        shown = pose;
        applyPose(camera, pose, width, height);
        if (progress >= 1) {
          flight = null;
          shown = dest;
        }
        aimHandles();
      };
      // The canvas does not repaint when only a custom property changes, so
      // the field is written on the elements. The warm end follows this camera.
      let paintedField = "";
      let reportedBack = "";
      const paintField = () => {
        const pose = shown;
        if (pose === null) {
          return;
        }
        const current = model.current;
        const back: [number, number, number] = [
          pose.position[0] - pose.target[0],
          pose.position[1] - pose.target[1],
          pose.position[2] - pose.target[2],
        ];
        const field = fieldBackground(current.style ?? "infographic", current.sun ?? null, current.layout.north ?? 0, back);
        if (field !== paintedField) {
          paintedField = field;
          host.style.background = field;
          canvas.style.background = field;
          current.onField?.(field);
        }
        const backKey = cameraBackKey(back);
        if (backKey !== reportedBack) {
          reportedBack = backKey;
          current.onView?.(cameraBack(back));
        }
      };
      let scheduled = false;
      const schedule = () => {
        if (!alive || scheduled) {
          return;
        }
        scheduled = true;
        frame = window.requestAnimationFrame(draw);
      };
      const draw = () => {
        scheduled = false;
        if (!alive) {
          return;
        }
        const seconds = clock.getElapsedTime();
        if (pulsing) {
          pulsePumps(scene, seconds);
          pulseLinks(scene, seconds);
        }
        frameCamera();
        syncShell();
        paintField();
        drawing.render(scene, camera);
        if (alive && frameContinues(flight !== null, cameraDrag !== null, pulsing)) {
          schedule();
        }
      };
      view.current = { rebuild, poke: schedule };
      rebuild();
      observer = new ResizeObserver(() => rebuild());
      observer.observe(host);
      const raycaster = new THREE.Raycaster();
      const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const pointer = new THREE.Vector2();
      let drag: MoveDrag | SizeDrag | null = null;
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
        if (event.button === 1 || event.button === 2) {
          event.preventDefault();
          if (drag !== null) {
            return;
          }
          const current = model.current;
          const framed = framedBlock(current.focusId ?? null, current.closeUp !== false);
          if (!navigationAllowed(current.editing === true, framed)) {
            return;
          }
          cameraDrag = event.button === 1 ? "pan" : "orbit";
          lastPointer = { x: event.clientX, y: event.clientY };
          canvas.style.cursor = cameraDrag === "pan" ? "grabbing" : "move";
          canvas.setPointerCapture(event.pointerId);
          schedule();
          return;
        }
        if (event.button !== 0 || !aim(event)) {
          return;
        }
        drag = null;
        const hits = raycaster.intersectObjects(scene.children, true);
        const grabbed = hits.find((hit) => handleName(hit.object) !== null);
        const handle = grabbed === undefined ? null : handleName(grabbed.object);
        if (handle !== null && model.current.editing === true && model.current.selected !== null) {
          const object = model.current.layout.objects.find((item) => item.id === model.current.selected);
          if (object === undefined) {
            return;
          }
          if (handle === "rotate") {
            model.current.onChangeObject?.(rotateQuarter(object));
            return;
          }
          if (handle === "move") {
            const hit = groundHit();
            if (hit === null || model.current.onMoveObject === undefined) {
              return;
            }
            drag = { mode: "move", id: object.id, start: object.position, startHit: hit };
            canvas.setPointerCapture(event.pointerId);
            return;
          }
          const axis = sizeAxis(handle);
          if (axis === null || model.current.onChangeObject === undefined) {
            return;
          }
          const gizmo = scene.getObjectByName("gizmo");
          if (gizmo === undefined) {
            return;
          }
          gizmo.updateWorldMatrix(true, true);
          const column = axis === "x" ? 0 : axis === "y" ? 1 : 2;
          const direction = new THREE.Vector3().setFromMatrixColumn(gizmo.matrixWorld, column);
          const view = new THREE.Vector3();
          camera.getWorldDirection(view);
          const normal = axisPlaneNormal(
            [direction.x, direction.y, direction.z],
            [view.x, view.y, view.z],
          );
          if (grabbed === undefined) {
            return;
          }
          const origin: [number, number, number] = [
            grabbed.point.x,
            grabbed.point.y,
            grabbed.point.z,
          ];
          drag = {
            mode: "size",
            axis,
            start: {
              ...object,
              position: { ...object.position },
              size: { ...object.size },
            },
            origin,
            axisDir: [direction.x, direction.y, direction.z],
            planeNormal: normal,
          };
          canvas.setPointerCapture(event.pointerId);
          return;
        }
        const found = hits.find((hit) => typeof hit.object.userData.objectId === "string");
        if (found !== undefined) {
          choose(String(found.object.userData.objectId));
          return;
        }
        if (hits.some((hit) => hit.object.name === "bounds")) {
          return;
        }
        choose(null);
      };
      const onPointerMove = (event: PointerEvent) => {
        if (cameraDrag !== null) {
          const dx = event.clientX - lastPointer.x;
          const dy = event.clientY - lastPointer.y;
          lastPointer = { x: event.clientX, y: event.clientY };
          if (dx === 0 && dy === 0) {
            return;
          }
          const editing = model.current.editing === true;
          const home = homePose(blocksFromLayout(model.current.layout));
          const currentPose = shown ?? home;
          if (cameraDrag === "pan") {
            const height = canvas.clientHeight || host.clientHeight || 1;
            navigation = panNavigation(
              navigation,
              editing,
              currentPose,
              dx,
              dy,
              camera.top - camera.bottom,
              height,
            );
          } else {
            navigation = orbitNavigation(navigation, editing, home, dx, dy);
          }
          return;
        }
        const current = drag;
        if (current === null || !aim(event)) {
          return;
        }
        if (current.mode === "move") {
          const move = model.current.onMoveObject;
          const hit = groundHit();
          if (move === undefined || hit === null) {
            return;
          }
          move(current.id, dragPosition(current.start, current.startHit, hit));
          return;
        }
        const change = model.current.onChangeObject;
        if (change === undefined) {
          return;
        }
        const hit = rayPlanePoint(
          [raycaster.ray.origin.x, raycaster.ray.origin.y, raycaster.ray.origin.z],
          [raycaster.ray.direction.x, raycaster.ray.direction.y, raycaster.ray.direction.z],
          current.origin,
          current.planeNormal,
        );
        if (hit === null) {
          return;
        }
        const delta = dragAlongAxis(current.origin, hit, current.axisDir);
        change(resizeFromAxisDrag(current.start, current.axis, delta));
      };
      const endCameraDrag = () => {
        cameraDrag = null;
        canvas.style.cursor = "";
      };
      const onPointerUp = (event: PointerEvent) => {
        if (event.button === 1 || event.button === 2) {
          endCameraDrag();
          return;
        }
        drag = null;
      };
      const onPointerCancel = () => {
        endCameraDrag();
        drag = null;
      };
      const onContextMenu = (event: Event) => {
        event.preventDefault();
      };
      canvas.addEventListener("pointerdown", onPointerDown);
      canvas.addEventListener("pointermove", onPointerMove);
      canvas.addEventListener("pointerup", onPointerUp);
      canvas.addEventListener("pointercancel", onPointerCancel);
      canvas.addEventListener("contextmenu", onContextMenu);
      detachPointer = () => {
        canvas.removeEventListener("pointerdown", onPointerDown);
        canvas.removeEventListener("pointermove", onPointerMove);
        canvas.removeEventListener("pointerup", onPointerUp);
        canvas.removeEventListener("pointercancel", onPointerCancel);
        canvas.removeEventListener("contextmenu", onContextMenu);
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
  }, [
    props.layout,
    props.bindings,
    props.reported,
    props.desired,
    props.schedules,
    props.levels,
    props.editing,
    props.sun,
    props.style,
    props.focusId,
    props.focusScheduleId,
    selected,
  ]);

  // A commit can move the camera without rebuilding the yard. One frame
  // starts a flight, and the loop stops again when the picture is still.
  useLayoutEffect(() => {
    view.current?.poke();
  });

  return (
    <section className="yard">
      {failed ? <p className="warn yard-fail">The yard view could not start in this browser.</p> : null}
      <div ref={hostRef} className="yard-view" />
    </section>
  );
}

interface MoveDrag {
  mode: "move";
  id: string;
  start: GridPoint;
  startHit: { x: number; z: number };
}

interface SizeDrag {
  mode: "size";
  axis: "x" | "y" | "z";
  start: SceneObject;
  origin: [number, number, number];
  axisDir: [number, number, number];
  planeNormal: [number, number, number];
}

/**
 * Size-handle name to the edge it pulls.
 *
 * @param handle - `userData.handle` from the gizmo.
 * @returns The edge, or null when the handle moves or rotates.
 */
function poseSame(left: CameraPose, right: CameraPose): boolean {
  return tupleSame(left.position, right.position) && tupleSame(left.target, right.target) && tupleSame(left.frame, right.frame);
}

function tupleSame(left: readonly number[], right: readonly number[]): boolean {
  return left.length === right.length && left.every((value, index) => Math.abs(value - right[index]) < 1e-6);
}

function sizeAxis(handle: string): "x" | "y" | "z" | null {
  if (handle === "size-x") {
    return "x";
  }
  if (handle === "size-y") {
    return "y";
  }
  if (handle === "size-z") {
    return "z";
  }
  return null;
}
