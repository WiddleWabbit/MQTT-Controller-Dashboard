import { useEffect, useState } from "react";
import { AccountPanel } from "./AccountPanel";
import { Editor, EditorFrame } from "./editor/Editor";
import { createObject, hardwareChoices, nextPlacement } from "./editor/edit";
import { applySnapshot } from "./live/applySnapshot";
import type { CommandSender } from "./StatusPage";
import { StatusPage } from "./StatusPage";
import type { WatchSnapshot } from "./live/types";
import { SchedulesPage } from "./schedules/SchedulesPage";
import type { ScheduleRequest, ScheduleRow, SiteSettings } from "./schedules/form";
import { SettingsPage } from "./settings/SettingsPage";
import type { SiteRequest } from "./settings/site";
import { rotateNorth } from "./yard/frame";
import { ObjectPage } from "./yard/ObjectPage";
import { editModeAvailable } from "./yard/poses";
import type { WalkType } from "./yard/walk";
import { isWalkType, orderedOfType, stepObject } from "./yard/walk";
import { YardView } from "./yard/YardView";
import type { BindingItem, BindingSet, GridPoint, ObjectType, SceneObject, YardLayout } from "./yard/types";

/**
 * Open the yard, then the status socket, and sign in before commanding hardware.
 *
 * @returns The yard and the hardware page.
 */
