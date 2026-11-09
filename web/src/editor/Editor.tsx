import { useEffect, useRef, useState, type ReactNode } from "react";
import { isFinishedShape, isPlantShape } from "../yard/body";
import { outlineCorners } from "../yard/building";
import { editModeAvailable } from "../yard/poses";
import { grooveProfile } from "../yard/profile";
import type {
  BindingItem,
  BlockShape,
  FenceFlute,
  GrooveForm,
  ObjectType,
  SceneObject,
  SurfaceProfile,
  YardLayout,
} from "../yard/types";
import {
  changeObjectType,
  chooseRoof,
  chooseShape,
  clearCornerCut,
  cutCorner,
  readCornerCuts,
  rotateQuarter,
  setCornerCut,
  setEdgeOpen,
  setExtendsYard,
  setPosition,
  setGrowth,
  setPotGrid,
  setUprights,
  setRoofRise,
} from "./edit";
import { resizeFromAxisDrag } from "./handles";

/** Inspector names for the four box corners and the two walls each bite cuts. */
const CORNER_FIELDS = [
  { label: "Front left", along: "Left", depth: "Front" },
  { label: "Front right", along: "Front", depth: "Right" },
  { label: "Back right", along: "Right", depth: "Back" },
  { label: "Back left", along: "Back", depth: "Left" },
] as const;

const PALETTE: { type: ObjectType; label: string }[] = [
  { type: "tank", label: "Tank" },
  { type: "zone", label: "Zone" },
  { type: "pump", label: "Pump" },
  { type: "controller", label: "Controller" },
  { type: "plant", label: "Plant" },
  { type: "decor", label: "Decor" },
  { type: "building", label: "Building" },
];

const SOLIDS: { shape: BlockShape; label: string }[] = [
  { shape: "box", label: "Rectangle" },
  { shape: "cylinder", label: "Cylinder" },
];

const ROUNDED: { shape: BlockShape; label: string } = {
  shape: "rounded-cylinder",
  label: "Rounded cylinder",
};

const PLANTS: { shape: BlockShape; label: string }[] = [
  { shape: "trellis", label: "Trellis" },
  { shape: "tree", label: "Tree" },
  { shape: "shrub", label: "Shrub" },
];

/**
 * Solids the appearance tab offers for one block.
 *
 * A pump lists the rectangle, the cylinder, and the pump body. A zone
 * also lists the garden bed, the pot, the thin-pot set, and the three
 * plant bodies. A plant lists the rectangle, the cylinder, the rounded
 * cylinder, and those three plant bodies. Every other block lists the
 * rectangle, the cylinder, and the rounded cylinder.
 *
 * @param type - Block type.
 * @returns Shape buttons in display order.
 */
function shapesFor(type: ObjectType): { shape: BlockShape; label: string }[] {
  if (type === "pump") {
    return [...SOLIDS, { shape: "pump", label: "Pump" }];
  }
  if (type === "zone") {
    return [
      ...SOLIDS,
      ROUNDED,
      { shape: "garden-bed", label: "Garden bed" },
      { shape: "pot", label: "Pot" },
      { shape: "thin-pots", label: "Thin pots" },
      ...PLANTS,
    ];
  }
  if (type === "plant") {
    return [...SOLIDS, ROUNDED, ...PLANTS];
  }
  return [...SOLIDS, ROUNDED];
}

type EditorTab = "yard" | "place" | "appearance";

/**
 * Render editor children only when edit mode is available.
 *
 * A narrow viewport and a logged-out page receive nothing. The controls
 * are not hidden with opacity.
 *
 * @param props - Width, session, and the controls to show.
 * @param props.widthPx - Viewport width.
 * @param props.authenticated - Whether an operator is signed in.
 * @param props.children - Palette and inspector. Not mounted when edit mode is off.
 * @returns The children, or null.
 */
