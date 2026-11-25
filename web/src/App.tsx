import { useEffect, useState } from "react";
import { AccountDialog, AccountPanel } from "./AccountPanel";
import { Editor, EditorFrame } from "./editor/Editor";
import { createObject, dropSourceTank, nextPlacement } from "./editor/edit";
import { newObjectId } from "./editor/id";
import { applySnapshot } from "./live/applySnapshot";
import { commandNotice, pendingNotice } from "./live/commands";
import { deleteBlockedNotice, deleteControllerOutcome, linkedNames } from "./live/controllers";
import {
  browserStore,
  loadPageZoom,
  loadScheduleBar,
  loadYardStyle,
  savePageZoom,
  saveScheduleBar,
  saveYardStyle,
} from "./preferences";
import type { CommandSender } from "./StatusPage";
import { StatusPage } from "./StatusPage";
import { slotLogPath, useMqttLog } from "./live/mqttLog";
import type { WatchSnapshot } from "./live/types";
import { ReportsPage } from "./reports/ReportsPage";
import { SchedulesPage } from "./schedules/SchedulesPage";
import { DEFAULT_SITE, type ScheduleRequest, type ScheduleRow, type SiteSettings } from "./schedules/form";
import { SettingsPage } from "./settings/SettingsPage";
import type { SiteRequest } from "./settings/site";
import { MenuRail } from "./shell/MenuRail";
import { PhoneFrame } from "./shell/PhoneFrame";
import { PhoneHome } from "./shell/PhoneHome";
import { phoneHome } from "./shell/phone";
import { ScheduleBar } from "./shell/ScheduleBar";
import { cameraCloseUp, phoneLayout, scheduleSummaryVisible, widePage, yardScheduleFocus } from "./shell/sheets";
import { YardTools } from "./shell/YardTools";
import { fieldBackground, type YardStyle } from "./yard/appearance";
import { yardWeather } from "./yard/daylight";
import { HOME_VIEW_BACK } from "./yard/frame";
import { northClick } from "./yard/north";
import { ObjectPage } from "./yard/ObjectPage";
import { editModeAvailable } from "./yard/poses";
import { useSolarPosition } from "./yard/solar";
import type { WalkType } from "./yard/walk";
import { isWalkType, orderedOfType, stepObject } from "./yard/walk";
import { WeatherVeil } from "./yard/WeatherVeil";
import { YardView } from "./yard/YardView";
import type { BindingItem, BindingSet, GridPoint, ObjectType, SceneObject, YardLayout } from "./yard/types";

/**
 * Open the yard, then the status socket, and sign in before commanding hardware.
 *
 * @returns The yard and the hardware page.
 */