export function App() {
  const [page, setPage] = useState<"yard" | "hardware" | "schedules" | "settings" | WalkType>("yard");
  const [focusId, setFocusId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<WatchSnapshot | null>(null);
  const [layout, setLayout] = useState<YardLayout | null>(null);
  const [bindings, setBindings] = useState<BindingSet | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [ready, setReady] = useState(false);
  const [width, setWidth] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<YardLayout | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [site, setSite] = useState<SiteSettings>({ timezone: "UTC", latitude: null, longitude: null });
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);

  useEffect(() => {
    const read = () => setWidth(window.innerWidth);
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);

  useEffect(() => {
    if (!editModeAvailable(width, authenticated)) {
      setEditing(false);
      setDraft(null);
    }
  }, [width, authenticated]);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/session", { credentials: "same-origin" })
      .then((response) => response.json())
      .then((body: { authenticated?: boolean }) => {
        if (!cancelled) {
          setAuthenticated(body.authenticated === true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMessage("The dashboard is not reachable.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/bootstrap", { credentials: "same-origin" })
      .then((response) => response.json())
      .then((body: { layout: YardLayout; bindings: BindingSet; live: WatchSnapshot; site?: SiteSettings }) => {
        if (cancelled) {
          return;
        }
        setLayout(body.layout);
        setBindings(body.bindings);
        setSnapshot(body.live);
        if (body.site !== undefined) {
          setSite(body.site);
        }
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setMessage("The dashboard is not reachable.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!ready) {
      return;
    }
    let socket: WebSocket | undefined;
    // Development runs this effect twice. Connecting immediately aborts the
    // first socket, and Vite then logs `write ECONNABORTED` on the proxy.
    // The timer lets that first run cancel before a socket exists.
    // The socket opens after the yard document is committed.
    const timer = window.setTimeout(() => {
      const protocol = window.location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${protocol}://${window.location.host}/api/ws`);
      socket.onmessage = (event: MessageEvent<string>) => {
        const messageBody = JSON.parse(event.data) as WatchSnapshot;
        setSnapshot((current) => applySnapshot(current, messageBody));
      };
    }, 0);
    return () => {
      window.clearTimeout(timer);
      socket?.close();
    };
  }, [ready]);

  useEffect(() => {
    if (page !== "schedules") {
      return;
    }
    let cancelled = false;
    void fetch("/api/schedules", { credentials: "same-origin" })
      .then((response) => response.json())
      .then((body: { schedules?: ScheduleRow[] }) => {
        if (!cancelled) {
          setSchedules(body.schedules ?? []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setNotice("Schedules could not be loaded.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [page, snapshot]);

  const onCommand: CommandSender = (path, body) => {
    void fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(async (response) => {
      if (response.status === 202) {
        setNotice("Stored. The output count is not confirmed, so nothing was published.");
        return;
      }
      if (response.status === 401) {
        setAuthenticated(false);
        setNotice("");
        setMessage("Log in to command the hardware.");
        return;
      }
      if (!response.ok) {
        const error = await response.json().catch(() => ({ error: "rejected" }));
        setNotice(commandNotice(String(error.error ?? "rejected")));
        return;
      }
      setNotice("");
    });
  };

  const saveBindings = (items: BindingItem[]) => {
    if (bindings === null) {
      return;
    }
    void fetch("/api/bindings", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: bindings.revision, items }),
    }).then(async (response) => {
      if (response.status === 204) {
        const fresh = await fetch("/api/bootstrap", { credentials: "same-origin" });
        const body = (await fresh.json()) as {
          layout: YardLayout;
          bindings: BindingSet;
          live: WatchSnapshot;
          site?: SiteSettings;
        };
        setLayout(body.layout);
        setBindings(body.bindings);
        setSnapshot(body.live);
        if (body.site !== undefined) {
          setSite(body.site);
        }
        setNotice("");
        return;
      }
      if (response.status === 409) {
        const body = (await response.json()) as { bindings?: BindingSet };
        if (body.bindings !== undefined) {
          setBindings(body.bindings);
        }
        setNotice("Those links were changed somewhere else. Showing the saved links.");
        return;
      }
      if (response.status === 401) {
        setAuthenticated(false);
        setNotice("Log in to link hardware.");
        return;
      }
      setNotice("That link was not accepted.");
    });
  };

  const commitLayout = (document: YardLayout, closeEditor: boolean) => {
    void fetch("/api/layout", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...document, north: document.north ?? 0 }),
    }).then(async (response) => {
      if (response.status === 204) {
        const fresh = await fetch("/api/bootstrap", { credentials: "same-origin" });
        const body = (await fresh.json()) as {
          layout: YardLayout;
          bindings: BindingSet;
          live: WatchSnapshot;
          site?: SiteSettings;
        };
        setLayout(body.layout);
        setBindings(body.bindings);
        setSnapshot(body.live);
        if (body.site !== undefined) {
          setSite(body.site);
        }
        if (closeEditor) {
          setDraft(null);
          setEditing(false);
        }
        setNotice("");
        return;
      }
      if (response.status === 409) {
        const body = (await response.json()) as { error?: string; layout?: YardLayout };
        if (body.error === "schedule_ref") {
          setNotice("A schedule still uses a block you removed. Change that schedule before deleting the block.");
          return;
        }
        if (body.layout !== undefined) {
          setLayout(body.layout);
          if (closeEditor) {
            setDraft(body.layout);
          }
        }
        setNotice("The yard was changed in another window. Showing the saved yard.");
        return;
      }
      if (response.status === 401) {
        setAuthenticated(false);
        if (closeEditor) {
          setEditing(false);
          setDraft(null);
        }
        setNotice("Log in to edit the yard.");
        return;
      }
      setNotice("That yard was not accepted.");
    });
  };

  const saveLayout = () => {
    if (draft === null) {
      return;
    }
    commitLayout(draft, true);
  };

  const moveObject = (id: string, position: GridPoint) => {
    setDraft((current) => {
      if (current === null) {
        return current;
      }
      return {
        ...current,
        objects: current.objects.map((object) => (object.id === id ? { ...object, position } : object)),
      };
    });
  };

  const addObject = (type: ObjectType) => {
    if (draft === null || draft.objects.length >= 200) {
      return;
    }
    const id = crypto.randomUUID();
    setDraft({
      ...draft,
      objects: [...draft.objects, createObject(type, id, nextPlacement(draft.objects))],
    });
    setSelectedId(id);
  };

  const changeObject = (next: SceneObject) => {
    setDraft((current) => {
      if (current === null) {
        return current;
      }
      return {
        ...current,
        objects: current.objects.map((object) => (object.id === next.id ? next : object)),
      };
    });
  };

  const saveObject = (next: SceneObject) => {
    if (editing && draft !== null) {
      changeObject(next);
      setNotice("Updated in this edit. Save the yard to keep it.");
      return;
    }
    if (layout === null) {
      return;
    }
    commitLayout(
      {
        revision: layout.revision,
        north: layout.north ?? 0,
        objects: layout.objects.map((object) => (object.id === next.id ? next : object)),
      },
      false,
    );
  };

  const deleteObject = (id: string) => {
    setDraft((current) => {
      if (current === null) {
        return current;
      }
      return { ...current, objects: current.objects.filter((object) => object.id !== id) };
    });
    setSelectedId((current) => (current === id ? null : current));
  };

  const reloadSchedules = () => {
    void fetch("/api/schedules", { credentials: "same-origin" })
      .then((response) => response.json())
      .then((body: { schedules?: ScheduleRow[] }) => {
        setSchedules(body.schedules ?? []);
      })
      .catch(() => {
        setNotice("Schedules could not be loaded.");
      });
  };

  const saveSchedule = (body: ScheduleRequest, id: string | null) => {
    void fetch(id === null ? "/api/schedules" : `/api/schedules/${id}`, {
      method: id === null ? "POST" : "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((response) => {
      if (response.status === 204) {
        reloadSchedules();
        setNotice("");
        return;
      }
      if (response.status === 401) {
        setAuthenticated(false);
        setNotice("Log in to edit schedules.");
        return;
      }
      setNotice("That schedule was not accepted.");
    });
  };

  const deleteSchedule = (id: string) => {
    void fetch(`/api/schedules/${id}`, { method: "DELETE", credentials: "same-origin" }).then((response) => {
      if (response.status === 204) {
        reloadSchedules();
        setNotice("");
        return;
      }
      if (response.status === 401) {
        setAuthenticated(false);
        setNotice("Log in to edit schedules.");
        return;
      }
      setNotice("That schedule was not deleted.");
    });
  };

  const saveTimezone = (timezone: string) => {
    void fetch("/api/site", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ timezone, latitude: site.latitude, longitude: site.longitude }),
    }).then((response) => {
      if (response.status === 204) {
        setSite((current) => ({ ...current, timezone }));
        setNotice("");
        return;
      }
      if (response.status === 401) {
        setAuthenticated(false);
        setNotice("Log in to set the time zone.");
        return;
      }
      setNotice("That time zone was not accepted.");
    });
  };

  const saveSite = (body: SiteRequest) => {
    void fetch("/api/site", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((response) => {
      if (response.status === 204) {
        setSite(body);
        setNotice("");
        return;
      }
      if (response.status === 401) {
        setAuthenticated(false);
        setNotice("Log in to change settings.");
        return;
      }
      setNotice("That site was not accepted.");
    });
  };

  const turnNorth = () => {
    setDraft((current) => {
      if (current === null) {
        return current;
      }
      return { ...current, north: rotateNorth(current.north ?? 0) };
    });
  };

  const yardReady = layout !== null && snapshot !== null && bindings !== null;
  const shownLayout = editing && draft !== null ? draft : layout;
  const canEdit = editModeAvailable(width, authenticated);

  const openType = (type: WalkType) => {
    const source = shownLayout?.objects ?? [];
    const first = orderedOfType(source, type)[0];
    setPage(type);
    setFocusId(first?.id ?? null);
    if (!(canEdit && editing)) {
      setSelectedId(first?.id ?? null);
    }
  };

  const focused = shownLayout?.objects.find((object) => object.id === focusId) ?? null;
  const focusedBinding = bindings?.items.find((item) => item.object_id === focusId);
  const focusedCutoff = (snapshot?.cutoff_unprotected ?? []).some(
    (row) => row.prefix === focusedBinding?.prefix && row.slot === focusedBinding?.slot,
  );

  const stepFocus = (direction: 1 | -1) => {
    if (shownLayout === null || focusId === null) {
      return;
    }
    const current = shownLayout.objects.find((object) => object.id === focusId);
    if (current === undefined || !isWalkType(current.type)) {
      return;
    }
    const next = stepObject(orderedOfType(shownLayout.objects, current.type), focusId, direction);
    if (next === null) {
      return;
    }
    setFocusId(next);
    if (!(canEdit && editing)) {
      setSelectedId(next);
    }
  };

  return (
    <div className="shell">
      {yardReady && shownLayout !== null ? (
        <YardView
          layout={shownLayout}
          bindings={bindings.items}
          reported={snapshot.reported}
          levels={snapshot.levels ?? []}
          editing={canEdit && editing}
          sun={snapshot.sun ?? null}
          focusId={canEdit && editing ? null : focusId}
          onRotateNorth={canEdit && editing ? turnNorth : undefined}
          selectedId={selectedId}
          onSelect={(id) => {
            setSelectedId(id);
            if (canEdit && editing || id === null || shownLayout === null) {
              return;
            }
            const object = shownLayout.objects.find((item) => item.id === id);
            if (object !== undefined && isWalkType(object.type)) {
              setPage(object.type);
              setFocusId(id);
            }
          }}
          onMoveObject={canEdit && editing ? moveObject : undefined}
          onChangeObject={canEdit && editing ? changeObject : undefined}
        />
      ) : (
        <section className="yard">
          <p className="wait yard-fail">Waiting for the dashboard.</p>
        </section>
      )}
      <aside className="sidebar">
        <p className="brand">Watering</p>
        <nav className="nav">
          <button
            type="button"
            aria-current={page === "yard" ? "page" : undefined}
            onClick={() => {
              setPage("yard");
              setFocusId(null);
              if (!(canEdit && editing)) {
                setSelectedId(null);
              }
            }}
          >
            Yard
          </button>
          {(
            [
              ["tank", "Tanks"],
              ["zone", "Zones"],
              ["pump", "Pumps"],
              ["controller", "Controllers"],
            ] as const
          ).map(([type, label]) => (
            <button
              key={type}
              type="button"
              aria-current={page === type ? "page" : undefined}
              onClick={() => openType(type)}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            aria-current={page === "hardware" ? "page" : undefined}
            onClick={() => setPage("hardware")}
          >
            Hardware
          </button>
          <button
            type="button"
            aria-current={page === "schedules" ? "page" : undefined}
            onClick={() => setPage("schedules")}
          >
            Schedules
          </button>
          <button
            type="button"
            aria-current={page === "settings" ? "page" : undefined}
            onClick={() => setPage("settings")}
          >
            Settings
          </button>
        </nav>
        <EditorFrame widthPx={width} authenticated={authenticated}>
          {!editing ? (
            <button
              type="button"
              className="edit-yard"
              onClick={() => {
                if (layout === null) {
                  return;
                }
                setDraft(layout);
                setSelectedId(null);
                setPage("yard");
                setFocusId(null);
                setEditing(true);
              }}
            >
              Edit yard
            </button>
          ) : null}
        </EditorFrame>
        <p className={snapshot?.mqtt_connected ? "ok" : "down"}>
          {snapshot === null ? "Waiting for the dashboard." : snapshot.mqtt_connected ? "Broker connected" : "Broker disconnected"}
        </p>
        <AccountPanel
          authenticated={authenticated}
          message={message}
          onLogin={(password) => {
            void postJson("/api/login", { password }).then((response) => {
              if (response.status === 204) {
                setAuthenticated(true);
                setMessage("");
                return;
              }
              if (response.status === 409) {
                setMessage("Set the first password below. From another computer, use the setup token printed by the server.");
                return;
              }
              setMessage("That password was not accepted.");
            });
          }}
          onSetup={(password, setupToken) => {
            const body: { password: string; setup_token?: string } = { password };
            if (setupToken.trim() !== "") {
              body.setup_token = setupToken.trim();
            }
            void postJson("/api/setup", body).then((response) => {
              if (response.status === 201) {
                setAuthenticated(true);
                setMessage("");
                return;
              }
              if (response.status === 409) {
                setMessage("An account already exists. Log in.");
                return;
              }
              setMessage("Setup was not accepted. Check the password length and the setup token.");
            });
          }}
          onLogout={() => {
            void fetch("/api/logout", { method: "POST", credentials: "same-origin" }).then(() => {
              setAuthenticated(false);
              setNotice("");
            });
          }}
        />
      </aside>
      {isWalkType(page) && shownLayout !== null ? (
        <div className="sheet">
          <ObjectPage
            type={page}
            object={focused}
            binding={focusedBinding}
            reported={snapshot?.reported ?? []}
            desired={snapshot?.desired ?? []}
            levels={snapshot?.levels ?? []}
            cutoff={focusedCutoff}
            authenticated={authenticated}
            onCommand={onCommand}
            onStep={(direction) => stepFocus(direction)}
            onSave={authenticated ? saveObject : undefined}
          />
        </div>
      ) : null}
      {page === "hardware" ? (
        <div className="sheet">
          <StatusPage
            snapshot={snapshot}
            authenticated={authenticated}
            notice={notice}
            onCommand={onCommand}
            onAddPrefix={(prefix) => {
              void postJson("/api/controllers", { prefix }).then((response) => {
                if (response.status === 204) {
                  setNotice("");
                  return;
                }
                setNotice(response.status === 409 ? "That controller is already listed." : "The prefix was not accepted.");
              });
            }}
            objects={layout?.objects ?? []}
            bindings={bindings?.items ?? []}
            onBind={saveBindings}
          />
        </div>
      ) : null}
      {page === "schedules" ? (
        <div className="sheet">
          <SchedulesPage
            schedules={schedules}
            site={site}
            objects={layout?.objects ?? []}
            authenticated={authenticated}
            notice={notice}
            onSave={saveSchedule}
            onDelete={deleteSchedule}
            onSite={saveTimezone}
          />
        </div>
      ) : null}
      {page === "settings" ? (
        <div className="sheet">
          <SettingsPage
            site={site}
            authenticated={authenticated}
            notice={notice}
            onSave={saveSite}
          />
        </div>
      ) : null}
      <EditorFrame widthPx={width} authenticated={authenticated}>
        {editing && draft !== null ? (
          <Editor
            draft={draft}
            selectedId={selectedId}
            choices={hardwareChoices(snapshot?.reported ?? [], snapshot?.prefixes ?? [])}
            bindings={bindings?.items ?? []}
            notice={notice}
            onAdd={addObject}
            onChange={changeObject}
            onDelete={deleteObject}
            onBind={(items) => {
              const savedType = new Map((layout?.objects ?? []).map((object) => [object.id, object.type]));
              const draftType = new Map(draft.objects.map((object) => [object.id, object.type]));
              for (const item of items) {
                const saved = savedType.get(item.object_id);
                if (saved === undefined) {
                  setNotice("Save the yard before linking a new block.");
                  return;
                }
                if (saved !== draftType.get(item.object_id)) {
                  setNotice("Save the type change before linking this block.");
                  return;
                }
              }
              saveBindings(items);
            }}
            onSave={saveLayout}
            onCancel={() => {
              setEditing(false);
              setDraft(null);
              setNotice("");
            }}
          />
        ) : null}
      </EditorFrame>
    </div>
  );
}


/**
 * POST a JSON object and keep the session cookie.
 *
 * @param path - API path.
 * @param body - JSON object.
 * @returns The response.
 */
function postJson(path: string, body: object): Promise<Response> {
  return fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}


/**
 * Turn an error code into a short sentence.
 *
 * @param error - `error` field from the API.
 * @returns Text for the notice line.
 */
function commandNotice(error: string): string {
  if (error === "pump_fault") {
    return "The pump is faulted. Reset it before turning it on.";
  }
  if (error === "not_fault") {
    return "Reset is only available while the pump reports a fault.";
  }
  return "The command was not accepted.";
}
