import { useEffect, useRef, useState, type ReactNode } from "react";
import { COLOURS } from "../yard/colours";
import { isFinishedShape } from "../yard/body";
import { outlineCorners } from "../yard/building";
import { grooveProfile } from "../yard/profile";
import type {
  BindingItem,
  BlockShape,
  ColourToken,
  FenceFlute,
  GrooveForm,
  ObjectType,
  SceneObject,
  SurfaceProfile,
  YardLayout,
} from "../yard/types";
import { assignHardware, editModeAvailable } from "../yard/poses";
import {
  bindingKind,
  changeObjectType,
  channelsFor,
  chooseRoof,
  chooseShape,
  clearCornerCut,
  cutCorner,
  hardwareKey,
  readCornerCuts,
  rotateQuarter,
  setCornerCut,
  setEdgeOpen,
  setExtendsYard,
  setPosition,
  setRoofRise,
} from "./edit";
import type { HardwareChoice } from "./edit";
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

const COLOUR_TOKENS: ColourToken[] = ["slate", "royal", "green", "blue", "amber", "soil"];

const SOLIDS: { shape: BlockShape; label: string }[] = [
  { shape: "box", label: "Rectangle" },
  { shape: "cylinder", label: "Cylinder" },
];

const ROUNDED: { shape: BlockShape; label: string } = {
  shape: "rounded-cylinder",
  label: "Rounded cylinder",
};

/**
 * Solids the appearance tab offers for one block.
 *
 * A pump lists the rectangle, the cylinder, and the pump body. A zone
 * also lists the garden bed and the pot. Every other block lists the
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
    return [...SOLIDS, ROUNDED, { shape: "garden-bed", label: "Garden bed" }, { shape: "pot", label: "Pot" }];
  }
  return [...SOLIDS, ROUNDED];
}

type EditorTab = "yard" | "place" | "appearance" | "link";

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
 * Palette, selection inspector, and save for the yard draft.
 *
 * Save and Cancel stay above four tabs. Yard adds a block. Place, Appearance,
 * and Link edit the selected block. Appearance is the third tab.
 *
 * @param props - Draft document and the handlers that change it.
 * @returns The floating editor card.
 */