export function EditorFrame(props: {
  widthPx: number;
  authenticated: boolean;
  children: ReactNode;
}): ReactNode {
  if (!editModeAvailable(props.widthPx, props.authenticated)) {
    return null;
  }
  return props.children;
}

/**
 * Card for the yard draft.
 *
 * Save and Cancel sit at the bottom. Yard, Place, and Appearance are the
 * tabs. Yard chooses the next block. Place and Appearance edit the selected
 * block. The name, the rotate ring, and the delete ring sit in the heading.
 * Colour and hardware linking stay off this card.
 *
 * @param props - Draft document and the handlers that change it.
 * @returns The floating editor card.
 */
export function Editor(props: {
  draft: YardLayout;
  selectedId: string | null;
  bindings: BindingItem[];
  notice: string;
  onAdd: (type: ObjectType) => void;
  onChange: (object: SceneObject) => void;
  onDelete: (id: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const selected = props.draft.objects.find((object) => object.id === props.selectedId) ?? null;
  const [tab, setTab] = useState<EditorTab>(selected === null ? "yard" : "place");
  const [addType, setAddType] = useState<ObjectType>(selected?.type ?? "zone");
  const selectionId = selected?.id ?? null;
  const previousSelection = useRef(selectionId);
  useEffect(() => {
    if (selectionId === null) {
      setTab("yard");
    } else if (previousSelection.current === null) {
      setTab("place");
    }
    previousSelection.current = selectionId;
  }, [selectionId]);
  useEffect(() => {
    if (selected !== null) {
      setAddType(selected.type);
    }
  }, [selected?.id, selected?.type]);
  const tabs: { id: EditorTab; label: string; icon: ReactNode }[] = [
    { id: "yard", label: "Yard", icon: <PlusIcon /> },
    { id: "place", label: "Place", icon: <MoveIcon /> },
    { id: "appearance", label: "Appearance", icon: <SwatchIcon /> },
  ];
  const linked = selected !== null && props.bindings.some((item) => item.object_id === selected.id);
  const chip = selected === null ? null : shapeChip(selected);
  const typeLabel = selected === null ? "" : (PALETTE.find((item) => item.type === selected.type)?.label ?? "");
  return (
    <aside className="editor frost" aria-label="Edit yard">
      {selected === null ? null : (
        <>
          <header className="id">
            <div>
              <p className="eyebrow">{typeLabel}</p>
              <input
                className="name"
                aria-label="Name"
                value={selected.name}
                onChange={(event) => props.onChange({ ...selected, name: event.target.value })}
              />
            </div>
            <div className="rings">
              <button type="button" className="cmd turn" aria-label="Rotate 90°" onClick={() => props.onChange(rotateQuarter(selected))}>
                <RotateIcon />
              </button>
              <button type="button" className="cmd remove" aria-label="Delete" onClick={() => props.onDelete(selected.id)}>
                <TrashIcon />
              </button>
            </div>
          </header>
          <div className="chips">
            {linked ? <span className="status-word is-on">Linked</span> : null}
            {chip === null ? null : <span className="status-word">{chip}</span>}
          </div>
        </>
      )}
      <div className="editor-tabs" role="tablist" aria-label="Editor sections">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-label={item.label}
            aria-selected={tab === item.id}
            disabled={item.id !== "yard" && selected === null}
            onClick={() => setTab(item.id)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </div>
      <div className="editor-body">
        <div data-panel="yard" hidden={tab !== "yard"} role="tabpanel">
          <div className="inspector">
            <div className="section">
              <p className="eyebrow">Add a block</p>
              <div className="types" role="group" aria-label="Type">
                {PALETTE.map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    aria-pressed={addType === item.type}
                    onClick={() => setAddType(item.type)}
                  >
                    <TypeIcon type={item.type} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
            <button type="button" className="add-wide" onClick={() => props.onAdd(addType)}>
              Add block
            </button>
            <p className="meta">
              {selected === null ? "Select a block, or add one." : "This chooses the next block. The selection stays."}
            </p>
          </div>
        </div>
        {selected === null ? null : (
          <>
            <div data-panel="place" hidden={tab !== "place"} role="tabpanel">
              <PlaceFields object={selected} onChange={props.onChange} />
            </div>
            <div data-panel="appearance" hidden={tab !== "appearance"} role="tabpanel">
              <AppearanceFields object={selected} onChange={props.onChange} />
            </div>
          </>
        )}
      </div>
      {props.notice !== "" ? <p className="notice">{props.notice}</p> : null}
      <div className="editor-actions">
        <button type="button" className="save" onClick={props.onSave}>
          Save
        </button>
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </aside>
  );
}

/**
 * Short name shown beside the block name.
 *
 * A building names its roof. Every other block names its solid.
 *
 * @param object - Selected block.
 * @returns Chip text.
 */
function shapeChip(object: SceneObject): string {
  if (object.type === "building") {
    return object.roof?.kind === "gable" ? "Gable" : "Shed";
  }
  const shape = object.shape ?? "box";
  return shapesFor(object.type).find((item) => item.shape === shape)?.label ?? "Rectangle";
}

/**
 * Block type, position, and size for one block.
 *
 * The name, the quarter turn, and delete live in the card heading.
 *
 * @param props - The block and the change handler.
 * @returns The place panel.
 */
function PlaceFields(props: { object: SceneObject; onChange: (object: SceneObject) => void }) {
  const { object } = props;
  return (
    <div className="inspector">
      <div className="section">
        <p className="eyebrow">Position</p>
        <div className="trio">
          <AxisField object={object} axis="x" label="Position X" kind="position" onChange={props.onChange} />
          <AxisField object={object} axis="y" label="Position Y" kind="position" onChange={props.onChange} />
          <AxisField object={object} axis="z" label="Position Z" kind="position" onChange={props.onChange} />
        </div>
      </div>
      <div className="section">
        <p className="eyebrow">Size</p>
        <div className="trio">
          <AxisField object={object} axis="x" label="Size X" kind="size" onChange={props.onChange} />
          <AxisField
            object={object}
            axis="y"
            label={object.type === "building" ? "Wall height" : "Size Y"}
            kind="size"
            onChange={props.onChange}
          />
          <AxisField object={object} axis="z" label="Size Z" kind="size" onChange={props.onChange} />
        </div>
      </div>
      <div className="section">
        <p className="eyebrow">Block type</p>
        <select
          aria-label="Block type"
          value={object.type}
          onChange={(event) => props.onChange(changeObjectType(object, event.target.value as ObjectType))}
        >
          {PALETTE.map((item) => (
            <option key={item.type} value={item.type}>
              {item.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

/**
 * Solid and surface for one block.
 *
 * The stored colour is left as it is. A finished shape hides the surface.
 *
 * @param props - The block and the change handler.
 * @returns The appearance panel.
 */
function AppearanceFields(props: { object: SceneObject; onChange: (object: SceneObject) => void }) {
  const { object } = props;
  if (object.type === "building") {
    return <BuildingFields object={object} onChange={props.onChange} />;
  }
  const shape = object.shape ?? "box";
  const profile = object.profile ?? { kind: "flat" };
  return (
    <div className="inspector">
      <div className="section">
        <p className="eyebrow">Shape</p>
        <div className="tiles" role="group" aria-label="Shape">
          {shapesFor(object.type).map((item) => (
            <button
              key={item.shape}
              type="button"
              aria-pressed={shape === item.shape}
              onClick={() => props.onChange(chooseShape(object, item.shape))}
            >
              <ShapeIcon shape={item.shape} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>
      {isFinishedShape(shape) ? null : (
        <div className="section">
          <p className="eyebrow">Surface</p>
          <div className="pills" role="group" aria-label="Surface">
            <button type="button" aria-pressed={profile.kind === "flat"} onClick={() => chooseProfile(object, "flat", props.onChange)}>
              Flat
            </button>
            <button type="button" aria-pressed={profile.kind === "fence"} onClick={() => chooseProfile(object, "fence", props.onChange)}>
              Fence
            </button>
            <button
              type="button"
              aria-pressed={profile.kind === "grooves"}
              onClick={() => chooseProfile(object, "grooves", props.onChange)}
            >
              Grooves
            </button>
            <button type="button" aria-pressed={profile.kind === "cross"} onClick={() => chooseProfile(object, "cross", props.onChange)}>
              Cross
            </button>
          </div>
          {profile.kind === "fence" ? (
            <>
              <p className="eyebrow">Flute</p>
              <div className="pills" role="group" aria-label="Flute">
                {(["trapezoid", "square", "sawtooth"] as FenceFlute[]).map((flute) => (
                  <button
                    key={flute}
                    type="button"
                    aria-pressed={profile.flute === flute}
                    onClick={() => props.onChange({ ...object, profile: { kind: "fence", flute } })}
                  >
                    {flute === "trapezoid" ? "Trapezoid" : flute === "square" ? "Square" : "Sawtooth"}
                  </button>
                ))}
              </div>
            </>
          ) : null}
          {profile.kind === "grooves" || profile.kind === "cross" ? (
            <GrooveFields object={object} profile={profile} onChange={props.onChange} />
          ) : null}
        </div>
      )}
      {isPlantShape(shape) ? (
        <div className="section">
          <p className="eyebrow">Growth</p>
          <div className="pills" role="group" aria-label="Growth">
            {(
              [
                ["small", "Small"],
                ["mid", "Mid"],
                ["full", "Full"],
              ] as const
            ).map(([stage, label]) => (
              <button
                key={stage}
                type="button"
                aria-pressed={(object.growth ?? "full") === stage}
                onClick={() => props.onChange(setGrowth(object, stage))}
              >
                {label}
              </button>
            ))}
          </div>
          {shape === "trellis" ? (
            <label>
              Uprights
              <input
                aria-label="Uprights"
                type="number"
                min={2}
                max={16}
                value={object.uprights ?? 8}
                onChange={(event) => props.onChange(setUprights(object, Number(event.target.value)))}
              />
            </label>
          ) : null}
        </div>
      ) : null}
      {shape === "thin-pots" ? (
        <div className="section">
          <p className="eyebrow">Pots</p>
          <div className="trio">
            <label>
              Across
              <input
                aria-label="Across"
                type="number"
                min={1}
                max={16}
                value={object.pots_across ?? 4}
                onChange={(event) => props.onChange(setPotGrid(object, Number(event.target.value), object.pot_rows ?? 3))}
              />
            </label>
            <label>
              Rows
              <input
                aria-label="Rows"
                type="number"
                min={1}
                max={12}
                value={object.pot_rows ?? 3}
                onChange={(event) => props.onChange(setPotGrid(object, object.pots_across ?? 4, Number(event.target.value)))}
              />
            </label>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Roof, corner bites, and whether a building joins the lawn.
 *
 * The low edge of a shed roof is the front. A gable ridge runs across the front.
 * Each box corner has at most one bite, and the two cut walls can be resized.
 *
 * @param props - The building and the change handler.
 * @returns The appearance panel for a building.
 */
function BuildingFields(props: { object: SceneObject; onChange: (object: SceneObject) => void }) {
  const roof = props.object.roof ?? { kind: "shed" as const, rise: 2 };
  const corners = outlineCorners(props.object.size.x, props.object.size.z, props.object.outline);
  const open = new Set(props.object.open ?? []);
  const cuts = readCornerCuts(props.object.size.x, props.object.size.z, props.object.outline);
  return (
    <div className="inspector">
      <div className="section">
        <p className="eyebrow">Roof</p>
        <div className="pills" role="group" aria-label="Roof">
          <button type="button" aria-pressed={roof.kind === "shed"} onClick={() => props.onChange(chooseRoof(props.object, "shed"))}>
            Shed
          </button>
          <button type="button" aria-pressed={roof.kind === "gable"} onClick={() => props.onChange(chooseRoof(props.object, "gable"))}>
            Gable
          </button>
        </div>
        <label>
          Roof rise
          <input
            aria-label="Roof rise"
            type="number"
            min={1}
            max={16}
            value={roof.rise}
            onChange={(event) => props.onChange(setRoofRise(props.object, Number(event.target.value)))}
          />
        </label>
      </div>
      <button
        type="button"
        aria-pressed={props.object.extends_yard === true}
        onClick={() => props.onChange(setExtendsYard(props.object, props.object.extends_yard !== true))}
      >
        Extend the yard
      </button>
      {cuts === null ? null : (
        <div className="choice-row" role="group" aria-label="Corners">
          {CORNER_FIELDS.map((field, index) => {
            const bite = cuts[index];
            if (bite === undefined || bite === null) {
              return (
                <button key={field.label} type="button" onClick={() => props.onChange(cutCorner(props.object, index))}>
                  Cut {field.label}
                </button>
              );
            }
            return (
              <span key={field.label}>
                <label>
                  {field.along}
                  <input
                    aria-label={`${field.label} ${field.along}`}
                    type="number"
                    min={1}
                    value={bite.along}
                    onChange={(event) => props.onChange(setCornerCut(props.object, index, Number(event.target.value), bite.depth))}
                  />
                </label>
                <label>
                  {field.depth}
                  <input
                    aria-label={`${field.label} ${field.depth}`}
                    type="number"
                    min={1}
                    value={bite.depth}
                    onChange={(event) => props.onChange(setCornerCut(props.object, index, bite.along, Number(event.target.value)))}
                  />
                </label>
                <button type="button" aria-label={`Restore ${field.label}`} onClick={() => props.onChange(clearCornerCut(props.object, index))}>
                  Restore
                </button>
              </span>
            );
          })}
        </div>
      )}
      <div className="choice-row" role="group" aria-label="Edges">
        {corners.map((corner, index) => {
          const next = corners[(index + 1) % corners.length] ?? corner;
          const label = `${corner.x},${corner.z} to ${next.x},${next.z}`;
          return (
            <button
              key={`${label}-${index}`}
              type="button"
              aria-label={`Open edge ${index + 1}`}
              aria-pressed={open.has(index)}
              onClick={() => props.onChange(setEdgeOpen(props.object, index, !open.has(index)))}
            >
              Open
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Depth, width, and spacing for a groove or a cross.
 *
 * @param props - The block, its cut, and the change handler.
 * @returns The cut heading, the cut shape, and three measurements.
 */
function GrooveFields(props: {
  object: SceneObject;
  profile: Extract<SurfaceProfile, { kind: "grooves" | "cross" }>;
  onChange: (object: SceneObject) => void;
}) {
  const set = (form: GrooveForm, depth: number, width: number, spacing: number) => {
    props.onChange({ ...props.object, profile: grooveProfile(props.profile.kind, form, depth, width, spacing) });
  };
  return (
    <>
      <p className="eyebrow">Cut</p>
      <div className="pills" role="group" aria-label="Groove form">
        {(["rectangle", "trapezoid"] as GrooveForm[]).map((form) => (
          <button key={form} type="button" aria-pressed={props.profile.form === form} onClick={() => set(form, props.profile.depth, props.profile.width, props.profile.spacing)}>
            {form === "rectangle" ? "Rectangle" : "Trapezoid"}
          </button>
        ))}
      </div>
      <div className="trio">
        <GrooveNumber
          label="Groove depth"
          caption="Depth"
          value={props.profile.depth}
          onChange={(value) => set(props.profile.form, value, props.profile.width, props.profile.spacing)}
        />
        <GrooveNumber
          label="Groove width"
          caption="Width"
          value={props.profile.width}
          onChange={(value) => set(props.profile.form, props.profile.depth, value, props.profile.spacing)}
        />
        <GrooveNumber
          label="Groove spacing"
          caption="Spacing"
          value={props.profile.spacing}
          onChange={(value) => set(props.profile.form, props.profile.depth, props.profile.width, value)}
        />
      </div>
    </>
  );
}

/**
 * One position or size field.
 *
 * The visible caption is the axis. A building's height keeps its own name.
 *
 * @param props - Axis, whether it moves or resizes, and the block.
 * @returns A number input.
 */
function AxisField(props: {
  object: SceneObject;
  axis: "x" | "y" | "z";
  label: string;
  kind: "position" | "size";
  onChange: (object: SceneObject) => void;
}) {
  const value = props.kind === "position" ? props.object.position[props.axis] : props.object.size[props.axis];
  const caption = props.label === "Wall height" ? "Wall height" : props.axis.toUpperCase();
  return (
    <label>
      {caption}
      <input
        aria-label={props.label}
        type="number"
        min={props.kind === "size" ? 1 : undefined}
        max={props.kind === "size" ? 64 : undefined}
        value={value}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (props.kind === "position") {
            props.onChange(setPosition(props.object, props.axis, next));
            return;
          }
          props.onChange(resizeFromAxisDrag(props.object, props.axis, next - props.object.size[props.axis]));
        }}
      />
    </label>
  );
}

/**
 * One groove measurement.
 *
 * @param props - Accessible name, short caption, value, and the change handler.
 * @returns A number input.
 */
function GrooveNumber(props: { label: string; caption: string; value: number; onChange: (value: number) => void }) {
  return (
    <label>
      {props.caption}
      <input
        aria-label={props.label}
        type="number"
        step={0.01}
        value={props.value}
        onChange={(event) => props.onChange(Number(event.target.value))}
      />
    </label>
  );
}

/**
 * Switch the surface, keeping a fence flute and a cut's measurements.
 *
 * @param object - Block being edited.
 * @param kind - Treatment the operator picked.
 * @param onChange - Receives the updated block.
 */
function chooseProfile(
  object: SceneObject,
  kind: SurfaceProfile["kind"],
  onChange: (object: SceneObject) => void,
): void {
  if (kind === "flat") {
    onChange({ ...object, profile: { kind: "flat" } });
    return;
  }
  if (kind === "fence") {
    const flute = object.profile?.kind === "fence" ? object.profile.flute : "trapezoid";
    onChange({ ...object, profile: { kind: "fence", flute } });
    return;
  }
  const kept = object.profile?.kind === "grooves" || object.profile?.kind === "cross" ? object.profile : null;
  const next =
    kept === null
      ? grooveProfile(kind, "trapezoid", 0.06, 0.12, 0.4)
      : grooveProfile(kind, kept.form, kept.depth, kept.width, kept.spacing);
  onChange({ ...object, profile: next });
}

/** Plus drawn for the Yard tab. */
function PlusIcon(): ReactNode {
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true">
      <path d="M9 3.5v11M3.5 9h11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** Move cross drawn for the Place tab. */
function MoveIcon(): ReactNode {
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true">
      <path
        d="M9 2.5v13M2.5 9h13M9 2.5 7 4.5M9 2.5 11 4.5M9 15.5 7 13.5M9 15.5 11 13.5M2.5 9 4.5 7M2.5 9 4.5 11M15.5 9 13.5 7M15.5 9 13.5 11"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Swatch drawn for the Appearance tab. */
function SwatchIcon(): ReactNode {
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true">
      <circle cx="9" cy="9" r="5.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="9" cy="9" r="2" fill="currentColor" />
    </svg>
  );
}

/** Quarter-turn arrow for the heading. */
function RotateIcon(): ReactNode {
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true">
      <path d="M14.2 8.2A5.2 5.2 0 1 1 12.6 4.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M14.5 3.2v3.6h-3.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Bin drawn on the delete ring. */
function TrashIcon(): ReactNode {
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true">
      <path
        d="M4.2 5.5h9.6M7.2 5.5V4h3.6v1.5M6.2 5.5l.6 8.2h4.4l.6-8.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Small mark for one block type in the add list.
 *
 * @param props - Block type.
 * @returns An icon.
 */
function TypeIcon(props: { type: ObjectType }): ReactNode {
  const paths: Record<ObjectType, ReactNode> = {
    tank: (
      <>
        <rect x="4" y="3" width="10" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M4 10h10" stroke="currentColor" strokeWidth="1.5" />
      </>
    ),
    zone: (
      <>
        <rect x="3" y="3" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <rect x="10" y="3" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <rect x="3" y="10" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <rect x="10" y="10" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </>
    ),
    pump: (
      <>
        <circle cx="7" cy="10" r="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M10 8.4 14 6v2.2M10 10h5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </>
    ),
    controller: (
      <>
        <rect x="3" y="4" width="12" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M6 8h2M10 8h2M6 11h2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </>
    ),
    plant: (
      <path
        d="M9 15V8M9 10c-3-1-4-3.5-3.2-5.2C8 5.6 9 8 9 8M9 8c3-1.2 4.4-3.4 3.6-5.2C10.2 3.6 9 6.2 9 8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    ),
    decor: <path d="M4 13.5 9 4l5 9.5H4Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />,
    building: (
      <>
        <path d="M3 15V7l6-3.5L15 7v8H3Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M7.5 15v-4h3v4" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </>
    ),
  };
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true">
      {paths[props.type]}
    </svg>
  );
}

/**
 * Picture of one solid on an appearance tile.
 *
 * @param props - Shape the tile offers.
 * @returns An icon.
 */
function ShapeIcon(props: { shape: BlockShape }): ReactNode {
  const paths: Record<BlockShape, ReactNode> = {
    box: <rect x="2" y="5" width="24" height="12" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.6" />,
    cylinder: (
      <>
        <ellipse cx="14" cy="6" rx="10" ry="3.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <path d="M4 6v10c0 1.8 4.5 3.2 10 3.2s10-1.4 10-3.2V6" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </>
    ),
    "rounded-cylinder": <rect x="3" y="4" width="22" height="14" rx="7" fill="none" stroke="currentColor" strokeWidth="1.6" />,
    "garden-bed": (
      <>
        <path d="M3 8h22l-2 10H5L3 8Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M6 13h16" stroke="currentColor" strokeWidth="1.6" />
      </>
    ),
    pot: (
      <>
        <path d="M7 5h14l-2 14H9L7 5Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M6 5h16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </>
    ),
    "thin-pots": (
      <>
        <rect x="2" y="3" width="7" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <rect x="10.5" y="3" width="7" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <rect x="19" y="3" width="7" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <rect x="2" y="12" width="7" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <rect x="10.5" y="12" width="7" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <rect x="19" y="12" width="7" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
      </>
    ),
    pump: (
      <>
        <circle cx="10" cy="13" r="4" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <path d="M14 11 22 7v3.2M14 13h10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </>
    ),
    trellis: (
      <>
        <path d="M6 3v16M22 3v16M6 5h16M6 11h16M6 17h16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M9 16c1.2-2 2.2-3 3.2-3s2 1 3.2 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </>
    ),
    tree: (
      <>
        <path d="M14 20v-6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="14" cy="9" r="5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </>
    ),
    shrub: (
      <>
        <ellipse cx="10" cy="13" rx="5" ry="4" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <ellipse cx="17" cy="14" rx="5" ry="3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </>
    ),
  };
  return (
    <svg viewBox="0 0 28 22" aria-hidden="true">
      {paths[props.shape]}
    </svg>
  );
}