export function App() {
  const [page, setPage] = useState<"yard" | "hardware" | "schedules" | "reports" | "settings" | WalkType>("yard");
  const [focusId, setFocusId] = useState<string | null>(null);
  const [scheduleFocusId, setScheduleFocusId] = useState<string | null>(null);
  const [summaryFocusId, setSummaryFocusId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<WatchSnapshot | null>(null);
  const [layout, setLayout] = useState<YardLayout | null>(null);
  const [bindings, setBindings] = useState<BindingSet | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [setupRequired, setSetupRequired] = useState<boolean | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [ready, setReady] = useState(false);
  const [width, setWidth] = useState(() => (typeof window === "undefined" ? 701 : window.innerWidth));
  const [clock, setClock] = useState(() => new Date());
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<YardLayout | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [site, setSite] = useState<SiteSettings>(DEFAULT_SITE);
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [schedulesLoaded, setSchedulesLoaded] = useState(false);
  const [style, setStyle] = useState<YardStyle>(() => loadYardStyle(browserStore()));
  const [schedulesOpen, setSchedulesOpen] = useState(() => loadScheduleBar(browserStore()));
  const [pageZoom, setPageZoom] = useState(() => loadPageZoom(browserStore()));
  const [posedField, setPosedField] = useState<string | null>(null);
  const [viewBack, setViewBack] = useState<readonly [number, number, number]>(HOME_VIEW_BACK);
  const [openLog, setOpenLog] = useState<{ prefix: string; slot: number } | null>(null);
  const slotLog = useMqttLog(openLog === null ? null : slotLogPath(openLog.prefix, openLog.slot));
  const sun = useSolarPosition(site.latitude, site.longitude);

  useEffect(() => {
    const read = () => setWidth(window.innerWidth);
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);

  useEffect(() => {
    if (!phoneLayout(width)) {
      return;
    }
    setClock(new Date());
    const timer = window.setInterval(() => setClock(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, [width]);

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
      .then((body: { authenticated?: boolean; setup_required?: boolean }) => {
        if (!cancelled) {
          setAuthenticated(body.authenticated === true);
          setSetupRequired(body.setup_required === true);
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
        if (
          messageBody.weather_fetched_at !== undefined ||
          messageBody.weather_failed_at !== undefined ||
          messageBody.weather_failure !== undefined
        ) {
          setSite((current) => {
            const fetchedAt =
              messageBody.weather_fetched_at !== undefined ? messageBody.weather_fetched_at : current.weather_fetched_at;
            const failedAt =
              messageBody.weather_failed_at !== undefined ? messageBody.weather_failed_at : current.weather_failed_at;
            const failure =
              messageBody.weather_failure !== undefined ? messageBody.weather_failure : current.weather_failure;
            if (
              current.weather_fetched_at === fetchedAt &&
              current.weather_failed_at === failedAt &&
              current.weather_failure === failure
            ) {
              return current;
            }
            return {
              ...current,
              weather_fetched_at: fetchedAt,
              weather_failed_at: failedAt,
              weather_failure: failure,
            };
          });
        }
      };
    }, 0);
    return () => {
      window.clearTimeout(timer);
      socket?.close();
    };
  }, [ready]);

  useEffect(() => {
    // The yard draws a running schedule while the summary is closed, and
    // while Hardware or Schedules covers the map, so this follows the snapshot.
    if (snapshot === null) {
      return;
    }
    let cancelled = false;
    void fetch("/api/schedules", { credentials: "same-origin" })
      .then((response) => response.json())
      .then((body: { schedules?: ScheduleRow[] }) => {
        if (!cancelled) {
          setSchedules(body.schedules ?? []);
          setSchedulesLoaded(true);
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
  }, [snapshot]);

  const onCommand: CommandSender = (path, body) => {
    void fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(async (response) => {
      if (response.status === 202) {
        setNotice(pendingNotice(path));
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

  const commitLayout = (document: YardLayout, closeEditor: boolean, revert?: YardLayout) => {
    const restore = () => {
      if (revert !== undefined) {
        setLayout(revert);
      }
    };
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
          restore();
          setNotice("A schedule still uses a block you removed. Change that schedule before deleting the block.");
          return;
        }
        if (body.layout !== undefined) {
          setLayout(body.layout);
          if (closeEditor) {
            setDraft(body.layout);
          }
        } else {
          restore();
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
        restore();
        setNotice("Log in to edit the yard.");
        return;
      }
      restore();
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
    const id = newObjectId();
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
      const previous = current.objects.find((object) => object.id === next.id);
      let objects = current.objects.map((object) => (object.id === next.id ? next : object));
      if (previous !== undefined && previous.type === "tank" && next.type !== "tank") {
        objects = dropSourceTank(objects, next.id);
      }
      return { ...current, objects };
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
      return {
        ...current,
        objects: dropSourceTank(
          current.objects.filter((object) => object.id !== id),
          id,
        ),
      };
    });
    setSelectedId((current) => (current === id ? null : current));
  };

  const reloadSchedules = () => {
    void fetch("/api/schedules", { credentials: "same-origin" })
      .then((response) => response.json())
      .then((body: { schedules?: ScheduleRow[] }) => {
        setSchedules(body.schedules ?? []);
        setSchedulesLoaded(true);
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
        setSite((current) => ({
          ...body,
          weather_fetched_at: current.weather_fetched_at,
          weather_failed_at: current.weather_failed_at,
          weather_failure: current.weather_failure,
        }));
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
    const result = northClick({ authenticated, editing, layout, draft });
    if (result.notice !== "") {
      setNotice(result.notice);
      return;
    }
    if (result.draft !== null && result.draft !== draft) {
      setDraft(result.draft);
    }
    if (result.save && result.layout !== null && layout !== null) {
      setLayout(result.layout);
      commitLayout(result.layout, false, layout);
    }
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

  const summaryOpen = scheduleSummaryVisible(page, schedulesOpen);
  const shellClass = ["shell", summaryOpen ? "schedules-open" : "", canEdit && editing ? "editing" : ""]
    .filter((part) => part !== "")
    .join(" ");
  const homeField = fieldBackground(style, sun, shownLayout?.north ?? layout?.north ?? 0, HOME_VIEW_BACK);

  const chooseStyle = (next: YardStyle) => {
    setStyle(next);
    saveYardStyle(browserStore(), next);
  };

  const toggleSchedules = () => {
    setSchedulesOpen((current) => {
      const next = !current;
      saveScheduleBar(browserStore(), next);
      return next;
    });
  };

  const zoomedIn = isWalkType(page) ? pageZoom[page] : true;
  const toggleZoom = () => {
    if (!isWalkType(page)) {
      return;
    }
    setPageZoom((current) => {
      const next = { ...current, [page]: !current[page] };
      savePageZoom(browserStore(), next);
      return next;
    });
  };

  const closeSlotLog = () => {
    setOpenLog(null);
  };

  const openSlotLog = (prefix: string, slot: number) => {
    setOpenLog({ prefix, slot });
  };

  const signIn = (password: string) => {
    void postJson("/api/login", { password }).then((response) => {
      if (response.status === 204) {
        setAuthenticated(true);
        setSetupRequired(false);
        setAccountOpen(false);
        setMessage("");
        return;
      }
      if (response.status === 409) {
        setSetupRequired(true);
        setMessage("Set the first password. From another computer, use the setup token printed by the server.");
        return;
      }
      setMessage("That password was not accepted.");
    });
  };

  const setUp = (password: string, setupToken: string) => {
    const body: { password: string; setup_token?: string } = { password };
    if (setupToken.trim() !== "") {
      body.setup_token = setupToken.trim();
    }
    void postJson("/api/setup", body).then((response) => {
      if (response.status === 201) {
        setAuthenticated(true);
        setSetupRequired(false);
        setAccountOpen(false);
        setMessage("");
        return;
      }
      if (response.status === 409) {
        setSetupRequired(false);
        setMessage("An account already exists. Log in.");
        return;
      }
      setMessage("Setup was not accepted. Check the password length and the setup token.");
    });
  };

  const signOut = () => {
    void fetch("/api/logout", { method: "POST", credentials: "same-origin" }).then(() => {
      setAuthenticated(false);
      setNotice("");
    });
  };

  const weather = yardWeather(snapshot?.weather?.grade);
  const accountDialog = accountOpen ? (
    <AccountDialog
      setupRequired={setupRequired}
      message={message}
      onLogin={signIn}
      onSetup={setUp}
      onCancel={() => {
        setAccountOpen(false);
        setMessage("");
      }}
    />
  ) : null;

  if (phoneLayout(width)) {
    const home = phoneHome({
      objects: shownLayout?.objects ?? [],
      bindings: bindings?.items ?? [],
      reported: snapshot?.reported ?? [],
      levels: snapshot?.levels ?? [],
      schedules,
      now: clock,
      timeZone: site.timezone,
    });
    const openBlock = (kind: "tank" | "zone" | "pump", id: string) => {
      setPage(kind);
      setFocusId(id);
      setSelectedId(id);
    };
    return (
      <>
      <PhoneFrame
        page={page}
        clockLabel={home.clockLabel}
        onPage={(next) => {
          setPage(next);
          if (next === "yard") {
            setFocusId(null);
          }
        }}
        onReports={() => setPage("reports")}
        onAccount={() => setPage("settings")}
      >
        {notice === "" ? null : <p className="notice">{notice}</p>}
        {page === "yard" ? (
          <PhoneHome
            objects={shownLayout?.objects ?? []}
            bindings={bindings?.items ?? []}
            reported={snapshot?.reported ?? []}
            levels={snapshot?.levels ?? []}
            schedules={schedules}
            now={clock}
            timeZone={site.timezone}
            onOpen={(target) => {
              if (target.kind === "schedule") {
                setScheduleFocusId(target.id);
                setPage("schedules");
                return;
              }
              openBlock(target.kind, target.id);
            }}
          />
        ) : null}
        {isWalkType(page) ? (
          <div className="phone-page">
            <button
              type="button"
              className="phone-crumb"
              onClick={() => setPage(page === "controller" ? "hardware" : "yard")}
            >
              {page === "controller" ? "Hardware" : "Now"}
            </button>
            <ObjectPage
              type={page}
              object={focused}
              binding={focusedBinding}
              reported={snapshot?.reported ?? []}
              desired={snapshot?.desired ?? []}
              levels={snapshot?.levels ?? []}
              cutoff={focusedCutoff}
              slots={snapshot?.slots ?? []}
              objects={shownLayout?.objects ?? []}
              bindings={bindings?.items ?? []}
              cutoffs={snapshot?.cutoff_unprotected ?? []}
              authenticated={authenticated}
              onCommand={onCommand}
              onStep={(direction) => stepFocus(direction)}
              onSave={authenticated ? saveObject : undefined}
            />
          </div>
        ) : null}
        {page === "hardware" ? (
          <StatusPage
            snapshot={snapshot}
            authenticated={authenticated}
            notice={notice}
            onAddController={async (name, prefix) => {
              const response = await postJson("/api/controllers", { name, prefix });
              if (response.status === 204) {
                setNotice("");
                return "";
              }
              if (response.status === 401) {
                setAuthenticated(false);
                return "Log in to add a controller.";
              }
              if (response.status === 409) {
                return "That prefix is already listed.";
              }
              return "The prefix was not accepted.";
            }}
            onRename={(prefix, name) => {
              void fetch(`/api/controllers/${encodeURIComponent(prefix)}`, {
                method: "PATCH",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name }),
              }).then((response) => {
                if (response.status === 401) {
                  setAuthenticated(false);
                  setNotice("");
                  setMessage("Log in to rename a controller.");
                  return;
                }
                if (response.status !== 204) {
                  setNotice("The name was not saved.");
                }
              });
            }}
            openLog={openLog}
            logMessages={slotLog.messages}
            logError={slotLog.error}
            onOpenLog={openSlotLog}
            onCloseLog={closeSlotLog}
            onNotice={setNotice}
            onDeletePrefix={(prefix) => {
              void fetch(`/api/controllers/${encodeURIComponent(prefix)}`, {
                method: "DELETE",
                credentials: "same-origin",
              })
                .then((response) => {
                  const outcome = deleteControllerOutcome(response.status);
                  if (outcome.loginMessage !== "") {
                    setAuthenticated(false);
                    setNotice("");
                    setMessage(outcome.loginMessage);
                    return;
                  }
                  if (response.status === 409) {
                    const names = linkedNames(prefix, bindings?.items ?? [], layout?.objects ?? []);
                    setNotice(names.length > 0 ? deleteBlockedNotice(names) : outcome.notice);
                    return;
                  }
                  setNotice(outcome.notice);
                })
                .catch(() => {
                  setNotice("The controller was not deleted.");
                });
            }}
            objects={layout?.objects ?? []}
            bindings={bindings?.items ?? []}
            onBind={saveBindings}
          />
        ) : null}
        {page === "schedules" ? (
          <SchedulesPage
            presentation="day"
            focusId={scheduleFocusId}
            schedules={schedules}
            site={site}
            objects={layout?.objects ?? []}
            authenticated={authenticated}
            notice={notice}
            now={clock}
            onSave={saveSchedule}
            onDelete={deleteSchedule}
            onSite={saveTimezone}
            onFocus={setScheduleFocusId}
          />
        ) : null}
        {page === "reports" ? (
          <div className="phone-page">
            <button type="button" className="phone-crumb" onClick={() => setPage("yard")}>
              Now
            </button>
            <ReportsPage timeZone={site.timezone} now={clock} schedules={schedules} />
          </div>
        ) : null}
        {page === "settings" ? (
          <div className="phone-page">
            <button type="button" className="phone-crumb" onClick={() => setPage("yard")}>
              Now
            </button>
            <AccountPanel place="page" authenticated={authenticated} onOpen={() => setAccountOpen(true)} onLogout={signOut} />
            <SettingsPage
              site={site}
              authenticated={authenticated}
              notice={notice}
              style={style}
              onStyle={chooseStyle}
              onSave={saveSite}
            />
          </div>
        ) : null}
      </PhoneFrame>
      {accountDialog}
      </>
    );
  }

  return (
    <div
      className={shellClass}
      data-yard-style={style}
      style={{ background: yardReady && posedField !== null ? posedField : homeField }}
    >
      {yardReady && shownLayout !== null ? (
        <YardView
          layout={shownLayout}
          bindings={bindings.items}
          reported={snapshot.reported}
          desired={snapshot.desired}
          schedules={schedules}
          levels={snapshot.levels ?? []}
          editing={canEdit && editing}
          focusScheduleId={yardScheduleFocus(page, scheduleFocusId, schedulesOpen, summaryFocusId)}
          sun={sun}
          weather={weather}
          style={style}
          onField={setPosedField}
          onView={setViewBack}
          focusId={canEdit && editing ? null : focusId}
          closeUp={cameraCloseUp(page, zoomedIn)}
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
      <MenuRail
        page={page}
        connected={snapshot === null ? null : snapshot.mqtt_connected}
        authenticated={authenticated}
        onSelect={(next) => {
          if (next === "yard") {
            setPage("yard");
            setFocusId(null);
            if (!(canEdit && editing)) {
              setSelectedId(null);
            }
            return;
          }
          if (next === "tank" || next === "zone" || next === "pump" || next === "controller") {
            openType(next);
            return;
          }
          setPage(next);
        }}
        onOpenAccount={() => setAccountOpen(true)}
        onLogout={signOut}
      />
      <YardTools
        page={page}
        canEdit={canEdit}
        editing={editing}
        schedulesOpen={schedulesOpen}
        zoomedIn={zoomedIn}
        north={shownLayout?.north ?? layout?.north ?? 0}
        back={viewBack}
        notice={
          editing || page === "hardware" || page === "schedules" || page === "reports" || page === "settings" ? "" : notice
        }
        onRotateNorth={turnNorth}
        onToggleZoom={toggleZoom}
        onEdit={() => {
          if (layout === null) {
            return;
          }
          setDraft(layout);
          setSelectedId(null);
          setPage("yard");
          setFocusId(null);
          setEditing(true);
        }}
        onToggleSchedules={toggleSchedules}
      />
      <WeatherVeil weather={weather} />
      {isWalkType(page) && shownLayout !== null ? (
        <div className={widePage(page) ? "sheet sheet-wide frost" : "sheet frost"}>
          <ObjectPage
            type={page}
            object={focused}
            binding={focusedBinding}
            reported={snapshot?.reported ?? []}
            desired={snapshot?.desired ?? []}
            levels={snapshot?.levels ?? []}
            cutoff={focusedCutoff}
            slots={snapshot?.slots ?? []}
            objects={shownLayout.objects}
            bindings={bindings?.items ?? []}
            cutoffs={snapshot?.cutoff_unprotected ?? []}
            authenticated={authenticated}
            onCommand={onCommand}
            onStep={(direction) => stepFocus(direction)}
            onSave={authenticated ? saveObject : undefined}
          />
        </div>
      ) : null}
      {page === "hardware" ? (
        <div className={widePage(page) ? "sheet sheet-wide frost" : "sheet frost"}>
          <StatusPage
            snapshot={snapshot}
            authenticated={authenticated}
            notice={notice}
            onAddController={async (name, prefix) => {
              const response = await postJson("/api/controllers", { name, prefix });
              if (response.status === 204) {
                setNotice("");
                return "";
              }
              if (response.status === 401) {
                setAuthenticated(false);
                return "Log in to add a controller.";
              }
              if (response.status === 409) {
                return "That prefix is already listed.";
              }
              return "The prefix was not accepted.";
            }}
            onRename={(prefix, name) => {
              void fetch(`/api/controllers/${encodeURIComponent(prefix)}`, {
                method: "PATCH",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name }),
              }).then((response) => {
                if (response.status === 401) {
                  setAuthenticated(false);
                  setNotice("");
                  setMessage("Log in to rename a controller.");
                  return;
                }
                if (response.status !== 204) {
                  setNotice("The name was not saved.");
                }
              });
            }}
            openLog={openLog}
            logMessages={slotLog.messages}
            logError={slotLog.error}
            onOpenLog={openSlotLog}
            onCloseLog={closeSlotLog}
            onNotice={setNotice}
            onDeletePrefix={(prefix) => {
              void fetch(`/api/controllers/${encodeURIComponent(prefix)}`, {
                method: "DELETE",
                credentials: "same-origin",
              })
                .then((response) => {
                  const outcome = deleteControllerOutcome(response.status);
                  if (outcome.loginMessage !== "") {
                    setAuthenticated(false);
                    setNotice("");
                    setMessage(outcome.loginMessage);
                    return;
                  }
                  if (response.status === 409) {
                    const names = linkedNames(prefix, bindings?.items ?? [], layout?.objects ?? []);
                    setNotice(names.length > 0 ? deleteBlockedNotice(names) : outcome.notice);
                    return;
                  }
                  setNotice(outcome.notice);
                })
                .catch(() => {
                  setNotice("The controller was not deleted.");
                });
            }}
            objects={layout?.objects ?? []}
            bindings={bindings?.items ?? []}
            onBind={saveBindings}
          />
        </div>
      ) : null}
      {page === "schedules" ? (
        <div className={widePage(page) ? "sheet sheet-wide frost" : "sheet frost"}>
          <SchedulesPage
            schedules={schedules}
            site={site}
            objects={layout?.objects ?? []}
            authenticated={authenticated}
            notice={notice}
            onSave={saveSchedule}
            onDelete={deleteSchedule}
            onSite={saveTimezone}
            onFocus={setScheduleFocusId}
          />
        </div>
      ) : null}
      {page === "reports" ? (
        <div className={widePage(page) ? "sheet sheet-wide frost" : "sheet frost"}>
          <ReportsPage timeZone={site.timezone} now={clock} schedules={schedules} />
        </div>
      ) : null}
      {page === "settings" ? (
        <div className={widePage(page) ? "sheet sheet-wide frost" : "sheet frost"}>
          <SettingsPage
            site={site}
            authenticated={authenticated}
            notice={notice}
            style={style}
            onStyle={chooseStyle}
            onSave={saveSite}
          />
        </div>
      ) : null}
      <ScheduleBar
        open={summaryOpen}
        schedules={schedules}
        loaded={schedulesLoaded}
        timeZone={site.timezone}
        picked={summaryFocusId}
        onPick={setSummaryFocusId}
      />
      <EditorFrame widthPx={width} authenticated={authenticated}>
        {editing && draft !== null && !widePage(page) ? (
          <Editor
            draft={draft}
            selectedId={selectedId}
            bindings={bindings?.items ?? []}
            notice={notice}
            onAdd={addObject}
            onChange={changeObject}
            onDelete={deleteObject}
            onSave={saveLayout}
            onCancel={() => {
              setEditing(false);
              setDraft(null);
              setNotice("");
            }}
          />
        ) : null}
      </EditorFrame>
      {accountDialog}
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