export function Editor(props: {
  draft: YardLayout;
  selectedId: string | null;
  choices: HardwareChoice[];
  bindings: BindingItem[];
  notice: string;
  onAdd: (type: ObjectType) => void;
  onChange: (object: SceneObject) => void;
  onDelete: (id: string) => void;
  onBind: (items: BindingItem[]) => void;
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
    { id: "link", label: "Link", icon: <LinkIcon /> },
  ];
  return (
    <aside className="editor frost" aria-label="Edit yard">
      <div className="row">
        <button type="button" className="save" onClick={props.onSave}>
          Save
        </button>
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
      {props.notice !== "" ? <p className="notice">{props.notice}</p> : null}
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
      <div data-panel="yard" hidden={tab !== "yard"} role="tabpanel">
        <div className="add-block">
          <label>
            Type
            <select aria-label="Type" value={addType} onChange={(event) => setAddType(event.target.value as ObjectType)}>
              {PALETTE.map((item) => (
                <option key={item.type} value={item.type}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => props.onAdd(addType)}>
            Add block
          </button>
        </div>
        {selected === null ? <p className="meta">Select a block, or add one.</p> : null}
      </div>
      {selected === null ? null : (
        <>
          <div data-panel="place" hidden={tab !== "place"} role="tabpanel">
            <PlaceFields object={selected} onChange={props.onChange} onDelete={props.onDelete} />
          </div>
          <div data-panel="appearance" hidden={tab !== "appearance"} role="tabpanel">
            <AppearanceFields object={selected} onChange={props.onChange} />
          </div>
          <div data-panel="link" hidden={tab !== "link"} role="tabpanel">
            <LinkFields
              object={selected}
              choices={props.choices}
              bindings={props.bindings}
              onBind={props.onBind}
            />
          </div>
        </>
      )}
    </aside>
  );
}

/**
 * Name, type, position, size, facing, and delete for one block.
 *
 * @param props - The block and the handlers for its fields.
 * @returns The place panel.
 */
function PlaceFields(props: {
  object: SceneObject;
  onChange: (object: SceneObject) => void;
  onDelete: (id: string) => void;
}) {
  const { object } = props;
  return (
    <div className="inspector">
      <label>
        Block type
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
      </label>
      <label>
        Name
        <input
          aria-label="Name"
          value={object.name}
          onChange={(event) => props.onChange({ ...object, name: event.target.value })}
        />
      </label>
      <AxisField object={object} axis="x" label="Position X" kind="position" onChange={props.onChange} />
      <AxisField object={object} axis="y" label="Position Y" kind="position" onChange={props.onChange} />
      <AxisField object={object} axis="z" label="Position Z" kind="position" onChange={props.onChange} />
      <AxisField object={object} axis="x" label="Size X" kind="size" onChange={props.onChange} />
      <AxisField
        object={object}
        axis="y"
        label={object.type === "building" ? "Wall height" : "Size Y"}
        kind="size"
        onChange={props.onChange}
      />
      <AxisField object={object} axis="z" label="Size Z" kind="size" onChange={props.onChange} />
      <button type="button" onClick={() => props.onChange(rotateQuarter(object))}>
        Rotate 90°
      </button>
      <button type="button" onClick={() => props.onDelete(object.id)}>
        Delete
      </button>
    </div>
  );
}

/**
 * Colour, solid, and surface for one block.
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
      <div className="swatches" role="group" aria-label="Colour">
        {COLOUR_TOKENS.map((token) => (
          <button
            key={token}
            type="button"
            aria-label={token}
            aria-pressed={object.colour === token}
            style={{ background: COLOURS[token] }}
            onClick={() => props.onChange({ ...object, colour: token })}
          />
        ))}
      </div>
      <div className="choice-row" role="group" aria-label="Shape">
        {shapesFor(object.type).map((item) => (
          <button
            key={item.shape}
            type="button"
            aria-pressed={shape === item.shape}
            onClick={() => props.onChange(chooseShape(object, item.shape))}
          >
            {item.label}
          </button>
        ))}
      </div>
      {isFinishedShape(shape) ? null : (
        <>
          <div className="choice-row" role="group" aria-label="Surface">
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
            <div className="choice-row" role="group" aria-label="Flute">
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
          ) : null}
          {profile.kind === "grooves" || profile.kind === "cross" ? (
            <GrooveFields object={object} profile={profile} onChange={props.onChange} />
          ) : null}
        </>
      )}
    </div>
  );
}

/**
 * Colour, roof, corner bites, and whether a building joins the lawn.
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
      <div className="swatches" role="group" aria-label="Colour">
        {COLOUR_TOKENS.map((token) => (
          <button
            key={token}
            type="button"
            aria-label={token}
            aria-pressed={props.object.colour === token}
            style={{ background: COLOURS[token] }}
            onClick={() => props.onChange({ ...props.object, colour: token })}
          />
        ))}
      </div>
      <div className="choice-row" role="group" aria-label="Roof">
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
 * @returns Three number fields and the cut shape.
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
      <div className="choice-row" role="group" aria-label="Groove form">
        {(["rectangle", "trapezoid"] as GrooveForm[]).map((form) => (
          <button key={form} type="button" aria-pressed={props.profile.form === form} onClick={() => set(form, props.profile.depth, props.profile.width, props.profile.spacing)}>
            {form === "rectangle" ? "Rectangle" : "Trapezoid"}
          </button>
        ))}
      </div>
      <GrooveNumber
        label="Groove depth"
        value={props.profile.depth}
        onChange={(value) => set(props.profile.form, value, props.profile.width, props.profile.spacing)}
      />
      <GrooveNumber
        label="Groove width"
        value={props.profile.width}
        onChange={(value) => set(props.profile.form, props.profile.depth, value, props.profile.spacing)}
      />
      <GrooveNumber
        label="Groove spacing"
        value={props.profile.spacing}
        onChange={(value) => set(props.profile.form, props.profile.depth, props.profile.width, value)}
      />
    </>
  );
}

/**
 * Hardware link for one block.
 *
 * Decor, plant, and building have nothing to bind. The other types keep the channel
 * list they had on the old card.
 *
 * @param props - The block, the discovered channels, and the bind handler.
 * @returns The link panel.
 */
function LinkFields(props: {
  object: SceneObject;
  choices: HardwareChoice[];
  bindings: BindingItem[];
  onBind: (items: BindingItem[]) => void;
}) {
  const { object } = props;
  const kind = bindingKind(object.type);
  const stored = props.bindings.find((item) => item.object_id === object.id);
  const current = stored !== undefined && stored.kind === kind ? stored : undefined;
  const options = linkOptions(object, props.choices, current);
  if (kind === null) {
    return <p className="meta">This block does not link to hardware.</p>;
  }
  return (
    <div className="inspector">
      <label>
        Link
        <select
          aria-label={`Link ${object.name}`}
          value={current === undefined ? "" : hardwareKey(current)}
          onChange={(event) => changeLink(event.target.value, object, options, current, props)}
        >
          <option value="">Not linked</option>
          {options.map((choice) => (
            <option key={hardwareKey(choice)} value={hardwareKey(choice)}>
              {choice.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

/**
 * One position or size field.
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
  return (
    <label>
      {props.label}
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
 * @param props - Label, current value, and the change handler.
 * @returns A number input.
 */
function GrooveNumber(props: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <label>
      {props.label}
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

/**
 * Channels the selected block may bind, plus its current link if that
 * channel is not in the live list.
 *
 * @param object - Selected block.
 * @param choices - Discovered hardware.
 * @param current - Binding stored for this block, if any.
 * @returns Options for the link dropdown.
 */
function linkOptions(
  object: SceneObject,
  choices: HardwareChoice[],
  current: BindingItem | undefined,
): HardwareChoice[] {
  const listed = channelsFor(object.type, choices);
  if (current === undefined || listed.some((choice) => hardwareKey(choice) === hardwareKey(current))) {
    return listed;
  }
  const slot = current.slot === null ? "" : ` ${current.slot}`;
  const channel = current.channel === null ? "" : `.${current.channel}`;
  return [
    ...listed,
    {
      prefix: current.prefix,
      slot: current.slot,
      channel: current.channel,
      kind: current.kind,
      label: `${current.prefix} ${current.kind}${slot}${channel}`,
    },
  ];
}

/**
 * Replace or clear the selected block's binding.
 *
 * @param value - Dropdown value. Empty clears the link.
 * @param object - Selected block.
 * @param options - Choices currently shown.
 * @param current - Binding stored for this block, if any.
 * @param props - Bindings and the save handler.
 */
function changeLink(
  value: string,
  object: SceneObject,
  options: HardwareChoice[],
  current: BindingItem | undefined,
  props: { bindings: BindingItem[]; onBind: (items: BindingItem[]) => void },
): void {
  if (value === "") {
    if (current !== undefined) {
      props.onBind(assignHardware(props.bindings, "", current));
    }
    return;
  }
  const choice = options.find((item) => hardwareKey(item) === value);
  if (choice !== undefined) {
    props.onBind(assignHardware(props.bindings, object.id, choice));
  }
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

/** Chain drawn for the Link tab. */
function LinkIcon(): ReactNode {
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true">
      <path
        d="M7.2 10.8 5.6 12.4a2.4 2.4 0 0 1-3.4-3.4L4.6 6.6a2.4 2.4 0 0 1 3.4 0M10.8 7.2l1.6-1.6a2.4 2.4 0 0 1 3.4 3.4L13.4 11.4a2.4 2.4 0 0 1-3.4 0"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
