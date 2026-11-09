/** Quarter turn about +Y. Facing 0 looks toward -Z. */
export type Facing = 0 | 90 | 180 | 270;

/** Closed colour palette. Arbitrary hex is not a layout value. */
export type ColourToken = "slate" | "royal" | "green" | "blue" | "amber" | "soil";

/** Object kinds the yard can draw. */
export type ObjectType = "decor" | "plant" | "tank" | "pump" | "zone" | "controller" | "building";

/** Roof on a building. Rise is yard units above the walls. */
export type RoofKind = "shed" | "gable";

/** How far a trellis, a tree, or a shrub has grown. */
export type PlantGrowth = "small" | "mid" | "full";

/**
 * Solid the block fills.
 *
 * A missing value means a rectangle. `pump` is a centrifugal pump stored on a pump block.
 * `garden-bed`, `pot`, and `thin-pots` are stored on a zone. `trellis`, `tree`, and
 * `shrub` are stored on a plant or a zone.
 */
export type BlockShape =
  | "box"
  | "cylinder"
  | "rounded-cylinder"
  | "pump"
  | "garden-bed"
  | "pot"
  | "thin-pots"
  | "trellis"
  | "tree"
  | "shrub";

/** Fence rib. */
export type FenceFlute = "trapezoid" | "square" | "sawtooth";

/** Groove cut. */
export type GrooveForm = "rectangle" | "trapezoid";

/** Surface treatment. A missing value means a flat face. */
export type SurfaceProfile =
  | { kind: "flat" }
  | { kind: "fence"; flute: FenceFlute }
  | { kind: "grooves"; form: GrooveForm; depth: number; width: number; spacing: number }
  | { kind: "cross"; form: GrooveForm; depth: number; width: number; spacing: number };

/** One integer grid point. */
export interface GridPoint {
  x: number;
  y: number;
  z: number;
}

/**
 * One corner of a building plan, in the block's own ground frame.
 *
 * The origin is the unrotated minimum corner. X grows across the front
 * and Z grows toward the back. Facing 0 leaves this frame on the world axes.
 */
export interface PlanCorner {
  x: number;
  z: number;
}

/** One box stored in the layout document. */
export interface SceneObject {
  id: string;
  type: ObjectType;
  name: string;
  position: GridPoint;
  size: GridPoint;
  facing: Facing;
  colour: ColourToken;
  /** Omitted on an older block, which means a rectangle. */
  shape?: BlockShape;
  /** Omitted on an older block, which means a flat face. */
  profile?: SurfaceProfile;
  /** Pots along the width. Present on a thin-pot set. */
  pots_across?: number;
  /** Pot rows up the height. Present on a thin-pot set. */
  pot_rows?: number;
  /** Growth of a trellis, a tree, or a shrub. Omitted means full. */
  growth?: PlantGrowth;
  /** Uprights on a trellis, from 2 to 16. Omitted means 8. */
  uprights?: number;
  capacity_litres?: number | null;
  raw_empty?: number | null;
  raw_full?: number | null;
  /**
   * Litres subtracted after the linear map and before the clamp.
   * Omitted means 0.
   */
  zero_litres?: number;
  /** Tank ids this pump draws from. Omitted when the pump lists none. */
  source_tank_ids?: string[];
  /** Shed or gable. Present on a building and omitted on every other block. */
  roof?: { kind: RoofKind; rise: number };
  /**
   * When true, a building joins the lawn. Omitted means the shell stops
   * at the lawn edge.
   */
  extends_yard?: boolean;
  /**
   * Local outline. Omitted means the rectangle of `size`. The box of the
   * corners is that rectangle, so the move and size handles still fit.
   */
  outline?: PlanCorner[];
  /** Edge indexes with no wall. Omitted means every edge is a wall. */
  open?: number[];
}

/** The yard document. */
export interface YardLayout {
  revision: number;
  objects: SceneObject[];
  /**
   * Degrees clockwise from scene north (-Z).
   * Omitted on an older document, which means 0.
   */
  north?: number;
}

/** One link from an object to hardware. */
export interface BindingItem {
  object_id: string;
  prefix: string;
  slot: number | null;
  channel: number | null;
  kind: "sensor" | "solenoid" | "pump" | "controller";
}

/** The whole binding set and its one revision. */
export interface BindingSet {
  revision: number;
  items: BindingItem[];
}

/** One box the isometric view can draw without loading an asset. */
export interface BoxDescriptor {
  id: string;
  type: ObjectType;
  name: string;
  position: [number, number, number];
  size: [number, number, number];
  facing: Facing;
  colour: ColourToken;
  /** Omitted when the caller only needs the size box. */
  shape?: BlockShape;
  /** Omitted when the caller only needs the size box. */
  profile?: SurfaceProfile;
  /** Pots along the width. Present on a thin-pot set. */
  potsAcross?: number;
  /** Pot rows up the height. Present on a thin-pot set. */
  potRows?: number;
  /** Growth of a trellis, a tree, or a shrub. Omitted on every other shape. */
  growth?: PlantGrowth;
  /** Uprights on a trellis. Omitted on every other shape. */
  uprights?: number;
  /** Present on a building. */
  roof?: { kind: RoofKind; rise: number };
  /** True when a building joins the lawn. Omitted means it does not. */
  extendsYard?: boolean;
  /** Local outline. Omitted means the rectangle of `size`. */
  outline?: PlanCorner[];
  /** Edge indexes with no wall. Omitted means every edge is a wall. */
  open?: number[];
}

/**
 * Orthographic camera pose.
 *
 * `zoom` frames the longer projected axis in a square frustum of half-extent 1.
 * `frame` is the projected half-width and half-height in world units.
 */
export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  zoom: number;
  frame: [number, number];
}
