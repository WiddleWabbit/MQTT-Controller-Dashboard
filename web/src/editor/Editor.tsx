import { useEffect, useState, type ReactNode } from "react";
import { COLOURS } from "../yard/colours";
import { assignHardware, editModeAvailable } from "../yard/poses";
import type { BindingItem, ColourToken, ObjectType, SceneObject, YardLayout } from "../yard/types";
import { bindingKind, changeObjectType, channelsFor, hardwareKey, rotateQuarter } from "./edit";
import type { HardwareChoice } from "./edit";
import { resizeFromAxisDrag } from "./handles";

const PALETTE: { type: ObjectType; label: string }[] = [
  { type: "tank", label: "Tank" },
  { type: "zone", label: "Zone" },
  { type: "pump", label: "Pump" },
  { type: "controller", label: "Controller" },
  { type: "plant", label: "Plant" },
  { type: "decor", label: "Decor" },
];

const COLOUR_TOKENS: ColourToken[] = ["slate", "royal", "green", "blue", "amber", "soil"];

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
  const [addType, setAddType] = useState<ObjectType>(selected?.type ?? "zone");
  useEffect(() => {
    if (selected !== null) {
      setAddType(selected.type);
    }
  }, [selected?.id, selected?.type]);
  return (
    <aside className="editor" aria-label="Edit yard">
      <div className="row">
        <button type="button" className="save" onClick={props.onSave}>
          Save
        </button>
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
      {props.notice !== "" ? <p className="notice">{props.notice}</p> : null}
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
      {selected === null ? (
        <p className="meta">Select a block, or add one.</p>
      ) : (
        <ObjectFields
          object={selected}
          choices={props.choices}
          bindings={props.bindings}
          onChange={props.onChange}
          onDelete={props.onDelete}
          onBind={props.onBind}
        />
      )}
    </aside>
  );
}

/**
 * Fields for the selected block.
 *
 * @param props - The block and the handlers for its fields.
 * @returns Type, name, size, facing, colour, link, and delete.
 */
function ObjectFields(props: {
  object: SceneObject;
  choices: HardwareChoice[];
  bindings: BindingItem[];
  onChange: (object: SceneObject) => void;
  onDelete: (id: string) => void;
  onBind: (items: BindingItem[]) => void;
}) {
  const { object } = props;
  const kind = bindingKind(object.type);
  const stored = props.bindings.find((item) => item.object_id === object.id);
  const current = stored !== undefined && stored.kind === kind ? stored : undefined;
  const options = linkOptions(object, props.choices, current);
  return (
    <div className="inspector">
      <label>
        Block type
        <select
          aria-label="Block type"
          value={object.type}
          onChange={(event) =>
            props.onChange(changeObjectType(object, event.target.value as ObjectType))
          }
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
      <SizeField object={object} axis="x" label="X" onChange={props.onChange} />
      <SizeField object={object} axis="y" label="Y" onChange={props.onChange} />
      <SizeField object={object} axis="z" label="Z" onChange={props.onChange} />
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
      <button type="button" onClick={() => props.onChange(rotateQuarter(object))}>
        Rotate 90°
      </button>
      {kind !== null ? (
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
      ) : null}
      <button type="button" onClick={() => props.onDelete(object.id)}>
        Delete
      </button>
    </div>
  );
}

/**
 * One size field. The value is snapped and kept between 1 and 64.
 *
 * @param props - Axis and the block.
 * @returns A number input.
 */
function SizeField(props: {
  object: SceneObject;
  axis: "x" | "y" | "z";
  label: string;
  onChange: (object: SceneObject) => void;
}) {
  return (
    <label>
      {props.label}
      <input
        aria-label={props.label}
        type="number"
        min={1}
        max={64}
        value={props.object.size[props.axis]}
        onChange={(event) => {
          const next = Number(event.target.value);
          props.onChange(resizeFromAxisDrag(props.object, props.axis, next - props.object.size[props.axis]));
        }}
      />
    </label>
  );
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
